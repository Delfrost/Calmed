import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { canAccess } from '@/lib/access-policy';
import { ApiError } from '@/lib/api-error';
import { readLimitedBody, parseObject } from '@/lib/request-body';
import { Prisma } from '@prisma/client';
import { demoClinic } from '@/lib/homeopathy-demo';

// Validate foreign keys at the boundary as well as each query's clinic filter.
export async function assertClinicReference(kind: string, id: string, clinicId: string) {
  const where = { id, clinicId };
  const select = { id: true } as const;
  const found = kind === 'patient' ? await prisma.patient.findFirst({ where, select })
    : kind === 'doctor' ? await prisma.doctorProfile.findFirst({ where: { id, user: { clinicId, isActive: true } }, select })
    : kind === 'medicine' ? await prisma.medicine.findFirst({ where, select })
    : kind === 'appointment' ? await prisma.appointment.findFirst({ where, select })
    : kind === 'queue' ? await prisma.queueToken.findFirst({ where, select })
    : kind === 'admission' ? await prisma.admission.findFirst({ where, select })
    : kind === 'surgery' ? await prisma.surgery.findFirst({ where, select })
    : kind === 'labTest' ? await prisma.labTest.findFirst({ where, select })
    : kind === 'ward' ? await prisma.ward.findFirst({ where, select })
    : kind === 'bed' ? await prisma.bed.findFirst({ where: { id, room: { ward: { clinicId } } }, select })
    : kind === 'prescription' ? await prisma.prescription.findFirst({ where: { id, patient: { clinicId } }, select })
    : kind === 'handover' ? await prisma.shiftHandover.findFirst({ where: { id, admission: { clinicId } }, select })
    : kind === 'mar' ? await prisma.mAREntry.findFirst({ where: { id, medicationOrder: { admission: { clinicId } } }, select })
    : kind === 'tpa' ? await prisma.tPARecord.findFirst({ where: { id, admission: { clinicId } }, select })
    : kind === 'payout' ? await prisma.doctorPayout.findFirst({ where, select })
    : kind === 'user' ? await prisma.user.findFirst({ where, select })
    : null;
  if (!found) throw new ApiError(404, 'Record not found in this clinic.');
}

const references: Record<string, string> = {
  patientId: 'patient', doctorId: 'doctor', attendingDoctorId: 'doctor', admittingDoctorId: 'doctor',
  surgeonId: 'doctor', anesthetistId: 'doctor', medicineId: 'medicine', appointmentId: 'appointment',
  admissionId: 'admission', bedId: 'bed', targetBedId: 'bed', newBedId: 'bed', labTestId: 'labTest',
  wardId: 'ward', userId: 'user',
};
const targets: Record<string, string> = {
  patients: 'patient', appointments: 'appointment', queue: 'queue', prescriptions: 'prescription',
  'ipd/admissions': 'admission', 'ipd/beds': 'bed', 'ipd/surgery': 'surgery',
  'ipd/handover': 'handover', 'ipd/mar': 'mar', 'ipd/tpa': 'tpa',
};

export function withClinicAccess<T extends unknown[]>(resource: string, handler: (req: NextRequest, ...args: T) => Promise<Response>) {
  return async (req: NextRequest, ...args: T): Promise<Response> => {
    try {
      const session = await auth();
      if (!session?.user) return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
      if (session.user.clinicId === demoClinic) return NextResponse.json({ error: 'Use the Homeopathy clinic workspace.' }, { status: 403 });
      const current = await prisma.user.findFirst({
        where: { id: session.user.id, clinicId: session.user.clinicId, isActive: true },
        select: { role: true },
      });
      if (!current || current.role !== session.user.role || !canAccess(current.role, resource, req.method)) {
        return NextResponse.json({ error: 'You do not have permission for this action.' }, { status: 403 });
      }
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      const origin = req.headers.get('origin');
      if (mutating && ((origin && origin !== new URL(req.url).origin) || req.headers.get('sec-fetch-site') === 'cross-site')) {
        throw new ApiError(403, 'Cross-site requests are not permitted.');
      }
      if (Number(req.headers.get('content-length') || 0) > 1048576) throw new ApiError(413, 'Request is too large.');
      const raw = mutating ? await readLimitedBody(req.body, 1048576) : '';
      if (raw.trim() && !req.headers.get('content-type')?.includes('application/json')) throw new ApiError(415, 'Use an application/json request.');
      if (raw.length > 1048576) throw new ApiError(413, 'Request is too large.');
      const body = raw ? parseObject(raw) : {};
      const refs = new Map<string, { kind: string; id: string }>();
      function collect(value: unknown, depth = 0) {
        if (depth > 20) throw new ApiError(400, 'Request is nested too deeply.');
        if (Array.isArray(value)) { value.forEach(entry => collect(entry, depth + 1)); return; }
        if (!value || typeof value !== 'object') return;
        for (const [key, entry] of Object.entries(value)) {
          if (references[key] && entry) {
            if (typeof entry !== 'string' || entry.length > 200) throw new ApiError(400, 'Invalid record reference.');
            refs.set(`${references[key]}:${entry}`, { kind: references[key], id: entry });
          } else if (typeof entry === 'object') collect(entry, depth + 1);
        }
      }
      collect(body);
      collect(Object.fromEntries(req.nextUrl.searchParams));
      const target = targets[resource];
      const lastPart = decodeURIComponent(req.nextUrl.pathname.split('/').pop() || '');
      const dynamicId = !['accrue', 'search'].includes(lastPart) && !resource.endsWith(lastPart) ? lastPart : undefined;
      const id = dynamicId || body?.id || req.nextUrl.searchParams.get('id');
      if (target && id) {
        if (typeof id !== 'string' || id.length > 200) throw new ApiError(400, 'Invalid record reference.');
        refs.set(`${target}:${id}`, { kind: target, id });
      }
      if (refs.size > 100) throw new ApiError(400, 'Too many references in one request.');
      await Promise.all([...refs.values()].map(ref => assertClinicReference(ref.kind, ref.id, session.user.clinicId)));
      // Pass the already bounded body to existing handlers without buffering a clone.
      const checkedRequest = mutating ? new NextRequest(req.url, { method: req.method, headers: req.headers, body: raw || undefined }) : req;
      const response = await handler(checkedRequest, ...args);
      response.headers.set('Cache-Control', 'no-store');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      return response;
    } catch (error) {
      if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ error: 'A record changed. Refresh before retrying.' }, { status: 409 });
      if (error instanceof SyntaxError) return NextResponse.json({ error: 'Invalid JSON request.' }, { status: 400 });
      console.error('API request failed', error);
      return NextResponse.json({ error: 'Unable to complete this action. Please retry.' }, { status: 500 });
    }
  };
}

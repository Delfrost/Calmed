import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import { ApiError, positiveInteger, requiredText } from '@/lib/api-error';
import { dispensePrescription } from '@/lib/dispensing';
import { demoClinic, demoDoctor, homeopathyStaffRole } from '@/lib/homeopathy-demo';
import { prisma } from '@/lib/prisma';
import { parseObject, readLimitedBody } from '@/lib/request-body';

export async function POST(request: Request) {
  try {
    const user = (await auth())?.user;
    const role = homeopathyStaffRole(user);
    if (!user || !role) throw new ApiError(404, 'Clinic workspace unavailable.');
    const host = request.headers.get('host');
    if (!host || !/^(localhost|127\.0\.0\.1):\d+$/.test(host) ||
      request.headers.get('origin') !== `http://${host}` || request.headers.get('sec-fetch-site') === 'cross-site') {
      throw new ApiError(403, 'Invalid origin.');
    }
    const body = parseObject(await readLimitedBody(request.body, 16000));
    const action = body.action;
    let createdId: string | undefined;
    if (action === 'dispense' && role === 'PHARMACIST') {
      const id = requiredText(body.id, 'Prescription');
      await prisma.$transaction(tx => dispensePrescription(tx, id, demoClinic, user.id), { isolationLevel: 'Serializable' });
    } else if (action === 'check-in' && (role === 'RECEPTIONIST' || role === 'DOCTOR')) {
      const patientId = requiredText(body.patientId, 'Patient');
      createdId = await prisma.$transaction(async (tx) => {
        if (!await tx.patient.findFirst({ where: { id: patientId, clinicId: demoClinic }, select: { id: true } })) {
          throw new ApiError(404, 'Patient unavailable.');
        }
        const where = { clinicId: demoClinic, doctorId: demoDoctor };
        if (await tx.queueToken.findFirst({ where: { ...where, patientId, status: { in: ['WAITING', 'IN_PROGRESS'] } } })) {
          throw new ApiError(409, 'This patient is already checked in.');
        }
        const appointment = await tx.appointment.create({ data: { ...where, patientId, date: new Date(), timeSlot: 'Walk-in', type: 'WALK_IN', status: 'CHECKED_IN' } });
        const { _max } = await tx.queueToken.aggregate({ where, _max: { tokenNumber: true } });
        const visit = await tx.queueToken.create({ data: { ...where, patientId, appointmentId: appointment.id, tokenNumber: (_max.tokenNumber ?? 0) + 1 } });
        return visit.id;
      }, { isolationLevel: 'Serializable' });
    } else if (action === 'finish-visit' && role === 'DOCTOR') {
      const id = requiredText(body.id, 'Visit');
      await prisma.$transaction(async (tx) => {
        const visit = await tx.queueToken.findFirst({
          where: { id, clinicId: demoClinic, doctorId: demoDoctor, status: { in: ['WAITING', 'IN_PROGRESS'] } },
        });
        if (!visit) throw new ApiError(404, 'This visit is no longer waiting.');
        await tx.queueToken.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date() } });
        await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: 'COMPLETED' } });
      }, { isolationLevel: 'Serializable' });
    } else if (action === 'prescribe' && role === 'DOCTOR') {
      const patientId = requiredText(body.patientId, 'Patient');
      const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
      if (notes.length > 1000) throw new ApiError(400, 'General instructions are too long.');
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 8) throw new ApiError(400, 'Add between one and eight medicines.');
      const items = body.items.map((value) => {
        if (!value || typeof value !== 'object') throw new ApiError(400, 'Invalid medicine.');
        const medicineId = requiredText(value.medicineId, 'Medicine');
        const dose = positiveInteger(value.dose, 'Pills per dose');
        const times = positiveInteger(value.times, 'Times per day');
        const days = positiveInteger(value.days, 'Days');
        const timing = requiredText(value.timing, 'When to take', 200);
        const quantity = dose * times * days;
        if (quantity > 10000) throw new ApiError(400, 'The total pill quantity cannot exceed 10,000.');
        return { medicineId, dosage: `${dose} ${dose === 1 ? 'pill' : 'pills'}`, frequency: `${times} ${times === 1 ? 'time' : 'times'} a day`, duration: `${days} ${days === 1 ? 'day' : 'days'}`, quantity, instructions: timing };
      });
      const ids = [...new Set(items.map(({ medicineId }) => medicineId))];
      if (ids.length !== items.length) throw new ApiError(400, 'List each medicine once.');
      createdId = await prisma.$transaction(async (tx) => {
        const [patient, medicines] = await Promise.all([
          tx.patient.findFirst({ where: { id: patientId, clinicId: demoClinic }, select: { id: true } }),
          tx.medicine.count({ where: { clinicId: demoClinic, id: { in: ids } } }),
        ]);
        if (!patient || medicines !== ids.length) throw new ApiError(404, 'Patient or medicine unavailable.');
        const prescription = await tx.prescription.create({ data: {
          patientId, doctorId: demoDoctor, notes, status: 'SENT_TO_PHARMACY', items: { create: items },
        } });
        await tx.auditLog.create({ data: { userId: user.id, action: 'CREATE', resource: 'Prescription', resourceId: prescription.id } });
        return prescription.id;
      });
    } else {
      throw new ApiError(403, 'This action is not available in your role.');
    }
    return Response.json({ ok: true, id: createdId }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return Response.json({ error: 'Invalid request.' }, { status: 400 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) {
      return Response.json({ error: 'This record changed. Refresh and try again.' }, { status: 409 });
    }
    return Response.json({ error: 'Could not update the clinic workspace.' }, { status: 500 });
  }
}

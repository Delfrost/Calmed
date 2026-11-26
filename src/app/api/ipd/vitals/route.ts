import { withClinicAccess } from '@/lib/api-access';
import { ApiError, optionalNumber } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: Fetch vitals logs for an admission
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const admissionId = searchParams.get('admissionId');

  if (!admissionId) {
    return NextResponse.json({ error: 'admissionId is required' }, { status: 400 });
  }

  try {
    // Verify admission belongs to user's clinic
    const admission = await prisma.admission.findFirst({
      where: {
        id: admissionId,
        clinicId: session.user.clinicId,
      },
    });

    if (!admission) {
      return NextResponse.json({ error: 'Admission record not found' }, { status: 404 });
    }

    const vitalsLogs = await prisma.vitalsLog.findMany({
      where: {
        admissionId,
      },
      orderBy: {
        recordedAt: 'desc',
      },
    });

    return NextResponse.json({ vitalsLogs });
  } catch (error) {
    console.error('Failed to fetch vitals logs:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch vitals logs' },
      { status: 500 }
    );
  }
}

// POST: Record new vitals log
async function handlePOST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      admissionId,
      temperature,
      systolicBP,
      diastolicBP,
      heartRate,
      spO2,
      respiratoryRate,
      painScale,
      notes,
    } = body;

    if (!admissionId) {
      return NextResponse.json({ error: 'admissionId is required' }, { status: 400 });
    }

    // Verify admission
    const admission = await prisma.admission.findFirst({
      where: {
        id: admissionId,
        clinicId: session.user.clinicId,
      },
    });

    if (!admission) {
      return NextResponse.json({ error: 'Admission record not found' }, { status: 404 });
    }

    const vitalsLog = await prisma.vitalsLog.create({
      data: {
        admissionId,
        temperature: optionalNumber(temperature, 'temperature', 50, 130, false),
        systolicBP: optionalNumber(systolicBP, 'systolic BP', 0, 400),
        diastolicBP: optionalNumber(diastolicBP, 'diastolic BP', 0, 400),
        heartRate: optionalNumber(heartRate, 'heart rate', 0, 400),
        spO2: optionalNumber(spO2, 'oxygen saturation', 0, 100),
        respiratoryRate: optionalNumber(respiratoryRate, 'respiratory rate', 0, 150),
        painScale: optionalNumber(painScale, 'pain scale', 0, 10),
        notes: notes || null,
        recordedBy: session.user.id,
      },
    });

    return NextResponse.json({ vitalsLog }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to create vitals log:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to create vitals log' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('ipd/vitals', handleGET);
export const POST = withClinicAccess('ipd/vitals', handlePOST);

import { Prisma } from '@prisma/client';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: List appointments for a date and optional doctorId
// Query params: ?date=YYYY-MM-DD&doctorId=<id>
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const dateStr = searchParams.get('date');
  const doctorId = searchParams.get('doctorId');

  try {

    const startOfDay = dateStr ? new Date(dateStr) : new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = dateStr ? new Date(dateStr) : new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const where: Prisma.AppointmentWhereInput = {
      clinicId: session.user.clinicId,
    };

    if (dateStr) {
      where.date = { gte: startOfDay, lte: endOfDay };
    }

    if (doctorId) {
      where.doctorId = doctorId;
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            gender: true,
            dateOfBirth: true,
          },
        },
        doctor: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        queueToken: {
          select: {
            id: true,
            tokenNumber: true,
            status: true,
          },
        },
      },
      orderBy: [{ date: 'asc' }, { timeSlot: 'asc' }],
    });

    // Query Checked-in QueueTokens for the day
    const walkins = await prisma.queueToken.findMany({
      where: {
        clinicId: session.user.clinicId,
        createdAt: { gte: startOfDay, lte: endOfDay },
        ...(doctorId ? { doctorId } : {}),
      },
      include: {
        patient: true,
        doctor: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    // Query Surgeries for the day (OT Calendar Schedules)
    const surgeries = await prisma.surgery.findMany({
      where: {
        clinicId: session.user.clinicId,
        scheduledStart: { gte: startOfDay, lte: endOfDay },
        ...(doctorId ? { surgeonId: doctorId } : {}),
      },
      include: {
        admission: {
          include: {
            patient: true,
          },
        },
        surgeon: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({ appointments, walkins, surgeries });
  } catch (error) {
    console.error('Failed to fetch appointments:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch appointments' },
      { status: 500 }
    );
  }
}

// POST: Create a new appointment and auto-create a QueueToken
// Body: { date, timeSlot, patientId, doctorId, type?, notes? }
async function handlePOST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { date, timeSlot, patientId, doctorId, type, notes } = body;

    if (!date || !timeSlot || !patientId || !doctorId) {
      return NextResponse.json(
        { error: 'date, timeSlot, patientId, and doctorId are required' },
        { status: 400 }
      );
    }

    const clinicId = session.user.clinicId;

    // Verify the patient belongs to this clinic
    const patient = await prisma.patient.findFirst({
      where: { id: patientId, clinicId },
      select: { id: true },
    });
    if (!patient) {
      return NextResponse.json(
        { error: 'Patient not found in this clinic' },
        { status: 404 }
      );
    }

    // Verify the doctor exists
    const doctor = await prisma.doctorProfile.findUnique({
      where: { id: doctorId },
      select: { id: true, userId: true, consultationFee: true },
    });
    if (!doctor) {
      return NextResponse.json(
        { error: 'Doctor not found' },
        { status: 404 }
      );
    }

    const appointmentDate = new Date(date);
    if (!Number.isFinite(appointmentDate.getTime())) return NextResponse.json({ error: 'Invalid appointment date.' }, { status: 400 });

    // Use a transaction to create both appointment and queue token atomically
    const result = await prisma.$transaction(async (tx) => {
      // Create the appointment
      const appointment = await tx.appointment.create({
        data: {
          clinicId,
          patientId,
          doctorId,
          date: appointmentDate,
          timeSlot,
          type: type || 'CONSULTATION',
          notes: notes || null,
          status: 'SCHEDULED',
        },
      });

      // Calculate next token number for today for this doctor
      const todayStart = new Date(appointmentDate);
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date(appointmentDate);
      todayEnd.setHours(23, 59, 59, 999);

      const lastToken = await tx.queueToken.findFirst({
        where: {
          clinicId,
          doctorId,
          createdAt: { gte: todayStart, lte: todayEnd },
        },
        orderBy: { tokenNumber: 'desc' },
        select: { tokenNumber: true },
      });

      const tokenNumber = (lastToken?.tokenNumber ?? 0) + 1;

      // Create the queue token
      const queueToken = await tx.queueToken.create({
        data: {
          clinicId,
          appointmentId: appointment.id,
          patientId,
          doctorId,
          tokenNumber,
          status: 'WAITING',
        },
      });

      const clinic = await tx.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { consultationFee: true } });
      const fee = doctor.consultationFee ?? clinic.consultationFee;
      if (fee.gt(0)) await tx.invoice.create({ data: {
        clinicId, patientId, appointmentId: appointment.id, invoiceNumber: `CONS-${appointment.id}`,
        subtotal: fee, totalAmount: fee, balanceDue: fee,
        items: { create: { type: 'CONSULTATION', description: 'Consultation', quantity: 1, unitPrice: fee, totalPrice: fee, referenceId: appointment.id, referenceType: 'CONSULTATION' } },
      } });
      return { appointment, queueToken };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json(
      {
        appointment: result.appointment,
        queueToken: result.queueToken,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Failed to create appointment:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to create appointment' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('appointments', handleGET);
export const POST = withClinicAccess('appointments', handlePOST);

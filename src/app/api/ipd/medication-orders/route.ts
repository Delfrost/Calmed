import { generateMARSchedule } from '@/lib/medication-schedule';
import { ApiError, requiredText } from '@/lib/api-error';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: Fetch medication orders for an admission
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const admissionId = searchParams.get('admissionId');
  const activeOnly = searchParams.get('activeOnly') === 'true';

  if (!admissionId) {
    return NextResponse.json({ error: 'admissionId is required' }, { status: 400 });
  }

  try {
    const orders = await prisma.medicationOrder.findMany({
      where: {
        admissionId,
        admission: { clinicId: session.user.clinicId },
        ...(activeOnly ? { isActive: true } : {}),
      },
      include: {
        medicine: true,
        marEntries: {
          orderBy: {
            scheduledTime: 'asc',
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return NextResponse.json({ orders });
  } catch (error) {
    console.error('Failed to fetch medication orders:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch medication orders' },
      { status: 500 }
    );
  }
}

// POST: Create a medication order and generate MAR entries
async function handlePOST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      admissionId,
      medicineId,
      dosage,
      frequency,
      route = 'ORAL',
      startDate,
      endDate,
      instructions,
    } = body;

    if (!admissionId || !medicineId || !dosage || !frequency || !startDate) {
      return NextResponse.json(
        { error: 'admissionId, medicineId, dosage, frequency and startDate are required' },
        { status: 400 }
      );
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

    if (admission.status !== 'ADMITTED') throw new ApiError(409, 'Medication orders require an active admission.');
    requiredText(dosage, 'Dosage');
    if (!['ORAL', 'IV', 'IM', 'SC', 'TOPICAL', 'INHALATION', 'OTHER'].includes(route)) throw new ApiError(400, 'Invalid medication route.');

    // Check medicine exists
    const medicine = await prisma.medicine.findFirst({
      where: {
        id: medicineId,
        clinicId: session.user.clinicId,
      },
    });

    if (!medicine) {
      return NextResponse.json({ error: 'Medicine not found' }, { status: 404 });
    }

    // Calculate dates
    const start = new Date(startDate);
    // If no end date provided, default to 3 days from start date
    const end = endDate ? new Date(endDate) : new Date(start.getTime() + 3 * 24 * 60 * 60 * 1000);

    const scheduledTimes = generateMARSchedule(start, end, frequency);

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.medicationOrder.create({
        data: {
          admissionId,
          medicineId,
          dosage,
          frequency,
          route,
          startDate: start,
          endDate: endDate ? end : null,
          instructions: instructions || null,
          orderedBy: session.user.id,
          isActive: true,
        },
      });

      // Bulk create MAR entries
      const marData = scheduledTimes.map((time) => ({
        medicationOrderId: order.id,
        scheduledTime: time,
        status: 'SCHEDULED' as const,
      }));

      if (marData.length > 0) {
        await tx.mAREntry.createMany({
          data: marData,
        });
      }

      return tx.medicationOrder.findUnique({
        where: { id: order.id },
        include: {
          medicine: true,
          marEntries: true,
        },
      });
    });

    return NextResponse.json({ order: result }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to create medication order:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to create medication order' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('ipd/medication-orders', handleGET);
export const POST = withClinicAccess('ipd/medication-orders', handlePOST);

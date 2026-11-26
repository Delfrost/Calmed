import { withClinicAccess } from '@/lib/api-access';
import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { BedStatus, WardType } from '@/types';

// GET: Fetch all beds with their ward and room details
// Query filters: ?status=VACANT&wardType=ICU
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') as BedStatus | null;
  const wardType = searchParams.get('wardType') as WardType | null;

  try {
    const beds = await prisma.bed.findMany({
      where: {
        room: {
          ward: {
            clinicId: session.user.clinicId,
            ...(wardType ? { type: wardType } : {}),
          },
        },
        ...(status ? { status } : {}),
      },
      include: {
        room: {
          include: {
            ward: true,
          },
        },
        admissions: {
          where: {
            status: 'ADMITTED',
          },
          include: {
            patient: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                phone: true,
              },
            },
          },
        },
      },
      orderBy: [
        { room: { ward: { name: 'asc' } } },
        { room: { number: 'asc' } },
        { label: 'asc' },
      ],
    });

    return NextResponse.json({ beds });
  } catch (error) {
    console.error('Failed to fetch beds:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch beds' },
      { status: 500 }
    );
  }
}

// PATCH: Update specific bed status (e.g. VACANT, MAINTENANCE, HOUSEKEEPING)
async function handlePATCH(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { id, status } = body;

    if (!id || !status) {
      return NextResponse.json(
        { error: 'id and status are required' },
        { status: 400 }
      );
    }

    // Verify bed belongs to user's clinic
    const bed = await prisma.bed.findFirst({
      where: {
        id,
        room: {
          ward: {
            clinicId: session.user.clinicId,
          },
        },
      },
    });

    if (!bed) {
      return NextResponse.json(
        { error: 'Bed not found in this clinic' },
        { status: 404 }
      );
    }

    if (!['VACANT', 'MAINTENANCE', 'HOUSEKEEPING', 'RESERVED'].includes(status)) throw new ApiError(400, 'Allocate occupied beds through admissions.');
    const updatedBed = await prisma.$transaction(async tx => {
      const occupied = await tx.admission.count({ where: { bedId: id, status: 'ADMITTED' } });
      if (occupied) throw new ApiError(409, 'Discharge or transfer the patient before changing this bed.');
      return tx.bed.update({
      where: { id },
      data: {
        status: status as BedStatus,
      },
      include: {
        room: {
          include: {
            ward: true,
          },
        },
      },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ bed: updatedBed });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ error: 'Bed allocation changed. Refresh before retrying.' }, { status: 409 });
    console.error('Failed to update bed status:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to update bed status' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('ipd/beds', handleGET);
export const PATCH = withClinicAccess('ipd/beds', handlePATCH);

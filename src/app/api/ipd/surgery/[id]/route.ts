import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { SurgeryStatus } from '@/types';
import { Prisma } from '@prisma/client';
import { ApiError, amount } from '@/lib/api-error';

type RouteContext = {
  params: Promise<{ id: string }>;
};

// PATCH: Update surgery details, status, and checklists
// If surgery status transitions to COMPLETED, auto-posts surgery charges to the patient's IPD bill
async function handlePATCH(req: NextRequest, context: RouteContext) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const body = await req.json();
    const {
      status,
      preOpChecklist,
      postOpChecklist,
      actualStart,
      actualEnd,
      notes,
      estimatedCost,
      anesthetistId,
      otRoom,
    } = body;

    const currentSurgery = await prisma.surgery.findFirst({
      where: {
        id,
        clinicId: session.user.clinicId,
      },
      include: {
        admission: {
          include: {
            ipdBill: true,
          },
        },
      },
    });

    if (!currentSurgery) {
      return NextResponse.json({ error: 'Surgery record not found' }, { status: 404 });
    }

    if (['COMPLETED', 'CANCELLED'].includes(currentSurgery.status)) throw new ApiError(409, 'Completed or cancelled surgeries are read-only.');
    if (status && !['SCHEDULED', 'PRE_OP', 'IN_PROGRESS', 'POST_OP', 'COMPLETED', 'CANCELLED'].includes(status)) throw new ApiError(400, 'Invalid surgery status.');
    const cost = estimatedCost === undefined ? currentSurgery.estimatedCost : amount(estimatedCost, 'Surgery cost');
    if (status === 'COMPLETED' && cost === null) throw new ApiError(400, 'Record an explicit surgery cost before completion.');

    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.surgery.updateMany({ where: { id, updatedAt: currentSurgery.updatedAt, status: currentSurgery.status }, data: { updatedAt: new Date() } });
      if (!claimed.count) throw new ApiError(409, 'Surgery changed. Refresh before retrying.');
      const updateData: Prisma.SurgeryUncheckedUpdateInput = {};

      if (status) updateData.status = status as SurgeryStatus;
      if (preOpChecklist !== undefined) updateData.preOpChecklist = preOpChecklist;
      if (postOpChecklist !== undefined) updateData.postOpChecklist = postOpChecklist;
      if (actualStart) updateData.actualStart = new Date(actualStart);
      if (actualEnd) updateData.actualEnd = new Date(actualEnd);
      if (notes !== undefined) updateData.notes = notes;
      if (estimatedCost !== undefined) updateData.estimatedCost = cost;
      if (anesthetistId !== undefined) updateData.anesthetistId = anesthetistId || null;
      if (otRoom) updateData.otRoom = otRoom;

      // Automatically post charges to IPD bill when completed
      if (status === 'COMPLETED') {
        updateData.actualEnd = new Date();
        const charge = new Prisma.Decimal(cost!);

        const bill = currentSurgery.admission.ipdBill;
        if (bill) {
          await tx.iPDBillItem.create({
            data: {
              ipdBillId: bill.id,
              category: 'SURGERY',
              description: `Procedure: ${currentSurgery.name}`,
              quantity: 1,
              unitPrice: charge,
              totalPrice: charge,
              date: new Date(),
              referenceId: id,
              referenceType: 'SURGERY',
            },
          });

          await tx.iPDBill.update({
            where: { id: bill.id },
            data: {
              surgeryCharges: { increment: charge },
              totalAmount: { increment: charge },
              balanceDue: { increment: charge },
            },
          });
        }
      }

      return tx.surgery.update({
        where: { id },
        data: updateData,
        include: {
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
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({ surgery: result });
  } catch (error: unknown) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ error: 'Surgery changed. Refresh before retrying.' }, { status: 409 });
    console.error('Failed to update surgery details:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to update surgery details' },
      { status: 500 }
    );
  }
}

export const PATCH = withClinicAccess('ipd/surgery', handlePATCH);

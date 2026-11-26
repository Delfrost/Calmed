import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api-error';
import { dispensePrescription } from '@/lib/dispensing';
import { validatePrescriptionItems } from '@/lib/prescription-validation';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: Fetch a single prescription with all details (scoped to clinic)
async function handleGET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;

    const prescription = await prisma.prescription.findFirst({
      where: {
        id,
        patient: { clinicId: session.user.clinicId },
      },
      include: {
        patient: true,
        doctor: {
          include: { user: { select: { firstName: true, lastName: true, email: true } } },
        },
        items: {
          include: {
            medicine: {
              include: {
                batches: {
                  where: { status: 'ACTIVE' },
                  select: { quantity: true },
                },
              },
            },
          },
        },
        labOrders: {
          include: { labTest: true },
        },
      },
    });

    if (!prescription) {
      return NextResponse.json({ error: 'Prescription not found' }, { status: 404 });
    }

    return NextResponse.json({ prescription });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to fetch prescription:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to fetch prescription' }, { status: 500 });
  }
}

// PATCH: edit drafts as the prescribing doctor; dispense only through the pharmacy.
async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = (await auth())!;
  const { id } = await params;
  const body = await req.json();
  const existing = await prisma.prescription.findFirst({ where: { id, patient: { clinicId: session.user.clinicId } } });
  if (!existing) throw new ApiError(404, 'Prescription not found.');
  if (body.status === 'DISPENSED') {
    if (!['ADMIN', 'PHARMACIST'].includes(session.user.role) || Object.keys(body).some(key => key !== 'status')) throw new ApiError(403, 'Only the pharmacy can dispense an unchanged prescription.');
    try {
      const prescription = await prisma.$transaction(tx => dispensePrescription(tx, id, session.user.clinicId, session.user.id), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return NextResponse.json({ prescription });
    } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) throw new ApiError(409, 'This prescription or its stock was updated. Refresh before retrying.');
      throw error;
    }
  }
  if (session.user.role !== 'ADMIN' && (session.user.role !== 'DOCTOR' || existing.doctorId !== session.user.doctorProfileId)) throw new ApiError(403, 'Only the prescribing doctor can edit this prescription.');
  if (existing.status !== 'DRAFT') throw new ApiError(409, 'Finalized prescriptions are read-only. Create a new prescription for corrections.');
  if (body.status && !['DRAFT', 'FINALIZED', 'SENT_TO_PHARMACY', 'CANCELLED'].includes(body.status)) throw new ApiError(400, 'Invalid prescription status.');
  if (body.items !== undefined) validatePrescriptionItems(body.items);
  if (body.labOrders !== undefined && (!Array.isArray(body.labOrders) || body.labOrders.length > 50)) throw new ApiError(400, 'Invalid lab orders.');
  const prescription = await prisma.$transaction(async tx => {
    const locked = await tx.prescription.updateMany({ where: { id, status: 'DRAFT', updatedAt: existing.updatedAt }, data: { updatedAt: new Date() } });
    if (!locked.count) throw new ApiError(409, 'The draft changed. Reload before saving.');
    if (body.items !== undefined) {
      await tx.prescriptionItem.deleteMany({ where: { prescriptionId: id } });
      for (const item of body.items) await tx.prescriptionItem.create({ data: { prescriptionId: id, medicineId: item.medicineId, dosage: item.dosage || '', frequency: item.frequency || '', duration: item.duration || '', quantity: Number(item.quantity), instructions: item.instructions || null, stockAtPrescription: 0 } });
    }
    if (body.labOrders !== undefined) {
      await tx.labOrder.deleteMany({ where: { prescriptionId: id } });
      for (const order of body.labOrders) await tx.labOrder.create({ data: { prescriptionId: id, patientId: existing.patientId, labTestId: order.labTestId, notes: order.notes || null } });
    }
    const saved = await tx.prescription.update({ where: { id }, data: { status: body.status, diagnosis: body.diagnosis, notes: body.notes, vitals: body.vitals }, include: { patient: true, items: { include: { medicine: true } }, labOrders: { include: { labTest: true } } } });
    if (['FINALIZED', 'SENT_TO_PHARMACY'].includes(saved.status)) {
      if (saved.items.some(item => !item.dosage.trim() || !item.frequency.trim() || !item.duration.trim())) throw new ApiError(400, 'Complete dosage, frequency and duration before finalizing.');
      // Add ordered laboratory charges once; pharmacy is billed only when dispensed.
      if (saved.labOrders.length) {
        const charges = saved.labOrders.map(order => ({ type: 'LAB_TEST' as const, description: order.labTest.name, quantity: 1, unitPrice: order.labTest.price, totalPrice: order.labTest.price, referenceId: order.id, referenceType: 'LAB_ORDER' }));
        const total = charges.reduce((sum, charge) => sum.add(charge.totalPrice), new Prisma.Decimal(0));
        await tx.invoice.create({ data: { clinicId: session.user.clinicId, patientId: saved.patientId, invoiceNumber: `LAB-${id}`, subtotal: total, totalAmount: total, balanceDue: total, items: { create: charges } } });
      }
    }
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'UPDATE', resource: 'Prescription', resourceId: id } });
    return saved;
  });
  return NextResponse.json({ prescription });
}

// DELETE: Cancel a draft prescription (scoped to clinic)
async function handleDELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;

    const existing = await prisma.prescription.findFirst({
      where: {
        id,
        patient: { clinicId: session.user.clinicId },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Prescription not found' }, { status: 404 });
    }

    if (session.user.role !== 'ADMIN' && existing.doctorId !== session.user.doctorProfileId) throw new ApiError(403, 'Only the prescribing doctor can cancel this draft.');
    if (existing.status !== 'DRAFT') {
      return NextResponse.json(
        { error: 'Only draft prescriptions can be deleted' },
        { status: 400 }
      );
    }

    const cancelled = await prisma.prescription.updateMany({
      where: { id, status: 'DRAFT', updatedAt: existing.updatedAt },
      data: { status: 'CANCELLED' },
    });
    if (!cancelled.count) throw new ApiError(409, 'The prescription changed. Refresh before retrying.');

    return NextResponse.json({ message: 'Prescription cancelled' });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to cancel prescription:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to cancel prescription' }, { status: 500 });
  }
}

export const GET = withClinicAccess('prescriptions', handleGET);
export const PATCH = withClinicAccess('prescriptions', handlePATCH);
export const DELETE = withClinicAccess('prescriptions', handleDELETE);

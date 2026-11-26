import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';
import { ApiError, amount, positiveInteger, requiredText } from '@/lib/api-error';

export const GET = withClinicAccess('inventory', async () => {
  const session = (await auth())!;
  const medicines = await prisma.medicine.findMany({ where: { clinicId: session.user.clinicId }, include: { batches: { orderBy: { expiryDate: 'asc' } } }, orderBy: { name: 'asc' } });
  const now = new Date();
  return NextResponse.json({ medicines: medicines.map(m => ({ ...m, genericName: m.genericName || '', strength: m.strength || '', manufacturer: m.manufacturer || '', totalStock: m.batches.filter(b => b.status === 'ACTIVE' && b.expiryDate > now).reduce((sum, b) => sum + b.quantity, 0), batches: m.batches.map(b => ({ ...b, costPrice: Number(b.costPrice), sellingPrice: Number(b.sellingPrice) })) })) });
});

export const POST = withClinicAccess('inventory', async (req: NextRequest) => {
  const session = (await auth())!;
  const body = await req.json();
  const batchNumber = requiredText(body.batchNumber, 'Batch number');
  const quantity = positiveInteger(body.quantity, 'Quantity');
  const costPrice = amount(body.costPrice, 'Cost price');
  const sellingPrice = amount(body.sellingPrice, 'Selling price');
  const expiryDate = new Date(body.expiryDate);
  if (!Number.isFinite(expiryDate.getTime()) || expiryDate <= new Date()) throw new ApiError(400, 'New stock must have a future expiry date.');
  try {
    const medicine = await prisma.$transaction(async tx => {
      const medicineId = body.medicineId || (await tx.medicine.create({ data: {
        clinicId: session.user.clinicId, name: requiredText(body.name, 'Medicine name'),
        category: requiredText(body.category, 'Category'), dosageForm: requiredText(body.dosageForm, 'Dosage form'),
        genericName: typeof body.genericName === 'string' ? body.genericName.trim().slice(0, 200) : null,
        strength: requiredText(body.strength, 'Strength'), manufacturer: typeof body.manufacturer === 'string' ? body.manufacturer.trim().slice(0, 200) : null,
      } })).id;
      const batch = await tx.medicineBatch.create({ data: { medicineId, batchNumber, quantity, costPrice, sellingPrice, expiryDate, supplier: typeof body.supplier === 'string' ? body.supplier.slice(0, 200) : null } });
      await tx.stockMovement.create({ data: { batchId: batch.id, type: 'PURCHASE', quantity, performedBy: session.user.id, reason: 'Stock received' } });
      await tx.auditLog.create({ data: { userId: session.user.id, action: 'RECEIVE_STOCK', resource: 'MedicineBatch', resourceId: batch.id } });
      return tx.medicine.findUnique({ where: { id: medicineId }, include: { batches: true } });
    });
    return NextResponse.json({ medicine }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ApiError(409, 'That medicine or batch already exists. Use a distinct batch number.');
    throw error;
  }
});

export const PATCH = withClinicAccess('inventory', async (req: NextRequest) => {
  const session = (await auth())!;
  const { batchId } = await req.json();
  if (typeof batchId !== 'string') throw new ApiError(400, 'Batch is required.');
  const result = await prisma.$transaction(async tx => {
    const changed = await tx.medicineBatch.updateMany({ where: { id: batchId, medicine: { clinicId: session.user.clinicId }, status: { notIn: ['RECALLED', 'DEPLETED'] } }, data: { status: 'RECALLED' } });
    if (!changed.count) throw new ApiError(409, 'Batch is unavailable or already quarantined.');
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'QUARANTINE', resource: 'MedicineBatch', resourceId: batchId } });
    return { success: true };
  });
  return NextResponse.json(result);
});

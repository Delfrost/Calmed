import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';
import { ApiError, amount, positiveInteger, requiredText } from '@/lib/api-error';

export const GET = withClinicAccess('ipd/billing', async (req: NextRequest) => {
  const session = (await auth())!;
  const admissionId = req.nextUrl.searchParams.get('admissionId');
  if (!admissionId) throw new ApiError(400, 'Choose an admission.');
  const bill = await prisma.iPDBill.findFirst({ where: { admissionId, clinicId: session.user.clinicId }, include: { billItems: { orderBy: { date: 'desc' } }, admission: { include: { patient: true, bed: { include: { room: { include: { ward: true } } } } } } } });
  if (!bill) throw new ApiError(404, 'IPD bill not found.');
  return NextResponse.json({ bill });
});

export const POST = withClinicAccess('ipd/billing', async (req: NextRequest) => {
  const session = (await auth())!;
  const body = await req.json();
  if (body.type !== 'CHARGE') throw new ApiError(400, 'Record payments through the main billing desk, using a payment request ID.');
  const admissionId = requiredText(body.admissionId, 'Admission');
  const description = requiredText(body.description, 'Charge description', 500);
  const unitPrice = amount(body.unitPrice, 'Unit price');
  const quantity = positiveInteger(body.quantity ?? 1, 'Quantity');
  const fields = { ROOM: 'roomCharges', DOCTOR_VISIT: 'doctorVisitFees', NURSING: 'nursingCharges', PHARMACY: 'pharmacyCharges', SURGERY: 'surgeryCharges', LAB: 'labCharges', MISC: 'miscCharges' } as const;
  if (typeof body.category !== 'string' || !Object.hasOwn(fields, body.category)) throw new ApiError(400, 'Choose a valid charge category.');
  const field = fields[body.category as keyof typeof fields];
  const total = Math.round(unitPrice * 100) * quantity / 100;
  if (total > 99999999.99) throw new ApiError(400, 'Charge is too large.');
  const item = await prisma.$transaction(async tx => {
    const bill = await tx.iPDBill.findFirst({ where: { admissionId, clinicId: session.user.clinicId } });
    if (!bill) throw new ApiError(404, 'IPD bill not found.');
    const charge = await tx.iPDBillItem.create({ data: { ipdBillId: bill.id, category: body.category, description, quantity, unitPrice, totalPrice: total, date: new Date() } });
    await tx.iPDBill.update({ where: { id: bill.id }, data: { [field]: { increment: total }, totalAmount: { increment: total }, balanceDue: { increment: total } } });
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'ADD_CHARGE', resource: 'IPDBill', resourceId: bill.id, metadata: { itemId: charge.id } } });
    return charge;
  });
  return NextResponse.json({ item });
});

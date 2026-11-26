import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api-error';

export async function dispensePrescription(tx: Prisma.TransactionClient, id: string, clinicId: string, userId: string) {
  const rx = await tx.prescription.findFirst({ where: { id, patient: { clinicId } }, include: { items: { include: { medicine: true } } } });
  if (!rx) throw new ApiError(404, 'Prescription not found.');
  if (rx.status !== 'SENT_TO_PHARMACY') throw new ApiError(409, 'This prescription is not awaiting dispensing. Refresh the queue.');
  if (!rx.items.length) throw new ApiError(400, 'This prescription has no medicines to dispense.');
  const invoiceItems: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
  for (const item of rx.items) {
    let remaining = item.quantity - item.dispensedQty;
    if (remaining <= 0) continue;
    const batches = await tx.medicineBatch.findMany({ where: { medicineId: item.medicineId, medicine: { clinicId }, status: 'ACTIVE', quantity: { gt: 0 }, expiryDate: { gt: new Date() } }, orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }] });
    if (batches.reduce((sum, b) => sum + b.quantity, 0) < remaining) throw new ApiError(409, `Not enough unexpired stock for ${item.medicine.name}. No stock was dispensed.`);
    for (const batch of batches) {
      if (!remaining) break;
      const quantity = Math.min(batch.quantity, remaining);
      const changed = await tx.medicineBatch.updateMany({ where: { id: batch.id, status: 'ACTIVE', quantity: batch.quantity, expiryDate: { gt: new Date() } }, data: { quantity: { decrement: quantity }, ...(batch.quantity === quantity ? { status: 'DEPLETED' } : {}) } });
      if (changed.count !== 1) throw new ApiError(409, 'Stock changed during dispensing. Refresh and retry.');
      await tx.stockMovement.create({ data: { batchId: batch.id, type: 'DISPENSED', quantity: -quantity, performedBy: userId, reference: rx.id, reason: 'Prescription dispensing' } });
      invoiceItems.push({ type: 'MEDICINE', description: `${item.medicine.name} ${item.medicine.strength || ''} — ${batch.batchNumber}`, quantity, unitPrice: batch.sellingPrice, totalPrice: batch.sellingPrice.mul(quantity), referenceId: item.id, referenceType: 'PRESCRIPTION_ITEM' });
      remaining -= quantity;
    }
    await tx.prescriptionItem.update({ where: { id: item.id }, data: { dispensedQty: item.quantity } });
  }
  const subtotal = invoiceItems.reduce((sum, item) => sum.add(item.totalPrice as Prisma.Decimal), new Prisma.Decimal(0));
  if (invoiceItems.length) await tx.invoice.create({ data: { clinicId, patientId: rx.patientId, invoiceNumber: `RX-${rx.id}`, subtotal, totalAmount: subtotal, balanceDue: subtotal, items: { create: invoiceItems } } });
  await tx.auditLog.create({ data: { userId, action: 'DISPENSE', resource: 'Prescription', resourceId: id } });
  return tx.prescription.update({ where: { id }, data: { status: 'DISPENSED' }, include: { items: true } });
}

import { PaymentMethod, Prisma } from '@prisma/client';
import { ApiError, amount, requiredText } from '@/lib/api-error';

export async function recordPayment(tx: Prisma.TransactionClient, input: { billId: string; billType: string; amountPaid: unknown; paymentMethod: string; requestId: string; discountPercent?: unknown }, clinicId: string, receivedBy: string) {
  requiredText(input.billId, 'Bill');
  requiredText(input.requestId, 'Payment request ID', 100);
  const paid = amount(input.amountPaid, 'Payment', 0.01);
  if (!['OPD', 'IPD'].includes(input.billType) || !Object.values(PaymentMethod).includes(input.paymentMethod as PaymentMethod)) throw new ApiError(400, 'Invalid bill or payment method.');
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(input.requestId || '')) throw new ApiError(400, 'A payment request ID is required.');
  const prior = await tx.billingReceipt.findUnique({ where: { id: input.requestId } });
  if (prior) {
    if (prior.clinicId !== clinicId || prior.billId !== input.billId || prior.billType !== input.billType || Number(prior.amount) !== paid || prior.method !== input.paymentMethod) throw new ApiError(409, 'Payment request ID has already been used for a different payment.');
    return { receipt: prior, message: 'This payment was already recorded.' };
  }
  const bill = input.billType === 'OPD'
    ? await tx.invoice.findFirst({ where: { id: input.billId, clinicId } })
    : await tx.iPDBill.findFirst({ where: { id: input.billId, clinicId } });
  if (!bill) throw new ApiError(404, 'Bill not found.');
  if ('status' in bill && ['CANCELLED', 'REFUNDED', 'DRAFT'].includes(bill.status)) throw new ApiError(409, 'This invoice cannot receive payments.');
  const discount = amount(input.discountPercent ?? 0, 'Discount');
  if (discount > 100) throw new ApiError(400, 'Discount cannot exceed 100%.');
  if (discount > 0) throw new ApiError(400, 'Apply invoice adjustments before collection. This desk records the existing balance without changing taxes or discounts.');
  const balanceCents = Math.round(Number(bill.balanceDue) * 100);
  const paymentCents = Math.round(paid * 100);
  if (paymentCents > balanceCents || balanceCents <= 0) throw new ApiError(409, 'Payment exceeds the outstanding balance. Refresh the bill.');
  const paidAmount = new Prisma.Decimal(bill.paidAmount).add(paid);
  const balanceDue = new Prisma.Decimal(balanceCents - paymentCents).div(100);
  if (input.billType === 'OPD') {
    await tx.invoice.update({ where: { id: bill.id }, data: { paidAmount, balanceDue, status: balanceDue.isZero() ? 'PAID' : 'PARTIALLY_PAID', paidAt: balanceDue.isZero() ? new Date() : null } });
    await tx.payment.create({ data: { invoiceId: bill.id, amount: paid, method: input.paymentMethod as PaymentMethod, transactionId: input.requestId, receivedBy, notes: 'Payment recorded by staff; external collection must be verified separately.' } });
  } else {
    await tx.iPDBill.update({ where: { id: bill.id }, data: { paidAmount, balanceDue } });
    // Payment receipts are separate from charge lines so accrual cannot charge them again.
  }
  const receipt = await tx.billingReceipt.create({ data: { id: input.requestId, clinicId, billId: bill.id, billType: input.billType, amount: paid, method: input.paymentMethod as PaymentMethod, receivedBy } });
  await tx.auditLog.create({ data: { userId: receivedBy, action: 'RECORD_PAYMENT', resource: input.billType === 'OPD' ? 'Invoice' : 'IPDBill', resourceId: bill.id, metadata: { receiptId: receipt.id, amount: paid, method: input.paymentMethod } } });
  return { receipt, message: 'Verified payment recorded. No payment was initiated by CalMed.' };
}

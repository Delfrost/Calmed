import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';
import { ApiError, requiredText } from '@/lib/api-error';

export const GET = withClinicAccess('admin', async () => {
  const session = (await auth())!;
  const rows = await prisma.doctorPayout.findMany({ where: { clinicId: session.user.clinicId }, include: { doctor: { include: { user: { select: { firstName: true, lastName: true } } } } }, orderBy: { periodStart: 'desc' }, take: 200 });
  return NextResponse.json({ payouts: rows.map(p => ({ id: p.id, doctorName: `Dr. ${p.doctor.user.firstName} ${p.doctor.user.lastName}`, specialty: p.doctor.specialization, period: `${p.periodStart.toISOString().slice(0, 10)} to ${p.periodEnd.toISOString().slice(0, 10)} (end exclusive)`, consultationsCount: p.totalConsultations, grossRevenue: Number(p.totalRevenue), doctorShare: Number(p.doctorShare), splitPercent: Number(p.splitPercent), status: p.status === 'CALCULATED' ? 'PENDING' : p.status, processedDate: p.paidAt?.toISOString().slice(0, 10), notes: p.notes })) });
});

export const POST = withClinicAccess('admin', async (req: NextRequest) => {
  const session = (await auth())!;
  const { periodStart: from, periodEnd: to } = await req.json();
  const periodStart = new Date(from), periodEnd = new Date(to);
  if (!Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime()) || periodEnd <= periodStart || periodEnd.getTime() - periodStart.getTime() > 32 * 86400000) throw new ApiError(400, 'Choose a valid period of at most 32 days, with an exclusive end date.');
  try {
    await prisma.$transaction(async tx => {
      const overlapping = await tx.doctorPayout.count({ where: { clinicId: session.user.clinicId, periodStart: { lt: periodEnd }, periodEnd: { gt: periodStart } } });
      if (overlapping) throw new ApiError(409, 'This period overlaps an existing payout ledger. Choose an unrecorded period.');
      const invoices = await tx.invoice.findMany({ where: { clinicId: session.user.clinicId, status: 'PAID', paidAt: { gte: periodStart, lt: periodEnd }, appointmentId: { not: null } }, include: { items: { where: { type: 'CONSULTATION' } }, appointment: { include: { doctor: true } } } });
      const totals = new Map<string, { cents: number; visits: number; split: number }>();
      for (const invoice of invoices) {
        if (!invoice.appointment || !invoice.items.length) continue;
        const consultationCents = invoice.items.reduce((sum, item) => sum + Math.round(Number(item.totalPrice) * 100), 0);
        const subtotal = Number(invoice.subtotal);
        const discountFactor = subtotal > 0 ? Math.max(0, (subtotal - Number(invoice.discountAmount)) / subtotal) : 0;
        const doctor = invoice.appointment.doctor;
        const total = totals.get(doctor.id) || { cents: 0, visits: 0, split: Number(doctor.revenueSplitPercent) };
        total.cents += Math.round(consultationCents * discountFactor); total.visits++;
        totals.set(doctor.id, total);
      }
      if (!totals.size) throw new ApiError(400, 'No fully paid consultation invoices were found for this period.');
      for (const [doctorId, total] of totals) {
        const share = Math.round(total.cents * total.split / 100);
        await tx.doctorPayout.create({ data: { clinicId: session.user.clinicId, doctorId, periodStart, periodEnd, totalConsultations: total.visits, totalRevenue: total.cents / 100, doctorShare: share / 100, clinicShare: (total.cents - share) / 100, splitPercent: total.split, status: 'CALCULATED', notes: 'Fully paid consultation invoices; discount allocated proportionally; tax excluded. No bank transfer initiated.' } });
      }
      await tx.auditLog.create({ data: { userId: session.user.id, action: 'CALCULATE_PAYOUTS', resource: 'DoctorPayout', metadata: { periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString() } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) throw new ApiError(409, 'Another payout operation was processed. Refresh the ledger.');
    throw error;
  }
  return NextResponse.json({ success: true });
});

export const PATCH = withClinicAccess('admin', async (req: NextRequest) => {
  const session = (await auth())!;
  const { id, status, reference } = await req.json();
  requiredText(id, 'Payout');
  if (!['APPROVED', 'PAID'].includes(status)) throw new ApiError(400, 'Invalid payout action.');
  const paymentReference = status === 'PAID' ? requiredText(reference, 'External payment reference') : undefined;
  await prisma.$transaction(async tx => {
    const changed = await tx.doctorPayout.updateMany({ where: { id, clinicId: session.user.clinicId, status: status === 'APPROVED' ? { in: ['PENDING', 'CALCULATED'] } : 'APPROVED' }, data: { status, ...(status === 'PAID' ? { paidAt: new Date(), notes: `External payment recorded: ${paymentReference}. No bank transfer initiated by CalMed.` } : {}) } });
    if (!changed.count) throw new ApiError(409, 'Payout is unavailable or has already changed. Refresh the ledger.');
    await tx.auditLog.create({ data: { userId: session.user.id, action: status === 'PAID' ? 'RECORD_EXTERNAL_PAYOUT' : 'APPROVE_PAYOUT', resource: 'DoctorPayout', resourceId: id, metadata: paymentReference ? { reference: paymentReference } : undefined } });
  });
  return NextResponse.json({ success: true });
});

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';

export const GET = withClinicAccess('admin', async () => {
  const session = (await auth())!;
  const clinicId = session.user.clinicId;
  const since = new Date(Date.now() - 30 * 86400000);
  const [clinic, patients, doctors, appointments, opdPayments, ipdPayments, opdBalance, ipdBalance, payouts, expiring, enquiries] = await Promise.all([
    prisma.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { name: true } }),
    prisma.patient.count({ where: { clinicId } }),
    prisma.user.count({ where: { clinicId, role: 'DOCTOR', isActive: true } }),
    prisma.appointment.count({ where: { clinicId, date: { gte: since } } }),
    prisma.payment.findMany({ where: { invoice: { clinicId }, createdAt: { gte: since } }, select: { id: true, amount: true, method: true, createdAt: true } }),
    prisma.billingReceipt.findMany({ where: { clinicId, billType: 'IPD', createdAt: { gte: since } }, select: { id: true, amount: true, method: true, createdAt: true } }),
    prisma.invoice.aggregate({ where: { clinicId, status: { notIn: ['CANCELLED', 'REFUNDED', 'DRAFT'] } }, _sum: { balanceDue: true } }),
    prisma.iPDBill.aggregate({ where: { clinicId }, _sum: { balanceDue: true } }),
    prisma.doctorPayout.aggregate({ where: { clinicId, status: 'APPROVED' }, _sum: { doctorShare: true } }),
    prisma.medicineBatch.count({ where: { medicine: { clinicId }, status: 'ACTIVE', quantity: { gt: 0 }, expiryDate: { lte: new Date(Date.now() + 90 * 86400000) } } }),
    process.env.SALES_ADMIN_EMAIL && session.user.email?.toLowerCase() === process.env.SALES_ADMIN_EMAIL.toLowerCase()
      ? prisma.demoRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }) : Promise.resolve(null),
  ]);
  const collections = [...opdPayments.map(p => ({ ...p, source: 'OPD' })), ...ipdPayments.map(p => ({ ...p, source: 'IPD' }))].map(p => ({ ...p, amount: Number(p.amount) })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return NextResponse.json({ clinicName: clinic.name, patients, doctors, appointments, expiringBatches: expiring, collectionsTotal: collections.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) / 100, outstanding: Number(opdBalance._sum.balanceDue || 0) + Number(ipdBalance._sum.balanceDue || 0), approvedPayouts: Number(payouts._sum.doctorShare || 0), collections, enquiries, since: since.toISOString() });
});

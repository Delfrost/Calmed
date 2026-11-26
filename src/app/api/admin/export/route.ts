import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';

export const GET = withClinicAccess('admin', async () => {
  const session = (await auth())!;
  const data = await prisma.$transaction(async tx => {
    const clinic = await tx.clinic.findUniqueOrThrow({
      where: { id: session.user.clinicId },
      include: {
        users: { select: { id: true, clinicId: true, firstName: true, lastName: true, email: true, phone: true, role: true, isActive: true, doctorProfile: true } },
        patients: { include: { prescriptions: { include: { items: true } }, labOrders: { include: { report: true } }, refillReminders: true } },
        appointments: { include: { queueToken: true } },
        medicines: { include: { batches: { include: { stockMovements: true } } } },
        labTests: true, invoices: { include: { items: true, payments: true } }, payouts: true, billingReceipts: true,
        wards: { include: { rooms: { include: { beds: true } } } },
        admissions: { include: { vitalsLogs: true, progressNotes: true, medicationOrders: { include: { marEntries: true } }, shiftHandovers: true, tpaRecord: true } },
        surgeries: true, ipdBills: { include: { billItems: true } },
      },
    });
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'EXPORT', resource: 'Clinic', resourceId: session.user.clinicId } });
    return clinic;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60000 });
  return new NextResponse(JSON.stringify({ format: 'calmed-clinic-export', version: 1, exportedAt: new Date().toISOString(), note: 'Operational data export. Authentication credentials and access tokens excluded. Report files must be backed up separately. Use PostgreSQL backups for full disaster recovery.', clinic: data }, null, 2), { headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="calmed-clinic-${new Date().toISOString().slice(0, 10)}.json"`, 'Cache-Control': 'no-store' } });
});

import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api-error';
import { recordPayment } from '@/lib/billing';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: Retrieve a unified queue of pending billing records (both OPD Invoices & IPD Bills)
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const typeFilter = searchParams.get('type') || 'ALL'; // 'ALL' | 'OPD' | 'IPD'

  try {
    const unifiedBills: ({ date: string } & Record<string, unknown>)[] = [];

    // 1. Fetch IPD Bills (Inpatient)
    if (typeFilter === 'ALL' || typeFilter === 'IPD') {
      const ipdBills = await prisma.iPDBill.findMany({
        where: {
          clinicId: session.user.clinicId,
        },
        include: {
          billItems: {
            orderBy: {
              date: 'asc',
            },
          },
          admission: {
            include: {
              patient: true,
              attendingDoctor: {
                include: {
                  user: { select: { id: true, firstName: true, lastName: true } },
                },
              },
            },
          },
        },
      });

      ipdBills.forEach((bill) => {
        // Map IPD Bill items
        const items = bill.billItems.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          category: item.category,
        }));

        const patient = bill.admission.patient;
        const doctor = bill.admission.attendingDoctor;
        const doctorName = doctor ? `Dr. ${doctor.user.firstName} ${doctor.user.lastName}` : 'Attending Staff';

        // An IPD bill is considered PENDING if balanceDue > 0, PAID if balanceDue <= 0
        const isPaid = Number(bill.balanceDue) <= 0 && Number(bill.totalAmount) > 0;
        const status = isPaid ? 'PAID' : 'PENDING';

        unifiedBills.push({
          id: bill.id,
          billType: 'IPD',
          admissionId: bill.admissionId,
          patientName: `${patient.firstName} ${patient.lastName}`,
          phone: patient.phone || '',
          doctorName,
          items,
          status,
          subtotal: Number(bill.totalAmount), // Running total before tax / discount on main desk
          paidAmount: Number(bill.paidAmount),
          balanceDue: Number(bill.balanceDue),
          date: new Date(bill.admission.admittedAt || bill.admission.createdAt).toISOString().split('T')[0],
        });
      });
    }

    // 2. Fetch OPD Invoices (Outpatient)
    if (typeFilter === 'ALL' || typeFilter === 'OPD') {
      const opdInvoices = await prisma.invoice.findMany({
        where: {
          clinicId: session.user.clinicId,
        },
        include: {
          items: true,
          patient: true,
          appointment: {
            include: {
              doctor: {
                include: {
                  user: { select: { id: true, firstName: true, lastName: true } },
                },
              },
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

      opdInvoices.forEach((inv) => {
        const items = inv.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          category: 'MISC',
        }));

        const patient = inv.patient;
        const doctor = inv.appointment?.doctor;
        const doctorName = doctor ? `Dr. ${doctor.user.firstName} ${doctor.user.lastName}` : 'Consulting Doctor';

        unifiedBills.push({
          id: inv.id,
          billType: 'OPD',
          patientName: `${patient.firstName} ${patient.lastName}`,
          phone: patient.phone || '',
          doctorName,
          items,
          status: inv.status, // PENDING, PAID, OVERDUE
          subtotal: Number(inv.subtotal),
          taxAmount: Number(inv.taxAmount),
          discountAmount: Number(inv.discountAmount),
          totalAmount: Number(inv.totalAmount),
          paidAmount: Number(inv.paidAmount),
          balanceDue: Number(inv.balanceDue),
          date: inv.createdAt.toISOString().split('T')[0],
        });
      });
    }

    // Sort unified bills: pending bills first, then newest
    unifiedBills.sort((a, b) => {
      if (a.status === 'PENDING' && b.status === 'PAID') return -1;
      if (a.status === 'PAID' && b.status === 'PENDING') return 1;
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });

    return NextResponse.json({ bills: unifiedBills });
  } catch (error) {
    console.error('Failed to query unified bills:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to query unified bills' }, { status: 500 });
  }
}

// POST: Record a verified external payment exactly once.
async function handlePOST(req: NextRequest) {
  const session = (await auth())!;
  const body = await req.json();
  try {
    const result = await prisma.$transaction(tx => recordPayment(tx, body, session.user.clinicId, session.user.id), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) throw new ApiError(409, 'Payment processing conflicted with another update. Refresh and retry with the same request ID.');
    throw error;
  }
}

export const GET = withClinicAccess('billing', handleGET);
export const POST = withClinicAccess('billing', handlePOST);

import { ApiError, positiveInteger } from '@/lib/api-error';
import { validatePrescriptionItems } from '@/lib/prescription-validation';
import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: List prescriptions (scoped to clinic, filtered by doctorId, patientId, status)
async function handleGET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const patientId = searchParams.get('patientId');
    const doctorId = searchParams.get('doctorId');
    const status = searchParams.get('status');
    const id = searchParams.get('id');
    const page = positiveInteger(searchParams.get('page') || '1', 'Page');
    const limit = positiveInteger(searchParams.get('limit') || '20', 'Limit');
    if (limit > 100) throw new ApiError(400, 'Page size cannot exceed 100.');
    const skip = (page - 1) * limit;

    // Fetch single prescription by ID with tenant check
    if (id) {
      const prescription = await prisma.prescription.findFirst({
        where: {
          id,
          patient: { clinicId: session.user.clinicId },
        },
        include: {
          patient: true,
          doctor: { include: { user: { select: { id: true, firstName: true, lastName: true } } } },
          items: {
            include: { medicine: true },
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
    }

    // List prescriptions with clinic isolation
    const where: Record<string, unknown> = {
      patient: { clinicId: session.user.clinicId },
    };
    if (patientId) where.patientId = patientId;
    if (doctorId) where.doctorId = doctorId;
    if (status) where.status = status;

    const [prescriptions, total] = await Promise.all([
      prisma.prescription.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          patient: {
            select: { id: true, firstName: true, lastName: true, phone: true, gender: true, bloodGroup: true, dateOfBirth: true },
          },
          doctor: {
            include: { user: { select: { firstName: true, lastName: true } } },
          },
          items: { include: { medicine: { include: { batches: { where: { status: 'ACTIVE', quantity: { gt: 0 }, expiryDate: { gt: new Date() } } } } } } },
          labOrders: {
            include: { labTest: { select: { name: true, category: true } } },
          },
          _count: {
            select: { items: true, labOrders: true },
          },
        },
      }),
      prisma.prescription.count({ where }),
    ]);

    return NextResponse.json({
      prescriptions,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to fetch prescriptions:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to fetch prescriptions' }, { status: 500 });
  }
}

// POST: Create a new prescription (as DRAFT by default)
async function handlePOST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!['ADMIN', 'DOCTOR'].includes(session.user.role)) throw new ApiError(403, 'Only a doctor can prescribe.');
    const body = await req.json();
    validatePrescriptionItems(body.items || []);
    const { patientId, doctorId, appointmentId, diagnosis, notes, vitals, items, labOrders } = body;

    let effectiveDoctorId = session.user.doctorProfileId || doctorId;
    if (session.user.role === 'DOCTOR' && !session.user.doctorProfileId) throw new ApiError(403, 'An active doctor profile is required to prescribe.');

    if (!patientId || !effectiveDoctorId) {
      return NextResponse.json({ error: 'patientId and doctorId are required' }, { status: 400 });
    }

    // Verify patient exists and belongs to current tenant
    const patient = await prisma.patient.findFirst({
      where: {
        id: patientId,
        clinicId: session.user.clinicId,
      },
    });
    if (!patient) {
      return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
    }

    if (appointmentId && !await prisma.appointment.findFirst({ where: { id: appointmentId, clinicId: session.user.clinicId, patientId, doctorId: effectiveDoctorId } })) throw new ApiError(400, 'The appointment must match this patient and prescribing doctor.');

    // Create prescription with items and lab orders in a transaction
    const prescription = await prisma.$transaction(async (tx) => {
      const rx = await tx.prescription.create({
        data: {
          patientId,
          doctorId: effectiveDoctorId,
          appointmentId: appointmentId || null,
          status: 'DRAFT',
          diagnosis: diagnosis || null,
          notes: notes || null,
          vitals: vitals || null,
          items: {
            create: (items || []).map((item: {
              medicineId: string;
              dosage: string;
              frequency: string;
              duration: string;
              quantity: number;
              instructions?: string;
              stockAtPrescription?: number;
            }) => ({
              medicineId: item.medicineId,
              dosage: item.dosage,
              frequency: item.frequency,
              duration: item.duration,
              quantity: item.quantity,
              instructions: item.instructions || null,
              stockAtPrescription: item.stockAtPrescription || 0,
            })),
          },
          labOrders: {
            create: (labOrders || []).map((lo: {
              labTestId: string;
              patientId?: string;
              notes?: string;
            }) => ({
              labTestId: lo.labTestId,
              patientId: patientId,
              notes: lo.notes || null,
            })),
          },
        },
        include: {
          patient: true,
          items: { include: { medicine: true } },
          labOrders: { include: { labTest: true } },
        },
      });

      return rx;
    });

    return NextResponse.json({ prescription }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to create prescription:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to create prescription' }, { status: 500 });
  }
}

export const GET = withClinicAccess('prescriptions', handleGET);
export const POST = withClinicAccess('prescriptions', handlePOST);

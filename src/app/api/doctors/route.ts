import { withClinicAccess } from '@/lib/api-access';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: List all doctors in the clinic (for dropdowns, queue assignment, etc.)
async function handleGET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const doctors = await prisma.user.findMany({
      where: {
        clinicId: session.user.clinicId,
        role: 'DOCTOR',
        isActive: true,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        doctorProfile: {
          select: {
            id: true,
            specialization: true,
            qualification: true,
            consultationDuration: true,
            isVisiting: true,
            consultationFee: true,
          },
        },
      },
      orderBy: { firstName: 'asc' },
    });

    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: session.user.clinicId }, select: { consultationFee: true } });
    return NextResponse.json({ doctors: doctors.map(d => ({ ...d, consultationFee: Number(d.doctorProfile?.consultationFee ?? clinic.consultationFee) })) });
  } catch (error) {
    console.error('Failed to fetch doctors:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to fetch doctors' }, { status: 500 });
  }
}

export const GET = withClinicAccess('doctors', handleGET);

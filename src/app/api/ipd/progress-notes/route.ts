import { withClinicAccess } from '@/lib/api-access';
import { ApiError, requiredText } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';

// GET: Fetch progress notes for an admission
async function handleGET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const admissionId = searchParams.get('admissionId');

  if (!admissionId) {
    return NextResponse.json({ error: 'admissionId is required' }, { status: 400 });
  }

  try {
    const progressNotes = await prisma.progressNote.findMany({
      where: {
        admissionId,
        admission: {
          clinicId: session.user.clinicId,
        },
      },
      include: {
        doctor: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return NextResponse.json({ progressNotes });
  } catch (error) {
    console.error('Failed to fetch progress notes:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to fetch progress notes' },
      { status: 500 }
    );
  }
}

// POST: Record new progress note
async function handlePOST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { admissionId, doctorId, content, assessment, plan } = body;

    if (!admissionId || !content) {
      return NextResponse.json(
        { error: 'admissionId and content are required' },
        { status: 400 }
      );
    }

    // Verify admission
    const admission = await prisma.admission.findFirst({
      where: {
        id: admissionId,
        clinicId: session.user.clinicId,
      },
    });

    if (!admission) {
      return NextResponse.json({ error: 'Admission record not found' }, { status: 404 });
    }
    if (admission.status !== 'ADMITTED') throw new ApiError(409, 'Progress notes require an active admission.');
    requiredText(content, 'Progress note', 20000);
    if (session.user.role === 'DOCTOR' && doctorId && doctorId !== session.user.doctorProfileId) throw new ApiError(403, 'Record progress notes under your own doctor profile.');

    // Resolve doctor profile ID
    let finalDoctorId = session.user.role === 'DOCTOR' ? session.user.doctorProfileId : doctorId;
    if (!finalDoctorId) {
      const doctorProfile = await prisma.doctorProfile.findFirst({
        where: { userId: session.user.id },
      });
      if (!doctorProfile) {
        return NextResponse.json(
          { error: 'Doctor profile not found for current user' },
          { status: 403 }
        );
      }
      finalDoctorId = doctorProfile.id;
    }

    const progressNote = await prisma.progressNote.create({
      data: {
        admissionId,
        doctorId: finalDoctorId,
        content,
        assessment: assessment || null,
        plan: plan || null,
      },
      include: {
        doctor: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({ progressNote }, { status: 201 });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to create progress note:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to create progress note' },
      { status: 500 }
    );
  }
}

export const GET = withClinicAccess('ipd/progress-notes', handleGET);
export const POST = withClinicAccess('ipd/progress-notes', handlePOST);

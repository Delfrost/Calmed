import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { hash } from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';
import { ApiError, amount, requiredText } from '@/lib/api-error';
import { validateNewPassword } from '@/lib/password';

export const GET = withClinicAccess('admin', async () => {
  const session = (await auth())!;
  const [doctors, clinic] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { user: { clinicId: session.user.clinicId } }, include: { user: { select: { id: true, firstName: true, lastName: true, email: true, isActive: true } } }, orderBy: { user: { firstName: 'asc' } } }),
    prisma.clinic.findUniqueOrThrow({ where: { id: session.user.clinicId }, select: { consultationFee: true } }),
  ]);
  return NextResponse.json({ doctors: doctors.map(d => ({ id: d.id, name: `Dr. ${d.user.firstName} ${d.user.lastName}`, email: d.user.email, specialization: d.specialization, qualification: d.qualification || '', licenseNumber: d.licenseNumber, experience: d.experience || 0, consultationFee: Number(d.consultationFee ?? clinic.consultationFee), revenueSplitPercent: Number(d.revenueSplitPercent), isVisiting: d.isVisiting, isActive: d.user.isActive })) });
});

export const PATCH = withClinicAccess('admin', async (req: NextRequest) => {
  const session = (await auth())!;
  const body = await req.json();
  const id = requiredText(body.id, 'Doctor');
  const doctor = await prisma.doctorProfile.findFirst({ where: { id, user: { clinicId: session.user.clinicId } } });
  if (!doctor) throw new ApiError(404, 'Doctor not found.');
  const split = body.revenueSplitPercent === undefined ? undefined : amount(body.revenueSplitPercent, 'Doctor split');
  if (split !== undefined && split > 100) throw new ApiError(400, 'Split cannot exceed 100%.');
  if (body.isActive !== undefined && typeof body.isActive !== 'boolean') throw new ApiError(400, 'Invalid active status.');
  await prisma.$transaction(async tx => {
    await tx.doctorProfile.update({ where: { id }, data: { consultationFee: body.consultationFee === undefined ? undefined : amount(body.consultationFee, 'Consultation fee'), revenueSplitPercent: split } });
    if (body.isActive !== undefined) await tx.user.update({ where: { id: doctor.userId }, data: { isActive: body.isActive } });
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'UPDATE', resource: 'DoctorProfile', resourceId: id } });
  });
  return NextResponse.json({ success: true });
});

export const POST = withClinicAccess('admin', async (req: NextRequest) => {
  const session = (await auth())!;
  const body = await req.json();
  const email = requiredText(body.email, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Enter a valid email address.');
  const password = validateNewPassword(body.password);
  const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: session.user.clinicId }, select: { defaultDoctorSplit: true } });
  try {
    await prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: {
        clinicId: session.user.clinicId, email, firstName: requiredText(body.firstName, 'First name'), lastName: requiredText(body.lastName, 'Last name'), role: 'DOCTOR', passwordHash: await hash(password, 12),
        doctorProfile: { create: { specialization: requiredText(body.specialization, 'Specialization'), licenseNumber: requiredText(body.licenseNumber, 'Registration number'), revenueSplitPercent: clinic.defaultDoctorSplit } },
      } });
      await tx.auditLog.create({ data: { userId: session.user.id, action: 'CREATE', resource: 'User', resourceId: user.id } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ApiError(409, 'Email or registration number is already registered.');
    throw error;
  }
  return NextResponse.json({ success: true }, { status: 201 });
});

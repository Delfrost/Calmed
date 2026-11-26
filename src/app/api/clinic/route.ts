import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';

export const GET = withClinicAccess('clinic', async () => {
  const session = (await auth())!;
  const [clinic, doctor] = await Promise.all([
    prisma.clinic.findUniqueOrThrow({ where: { id: session.user.clinicId }, select: { name: true, address: true, phone: true, email: true, logo: true } }),
    session.user.role === 'DOCTOR' ? prisma.doctorProfile.findFirst({ where: { userId: session.user.id, user: { clinicId: session.user.clinicId } }, select: { qualification: true, licenseNumber: true } }) : Promise.resolve(null),
  ]);
  return NextResponse.json({ clinic, doctor });
});

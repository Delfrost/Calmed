import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { withClinicAccess } from '@/lib/api-access';
import { hashToken, newToken } from '@/lib/patient-access';
import { Prisma } from '@prisma/client';

export const POST = withClinicAccess('patient-access', async (req: NextRequest) => {
  const session = (await auth())!;
  const { patientId, identityConfirmed } = await req.json();
  if (!patientId || identityConfirmed !== true) return NextResponse.json({ error: 'Verify the patient’s identity before issuing access.' }, { status: 400 });
  const token = newToken();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await prisma.$transaction(async tx => {
    await tx.patientPortalAccess.deleteMany({ where: { patientId } });
    await tx.patientPortalAccess.create({ data: { patientId, tokenHash: hashToken(token), expiresAt, issuedBy: session.user.id } });
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'ISSUE_PORTAL_ACCESS', resource: 'Patient', resourceId: patientId } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return NextResponse.json({ token, expiresAt, url: `${req.nextUrl.origin}/patient#${token}` });
});

import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { validateNewPassword } from '../src/lib/password';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = validateNewPassword(process.env.ADMIN_PASSWORD);
const clinicId = process.env.CLINIC_ID;
if (!email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !clinicId || !password || password.length < 12 || password.length > 128) {
  throw new Error('Set CLINIC_ID, a valid ADMIN_EMAIL and a private ADMIN_PASSWORD of 12–128 characters. The password is never printed.');
}
const prisma = new PrismaClient();
async function main() {
  const clinic = await prisma.clinic.findUnique({ where: { id: clinicId }, select: { id: true } });
  if (!clinic) throw new Error('The specified clinic does not exist. No account was changed.');
  const existing = await prisma.user.findUnique({ where: { email }, select: { clinicId: true, role: true } });
  if (existing && (existing.clinicId !== clinicId || existing.role !== 'ADMIN')) throw new Error('This email belongs to another clinic or role. No account was changed.');
  const passwordHash = await hash(password!, 12);
  await prisma.$transaction(async tx => {
    const user = await tx.user.upsert({ where: { email }, update: { passwordHash, isActive: true }, create: { clinicId: clinic!.id, email: email!, passwordHash, firstName: 'Clinic', lastName: 'Administrator', role: 'ADMIN' } });
    await tx.auditLog.create({ data: { userId: user.id, action: 'BOOTSTRAP_ADMIN', resource: 'User', resourceId: user.id } });
  });
  console.log('Private administrator account configured for the specified clinic. Keep credentials private. Rotate AUTH_SECRET when replacing an existing administrator password to invalidate old sessions.');
}
main().finally(() => prisma.$disconnect());

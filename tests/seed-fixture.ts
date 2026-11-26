import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { createHash } from 'node:crypto';

const databaseUrl = new URL(process.env.DATABASE_URL || 'about:blank');
if (databaseUrl.protocol !== 'postgresql:' || databaseUrl.hostname !== 'localhost' || databaseUrl.port !== process.env.CALMED_SYNTHETIC_DB_PORT || Number(databaseUrl.port) < 1024 || databaseUrl.pathname !== '/template1' || databaseUrl.username !== 'postgres' || databaseUrl.password !== 'postgres') {
  throw new Error('Fixture seeding is restricted to the isolated Prisma review database.');
}
const prisma = new PrismaClient();
async function main() {
  for (const suffix of ['a', 'b']) {
    const clinicId = `review-clinic-${suffix}`;
    await prisma.clinic.upsert({ where: { id: clinicId }, update: {}, create: { id: clinicId, name: `Synthetic clinic ${suffix}`, address: 'Synthetic test address', phone: '+919999990000', consultationFee: 500 } });
    for (const role of ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PHARMACIST', 'NURSE'] as const) {
      const id = `review-${role.toLowerCase()}-${suffix}`;
      const data = { clinicId, email: `review-${role.toLowerCase()}-${suffix}@example.test`, firstName: 'Synthetic', lastName: role, role, passwordHash: await hash('CalMed-Synthetic-2026!', 10), isActive: true };
      await prisma.user.upsert({ where: { id }, update: data, create: { id, ...data } });
      if (role === 'DOCTOR') await prisma.doctorProfile.upsert({ where: { id: `review-doctor-profile-${suffix}` }, update: { revenueSplitPercent: 70, consultationFee: null }, create: { id: `review-doctor-profile-${suffix}`, userId: id, specialization: 'Synthetic general practice', licenseNumber: `TEST-ONLY-${suffix}` } });
    }
    await prisma.patient.upsert({ where: { id: `review-patient-${suffix}` }, update: {}, create: { id: `review-patient-${suffix}`, clinicId, firstName: 'Synthetic', lastName: `Patient ${suffix}`, phone: suffix === 'a' ? '+919999990001' : '+919999990002', allergies: [], chronicConditions: [] } });
    await prisma.medicine.upsert({ where: { id: `review-medicine-${suffix}` }, update: {}, create: { id: `review-medicine-${suffix}`, clinicId, name: `Synthetic medicine ${suffix}`, category: 'Test only', dosageForm: 'Tablet', strength: 'Test only' } });
    await prisma.ward.upsert({ where: { id: `review-ward-${suffix}` }, update: {}, create: { id: `review-ward-${suffix}`, clinicId, name: 'Synthetic ward', type: 'GENERAL', rooms: { create: { id: `review-room-${suffix}`, number: 'Test only', dailyRate: 100, beds: { create: [{ id: `review-bed-${suffix}`, label: 'Test bed' }, { id: `review-bed-second-${suffix}`, label: 'Second test bed' }] } } } } });
  }
  const window = Math.floor(Date.now() / (15 * 60 * 1000));
  const ownLoginKeys = ['admin', 'doctor', 'receptionist', 'pharmacist', 'nurse'].map(role => createHash('sha256').update(`staff-login:review-${role}-a@example.test:${window}`).digest('hex'));
  await prisma.requestLimit.deleteMany({ where: { id: { in: ownLoginKeys } } });
  console.log('Created synthetic fixtures in the isolated review database. No existing clinic database was modified.');
}
main().finally(() => prisma.$disconnect());

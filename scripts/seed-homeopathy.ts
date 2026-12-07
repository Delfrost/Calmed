import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { demoClinic, demoDoctor, demoDoctorEmail, demoPassword, demoReceptionist, demoReceptionEmail, demoPharmacist, demoPharmacyEmail, homeopathyEnabled } from '../src/lib/homeopathy-demo';

const prisma = new PrismaClient();

async function main() {
  if (!homeopathyEnabled()) throw new Error('Enable Homeopathy with a disposable demo database first.');
  const passwordHash = await hash(demoPassword, 12);
  await prisma.$transaction(async (tx) => {
    await tx.clinic.upsert({ where: { id: demoClinic }, update: {}, create: {
      id: demoClinic, name: 'Jeevandeep Foundation (Demo)', address: 'Fictional demo clinic', phone: '0000000000',
    } });
    for (const [id, email, firstName, lastName, role] of [
      [demoDoctor, demoDoctorEmail, 'Asha', 'Verma', 'DOCTOR'],
      [demoReceptionist, demoReceptionEmail, 'Neha', 'Rao', 'RECEPTIONIST'],
      [demoPharmacist, demoPharmacyEmail, 'Ravi', 'Joshi', 'PHARMACIST'],
    ] as const) {
      await tx.user.upsert({ where: { id }, update: {}, create: { id, email, firstName, lastName, role, passwordHash, clinicId: demoClinic } });
    }
    await tx.doctorProfile.upsert({ where: { id: demoDoctor }, update: {}, create: {
      id: demoDoctor, userId: demoDoctor, specialization: 'Homeopathy', licenseNumber: 'FICTIONAL-DEMO',
    } });
    for (const [index, [firstName, lastName]] of [['Ira', 'Sen'], ['Kabir', 'Das'], ['Maya', 'Rao']].entries()) {
      const id = `jeevandeep-demo-patient-${index + 1}`;
      await tx.patient.upsert({ where: { id }, update: {}, create: {
        id, clinicId: demoClinic, firstName, lastName, phone: `000000000${index + 1}`, allergies: [], chronicConditions: [],
      } });
    }
    for (const letter of ['A', 'B']) {
      const id = `jeevandeep-demo-pills-${letter.toLowerCase()}`;
      await tx.medicine.upsert({ where: { id }, update: {}, create: {
        id, clinicId: demoClinic, name: `Demo pills ${letter}`, category: 'Fictional homeopathy stock', dosageForm: 'Pill',
        batches: { create: { batchNumber: `DEMO-${letter}`, quantity: 500, costPrice: 0, sellingPrice: 0, expiryDate: new Date('2099-01-01') } },
      } });
    }
  });
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());

import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { isHomeopathyDoctor } from '@/lib/homeopathy-demo';
import { prisma } from '@/lib/prisma';
import CaseHistory from './CaseHistory';

export default async function HomeopathyPage({ searchParams }: { searchParams: Promise<{ patient?: string }> }) {
  const user = (await auth())?.user;
  if (!user || !isHomeopathyDoctor(user)) notFound();
  const patients = await prisma.patient.findMany({
    where: { clinicId: user.clinicId },
    select: { id: true, firstName: true, lastName: true },
    orderBy: { firstName: 'asc' },
  });
  const { patient } = await searchParams;
  return <CaseHistory key={patient} patients={patients} initialPatient={patients.find((entry) => entry.id === patient)?.id} />;
}

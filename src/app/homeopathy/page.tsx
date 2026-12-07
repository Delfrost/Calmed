import { notFound, redirect } from 'next/navigation';
import { auth, signOut } from '@/lib/auth';
import { demoClinic, demoDoctor, homeopathyStaffRole } from '@/lib/homeopathy-demo';
import { prisma } from '@/lib/prisma';
import CaseHistory from './CaseHistory';
import { PharmacyDesk, ReceptionDesk } from './ClinicDesk';

export default async function HomeopathyPage({ searchParams }: { searchParams: Promise<{ patient?: string }> }) {
  const user = (await auth())?.user;
  if (!user) redirect('/login');
  const role = homeopathyStaffRole(user);
  if (!role) notFound();
  const label = role === 'DOCTOR' ? 'Doctor' : role === 'PHARMACIST' ? 'Pharmacy' : 'Reception';
  const [{ patient }, patients, visits, medicines, prescriptions] = await Promise.all([
    searchParams,
    role === 'PHARMACIST' ? [] : prisma.patient.findMany({
      where: { clinicId: demoClinic }, select: { id: true, firstName: true, lastName: true }, orderBy: { firstName: 'asc' },
    }),
    role === 'PHARMACIST' ? [] : prisma.queueToken.findMany({
      where: { clinicId: demoClinic, doctorId: demoDoctor, status: { in: ['WAITING', 'IN_PROGRESS'] } },
      select: { id: true, patientId: true, tokenNumber: true },
    }),
    role === 'DOCTOR' ? prisma.medicine.findMany({
      where: { clinicId: demoClinic }, select: { id: true, name: true }, orderBy: { name: 'asc' },
    }) : [],
    role === 'PHARMACIST' ? prisma.prescription.findMany({
      where: { patient: { clinicId: demoClinic }, status: { in: ['SENT_TO_PHARMACY', 'DISPENSED'] } },
      select: { id: true, status: true, notes: true, patient: { select: { firstName: true, lastName: true } },
        items: { select: { id: true, dosage: true, frequency: true, duration: true, instructions: true, quantity: true, medicine: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 50,
    }) : [],
  ]);
  const initial = patients.find((entry) => entry.id === patient) ?? patients.find((entry) => entry.id === visits[0]?.patientId);
  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-teal-100 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <p className="font-semibold text-teal-950">Jeevandeep Foundation</p>
            <p className="text-sm text-slate-600">Homeopathy demo · {label}</p>
          </div>
          <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }); }}>
            <button className="min-h-11 rounded-md border border-slate-300 px-3 font-medium text-slate-800">Switch role</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        {role === 'DOCTOR' ? <CaseHistory key={patient} patients={patients} initialPatient={initial?.id} visits={visits} medicines={medicines} />
          : role === 'RECEPTIONIST' ? <ReceptionDesk patients={patients} visits={visits} />
          : <PharmacyDesk prescriptions={prescriptions} />}
      </main>
    </div>
  );
}

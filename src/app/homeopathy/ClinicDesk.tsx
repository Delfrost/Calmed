'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiRequest } from '@/lib/client-api';

export type DemoPatient = { id: string; firstName: string; lastName: string };
export type Visit = { id: string; patientId: string; tokenNumber: number };
export type Medicine = { id: string; name: string };

export function LiveDemoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
type Prescription = {
  id: string; status: string; notes: string | null; patient: Omit<DemoPatient, 'id'>;
  items: { id: string; dosage: string; frequency: string; duration: string; instructions: string | null; quantity: number; medicine: { name: string } }[];
};

const card = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
const input = 'min-h-11 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base text-slate-900';
const button = 'min-h-11 rounded-md bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-50';

function useClinicAction() {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function submit(body: object, success: string) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/homeopathy/clinic', { method: 'POST', body: JSON.stringify(body) });
      setNotice(success);
      router.refresh();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Please try again.');
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, notice, error, submit };
}

function Feedback({ error, notice }: { error: string; notice: string }) {
  return <>
    {notice && <p role="status" className="text-sm text-teal-800">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
  </>;
}

export function FinishVisit({ visit }: { visit: Visit }) {
  const result = useClinicAction();
  return <div className="space-y-2">
    <button type="button" className="min-h-11 rounded-md border border-slate-300 px-3 py-2 font-medium" disabled={result.busy}
      onClick={() => void result.submit({ action: 'finish-visit', id: visit.id }, 'Visit completed.')}>Finish visit</button>
    <Feedback {...result} />
  </div>;
}

export function MedicineInstructions({ patientId, medicines }: { patientId: string; medicines: Medicine[] }) {
  const result = useClinicAction();
  const [count, setCount] = useState(1);
  return <form className="mt-3 space-y-4" onSubmit={async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const items = data.getAll('medicineId').map((medicineId, index) => ({
      medicineId, dose: data.getAll('dose')[index], times: data.getAll('times')[index],
      days: data.getAll('days')[index], timing: data.getAll('timing')[index],
    }));
    if (await result.submit({ action: 'prescribe', patientId, items, notes: data.get('notes') }, 'Prescription sent to the pharmacy.')) {
      form.reset();
      setCount(1);
    }
  }}>
    <p className="text-sm text-slate-700">Fill this in only if you want to send a prescription to the pharmacy.</p>
    {!medicines.length && <p role="status" className="text-sm text-slate-700">No demo medicines are available.</p>}
    {Array.from({ length: count }, (_, index) => <fieldset key={index} disabled={result.busy} className="space-y-3 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 font-semibold">Medicine{count > 1 ? ` ${index + 1}` : ''}</legend>
      <label className="grid gap-1">Name
        <select name="medicineId" className={input} required defaultValue="">
          <option value="">Choose a demo medicine</option>
          {medicines.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-3 gap-2">
        {[['dose', 'Pills per dose'], ['times', 'Times per day'], ['days', 'Days']].map(([name, label]) => <label key={name} className="grid gap-1 text-sm">
          {label}<input className={input} type="number" name={name} min={1} step={1} required />
        </label>)}
      </div>
      <label className="grid gap-1">When to take
        <input className={input} name="timing" placeholder="Enter the times or timing instructions" maxLength={200} required />
      </label>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      {count < 8 && <button type="button" onClick={() => setCount(count + 1)} disabled={result.busy} className="min-h-11 rounded-md border border-slate-300 px-3">Add medicine</button>}
      {count > 1 && <button type="button" onClick={() => setCount(count - 1)} disabled={result.busy} className="min-h-11 rounded-md border border-slate-300 px-3">Remove last medicine</button>}
    </div>
    <label className="grid gap-1">General instructions <span className="text-sm text-slate-600">Optional</span>
      <textarea className={input} name="notes" maxLength={1000} rows={2} disabled={result.busy} />
    </label>
    <button className={button} disabled={result.busy || !medicines.length}>{result.busy ? 'Sending…' : 'Send to pharmacy'}</button>
    <Feedback {...result} />
  </form>;
}

export function ReceptionDesk({ patients, visits }: { patients: DemoPatient[]; visits: Visit[] }) {
  const result = useClinicAction();
  return <div className="space-y-4">
    <div><h1 className="text-2xl font-bold">Patient check-in</h1><p className="mt-1 text-slate-600">Check in a demo patient so the doctor can see who is waiting.</p></div>
    <ul className="space-y-2">{patients.map((patient) => {
      const visit = visits.find(({ patientId }) => patientId === patient.id);
      return <li key={patient.id} className={card + ' flex flex-wrap items-center justify-between gap-3'}>
        <span className="font-medium">{patient.firstName} {patient.lastName}</span>
        {visit ? <span className="text-teal-800">Waiting · {visit.tokenNumber}</span> :
          <button type="button" className={button} disabled={result.busy} onClick={() => void result.submit({ action: 'check-in', patientId: patient.id }, 'Patient checked in.')}>Check in</button>}
      </li>;
    })}</ul>
    <Feedback {...result} />
  </div>;
}

export function PharmacyDesk({ prescriptions }: { prescriptions: Prescription[] }) {
  const result = useClinicAction();
  const pending = prescriptions.filter(({ status }) => status === 'SENT_TO_PHARMACY');
  const completed = prescriptions.filter(({ status }) => status === 'DISPENSED');
  function prescriptionDetails(rx: Prescription) {
    return <div className="space-y-3">
      {rx.items.map((item) => <div key={item.id}>
        <p className="font-semibold">{item.medicine.name}</p>
        <p>{item.dosage} per dose · {item.frequency} · {item.duration}</p>
        <p className="text-slate-700">{item.instructions} · Total: {item.quantity} pills</p>
      </div>)}
      {rx.notes && <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-slate-800">General instructions: {rx.notes}</p>}
    </div>;
  }
  return <div className="space-y-4">
    <div><h1 className="text-2xl font-bold">Pharmacy</h1><p className="mt-1 text-slate-600">Review the doctor’s instructions and mark the prescription as dispensed.</p></div>
    <Feedback {...result} />
    {!pending.length && <p className={card}>No prescriptions waiting.</p>}
    {pending.map((rx) => <section key={rx.id} className={card + ' space-y-3'}>
      <h2 className="text-lg font-bold">{rx.patient.firstName} {rx.patient.lastName}</h2>
      {prescriptionDetails(rx)}
      <button className={button} disabled={result.busy} onClick={() => void result.submit({ action: 'dispense', id: rx.id }, 'Prescription marked dispensed.')}>Mark dispensed</button>
    </section>)}
    {!!completed.length && <details className={card}>
      <summary className="cursor-pointer font-semibold">Dispensed prescriptions ({completed.length})</summary>
      {completed.map((rx) => <div className="mt-3 border-t border-slate-200 pt-3" key={rx.id}>
        <h2 className="font-bold">{rx.patient.firstName} {rx.patient.lastName}</h2>
        {prescriptionDetails(rx)}
      </div>)}
    </details>}
  </div>;
}

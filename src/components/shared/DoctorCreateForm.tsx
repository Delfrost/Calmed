'use client';
import { useState } from 'react';
import { apiRequest } from '@/lib/client-api';

export default function DoctorCreateForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; setPending(true); setError(''); setMessage('');
    try { await apiRequest('/api/admin/doctors', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) }); form.reset(); await onCreated(); setMessage('Doctor account created. Share the credentials privately with the doctor.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to create doctor.'); }
    finally { setPending(false); }
  }
  return <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-semibold">Add a doctor</summary><form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">{[['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Sign-in email'], ['specialization', 'Specialization'], ['licenseNumber', 'Medical registration number'], ['password', 'Password (at least 12 characters)']].map(([name, label]) => <label key={name} className="text-sm">{label}<input name={name} required type={name === 'password' ? 'password' : name === 'email' ? 'email' : 'text'} minLength={name === 'password' ? 12 : 1} maxLength={name === 'password' ? 128 : 200} autoComplete={name === 'password' ? 'new-password' : 'off'} className="mt-2 block w-full rounded-lg border border-slate-300 p-3" /></label>)}{error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p>}{message && <p role="status" className="text-sm text-emerald-700 sm:col-span-2">{message}</p>}<button disabled={pending} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50 sm:col-span-2">{pending ? 'Creating…' : 'Create doctor account'}</button></form></details>;
}

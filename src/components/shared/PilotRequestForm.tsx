'use client';
import { useState } from 'react';
import { apiRequest } from '@/lib/client-api';

export default function PilotRequestForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget;
    setPending(true); setError('');
    try { await apiRequest('/api/demo-requests', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) }); setDone(true); form.reset(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to send your request. Please retry.'); }
    finally { setPending(false); }
  }
  if (done) return <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-6"><h3 className="font-semibold text-emerald-900">Your request is saved.</h3><p className="mt-2 text-emerald-900">We’ll review your clinic’s needs before arranging a demo. No payment was taken and no subscription has started.</p><button onClick={() => setDone(false)} className="mt-4 underline text-emerald-900">Submit another request</button></div>;
  return <form onSubmit={submit} className="grid gap-5 sm:grid-cols-2">
    <label className="text-sm font-medium">Your name<input name="name" autoComplete="name" required maxLength={100} className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3" /></label>
    <label className="text-sm font-medium">Clinic name<input name="clinic" autoComplete="organization" required maxLength={200} className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3" /></label>
    <label className="text-sm font-medium">Work email<input name="email" type="email" autoComplete="email" required maxLength={200} className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3" /></label>
    <label className="text-sm font-medium">Number of doctors<input name="doctors" type="number" required min={1} max={1000} defaultValue={3} className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3" /></label>
    <label className="text-sm font-medium sm:col-span-2">Plan to explore<select name="plan" defaultValue="Core" className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3"><option>Starter</option><option>Core</option><option>One-time license</option><option>Unsure</option></select></label>
    <div className="hidden" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
    <p className="text-sm text-slate-600 sm:col-span-2">We store these contact details to review your enquiry. Please don’t include patient information.</p>
    {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p>}
    <button disabled={pending} className="min-h-12 rounded-lg bg-blue-700 px-6 font-semibold text-white disabled:opacity-50 sm:col-span-2">{pending ? 'Saving your request…' : 'Request an assisted demo'}</button>
  </form>;
}

'use client';
import { useState } from 'react';
import { apiRequest } from '@/lib/client-api';

type Patient = { id: string; firstName: string; lastName: string; phone: string };
export default function PatientAccessIssuer() {
  const [search, setSearch] = useState('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientId, setPatientId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [access, setAccess] = useState<{ token: string; url: string; expiresAt: string } | null>(null);
  async function find(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError(''); setAccess(null); setConfirmed(false); setPatientId('');
    try { const data = await apiRequest<{ patients: Patient[] }>(`/api/patients?search=${encodeURIComponent(search)}&limit=10`); setPatients(data.patients); if (!data.patients.length) setError('No matching patients. Check the name or phone number.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Search failed.'); }
    finally { setPending(false); }
  }
  async function issue() {
    setPending(true); setError(''); setAccess(null);
    try { setAccess(await apiRequest('/api/patient-access', { method: 'POST', body: JSON.stringify({ patientId, identityConfirmed: confirmed }) })); }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to issue access.'); }
    finally { setPending(false); }
  }
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
    <h2 className="font-semibold text-slate-900">Patient record access</h2>
    <p className="text-sm text-slate-600">Verify identity in person using the clinic’s procedure before handing over a code. Issuing a new code signs out earlier sessions for this patient.</p>
    <form onSubmit={find} className="flex flex-wrap gap-3">
      <label className="grow text-sm">Patient name or phone<input required minLength={2} value={search} onChange={e => setSearch(e.target.value)} className="block w-full rounded-lg border border-slate-300 p-2" /></label>
      <button disabled={pending} className="self-end min-h-11 rounded-lg border border-slate-300 px-4">Find patient</button>
    </form>
    {!!patients.length && <label className="block text-sm">Patient<select value={patientId} onChange={e => { setPatientId(e.target.value); setConfirmed(false); setAccess(null); }} className="block w-full rounded-lg border border-slate-300 p-2"><option value="">Choose patient</option>{patients.map(p => <option key={p.id} value={p.id}>{p.firstName} {p.lastName} — {p.phone}</option>)}</select></label>}
    {!!patientId && <><label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I verified this patient’s identity and authority to access these records.</label><button disabled={pending || !confirmed} onClick={issue} className="min-h-11 rounded-lg bg-blue-600 text-white px-4 disabled:opacity-50">{pending ? 'Issuing…' : 'Issue one-time code'}</button></>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {access && <div role="status" className="rounded-lg bg-blue-50 p-4 space-y-2"><p className="text-sm">Single-use code. Expires {new Date(access.expiresAt).toLocaleTimeString()}. Hand it only to the verified patient.</p><label className="block text-sm">Access code<input readOnly value={access.token} className="block w-full rounded border border-blue-200 p-2 font-mono" onFocus={e => e.target.select()} /></label><label className="block text-sm">Access link<input readOnly value={access.url} className="block w-full rounded border border-blue-200 p-2" onFocus={e => e.target.select()} /></label></div>}
  </section>;
}

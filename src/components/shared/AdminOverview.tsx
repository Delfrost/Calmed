'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiRequest } from '@/lib/client-api';

type Overview = { clinicName: string; patients: number; doctors: number; appointments: number; expiringBatches: number; collectionsTotal: number; outstanding: number; approvedPayouts: number; collections: { id: string; amount: number; source: string; method: string; createdAt: string }[]; enquiries: { id: string; name: string; clinic: string; email: string; doctors: number; plan: string }[] | null };
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
export default function AdminOverview({ revenue = false }: { revenue?: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { const result = await apiRequest<Overview>('/api/admin/overview'); setData(result); setError(''); }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to load clinic data.'); }
  }, []);
  useEffect(() => {
    let active = true;
    apiRequest<Overview>('/api/admin/overview').then(result => { if (active) { setData(result); setError(''); } }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  if (error) return <div role="alert" className="rounded-xl border border-red-200 p-5 text-red-700">{error} <button onClick={load} className="underline">Retry</button></div>;
  if (!data) return <p role="status">Loading saved clinic activity…</p>;
  const stats = revenue ? [['Recorded collections · last 30 days', money(data.collectionsTotal)], ['Outstanding invoices and IPD bills', money(data.outstanding)], ['Approved doctor payouts', money(data.approvedPayouts)]] : [['Registered patients', data.patients], ['Active doctors', data.doctors], ['Appointments · last 30 days', data.appointments], ['Batches expiring within 90 days', data.expiringBatches]];
  return <div className="space-y-6">
    <div className="flex flex-wrap justify-between gap-3"><div><h1 className="text-2xl font-semibold text-slate-900">{revenue ? 'Collections and balances' : data.clinicName}</h1><p className="mt-2 text-sm text-slate-600">Saved clinic activity. Refresh to load the latest records.</p></div><button onClick={load} className="min-h-11 rounded-lg border border-slate-300 px-4">Refresh</button></div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{stats.map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-600">{label}</p><p className="mt-3 text-2xl font-semibold text-slate-900">{value}</p></div>)}</div>
    <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Clinic setup and training</h2><p className="my-3 text-sm text-slate-600">Confirm clinic fees, configure doctors, add pharmacy batches, and rehearse a patient visit with synthetic data before starting a live pilot.</p><div className="flex flex-wrap gap-5 text-blue-700 underline"><Link href="/admin/settings">Clinic settings and export</Link><Link href="/admin/doctors">Doctors and fees</Link><Link href="/admin/payouts">Payout ledger</Link></div></section>
    <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Recorded collections · last 30 days</h2><p className="my-3 text-sm text-slate-600">Staff-recorded receipts, not bank reconciliation or profit. Older IPD payments without a receipt are excluded. Dates shown in your device timezone.</p>{!data.collections.length ? <p className="text-slate-600">No payment receipts in this period.</p> : <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th className="p-3">Recorded</th><th className="p-3">Source</th><th className="p-3">Method</th><th className="p-3">Amount</th></tr></thead><tbody>{data.collections.map(p => <tr key={`${p.source}-${p.id}`} className="border-t border-slate-100"><td className="p-3">{new Date(p.createdAt).toLocaleString()}</td><td className="p-3">{p.source}</td><td className="p-3">{p.method}</td><td className="p-3">{money(p.amount)}</td></tr>)}</tbody></table></div>}</section>
    {data.enquiries && <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Pilot enquiries</h2><p className="my-3 text-sm text-slate-600">Requests saved by the website. No email has been sent automatically.</p>{!data.enquiries.length ? <p>No enquiries yet.</p> : <ul className="divide-y divide-slate-100">{data.enquiries.map(e => <li key={e.id} className="py-4"><strong>{e.clinic}</strong><p className="text-sm text-slate-600">{e.name} · {e.email} · {e.doctors} doctors · {e.plan}</p></li>)}</ul>}</section>}
  </div>;
}

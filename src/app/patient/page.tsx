'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { LockKeyhole, ArrowRight } from 'lucide-react';

export default function PatientPortalLogin() {
  const [token, setToken] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();
  useEffect(() => {
    if (window.location.hash) { setToken(window.location.hash.slice(1)); window.history.replaceState(null, '', '/patient'); }
  }, []);
  async function signIn(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError('');
    try {
      const res = await fetch('/api/patient-portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token.trim() }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setToken(''); router.replace('/patient/dashboard');
    } catch (error) { setError(error instanceof Error ? error.message : 'Connection failed. Please retry.'); }
    finally { setPending(false); }
  }
  return <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <LockKeyhole className="h-8 w-8 text-blue-600 mb-6" aria-hidden="true" />
      <p className="text-sm text-blue-700 mb-2">CalMed patient records</p>
      <h1 className="text-2xl font-semibold text-slate-900">Your records, privately.</h1>
      <p className="mt-3 text-slate-600">Ask reception to verify your identity and issue a one-time access code. Codes expire after 15 minutes. A phone number alone cannot unlock your records.</p>
      <form onSubmit={signIn} className="mt-6 space-y-4">
        <label htmlFor="access-code" className="block font-medium text-slate-800">Access code</label>
        <input id="access-code" type="password" autoComplete="off" required value={token} onChange={e => setToken(e.target.value)} className="w-full rounded-lg border border-slate-300 p-3 focus:ring-2 focus:ring-blue-600" />
        {error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
        <button disabled={pending || !token.trim()} className="w-full min-h-11 rounded-lg bg-blue-600 p-3 font-semibold text-white disabled:opacity-50 flex justify-center items-center gap-2">{pending ? 'Verifying…' : 'Open my records'}<ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
      </form>
      <p className="mt-5 text-sm text-slate-500">Access lasts one hour. Sign out when using a shared device.</p>
      <Link href="/" className="inline-block mt-6 text-sm text-blue-700 underline">Back to CalMed</Link>
    </div>
  </main>;
}

'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  DollarSign,
  Search,
  CheckCircle,
  Clock,
  ChevronRight,
  TrendingUp,
  Percent,
  UserCheck,
  Building,
  User,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiRequest } from '@/lib/client-api';

interface Payout {
  id: string;
  doctorName: string;
  specialty: string;
  period: string;
  consultationsCount: number;
  grossRevenue: number;
  doctorShare: number;
  splitPercent: number;
  status: 'PENDING' | 'APPROVED' | 'PAID';
  processedDate?: string;
}

export default function AdminPayouts() {
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [successToast, setSuccessToast] = useState<string | null>(null);

  const filteredPayouts = payouts.filter((pay) => {
    const matchSearch =
      pay.doctorName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pay.specialty.toLowerCase().includes(searchQuery.toLowerCase());
    return matchSearch;
  });

  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const loadPayouts = useCallback(async () => {
    try { const data = await apiRequest<{ payouts: Payout[] }>('/api/admin/payouts'); setPayouts(data.payouts); setError(''); }
    catch (error) { setError(error instanceof Error ? error.message : 'Unable to load payouts.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    apiRequest<{ payouts: Payout[] }>('/api/admin/payouts').then(data => setPayouts(data.payouts)).catch(error => setError(error.message)).finally(() => setLoading(false));
  }, []);
  async function changePayout(id: string, status: string, reference?: string) {
    setPending(true); setError(''); setSuccessToast(null);
    try {
      await apiRequest('/api/admin/payouts', { method: 'PATCH', body: JSON.stringify({ id, status, reference }) });
      await loadPayouts(); setSuccessToast(status === 'PAID' ? 'External payment recorded. CalMed did not initiate a bank transfer.' : 'Payout approved and saved.');
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to update payout.'); }
    finally { setPending(false); }
  }
  const handleProcessPayout = (id: string, name: string) => {
    const reference = window.prompt(`Enter the verified external payment reference for ${name}. This records a payment; it does not send money.`);
    if (reference?.trim()) void changePayout(id, 'PAID', reference.trim());
  };
  const handleApprovePayout = (id: string, _name: string) => { void changePayout(id, 'APPROVED'); };
  async function calculate(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError('');
    try { await apiRequest('/api/admin/payouts', { method: 'POST', body: JSON.stringify({ periodStart, periodEnd }) }); await loadPayouts(); setSuccessToast('Ledger calculated from fully paid consultation invoices.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Calculation failed.'); }
    finally { setPending(false); }
  }

  return (
    <div className="space-y-6">
      {loading && <p role="status">Loading saved payouts…</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-700">{error}</p>}
      <form onSubmit={calculate} className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4">
        <label className="text-sm">Start date (UTC)<input type="date" required value={periodStart} onChange={e => setPeriodStart(e.target.value)} className="block rounded border border-slate-300 p-2" /></label>
        <label className="text-sm">End date (exclusive, UTC)<input type="date" required value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} className="block rounded border border-slate-300 p-2" /></label>
        <button disabled={pending || loading} className="min-h-11 rounded-lg bg-blue-600 px-4 text-white disabled:opacity-50">{pending ? 'Saving…' : 'Calculate ledger'}</button>
        <p className="w-full text-sm text-slate-600">Based on fully paid consultation invoices, less allocated discounts, excluding tax. Review before approving.</p>
      </form>
      {!loading && !payouts.length && <p>No saved payouts. Choose a period to calculate your first ledger.</p>}
      {/* Overview Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Unprocessed Payouts</p>
            <p className="text-3xl font-extrabold text-slate-800 mt-1">
              {payouts.filter((p) => p.status === 'PENDING').length}
            </p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Approved payout value</p>
            <p className="text-3xl font-extrabold text-indigo-600 mt-1 font-display">
              ₹{payouts.filter((p) => p.status === 'APPROVED').reduce((s, p) => s + p.doctorShare, 0).toLocaleString()}
            </p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
            <UserCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-soft flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Recorded payments</p>
            <p className="text-3xl font-extrabold text-emerald-600 mt-1 font-display">
              ₹{payouts.filter((p) => p.status === 'PAID').reduce((s, p) => s + p.doctorShare, 0).toLocaleString()}
            </p>
          </div>
          <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
            <CheckCircle className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Payouts table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-soft overflow-hidden relative">
        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-500">
              <DollarSign className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800 font-display">
                Weekly Doctor Splits Payout Ledger
              </h3>
              <p className="text-xs text-slate-400">
                Review consultation splits and record verified payments made outside CalMed.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search payouts by doctor..."
                className="w-48 h-9 pl-9 pr-3 rounded-xl border border-slate-200 text-xs outline-none focus:border-blue-400"
              />
            </div>

            <button
              onClick={loadPayouts}
              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
              title="Refresh ledger"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Table list */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/50">
                <th className="py-3 px-6">Practitioner Info</th>
                <th className="py-3 px-4">Period Range</th>
                <th className="py-3 px-4">Gross In consultations</th>
                <th className="py-3 px-4">Doctor Splits Cut %</th>
                <th className="py-3 px-4">Payout Value</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Settlement Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50 text-xs font-semibold text-slate-600">
              {filteredPayouts.map((pay) => (
                <tr key={pay.id} className="hover:bg-slate-50/30 transition-colors">
                  <td className="py-4 px-6">
                    <div>
                      <p className="font-bold text-slate-800">{pay.doctorName}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{pay.specialty}</p>
                    </div>
                  </td>
                  <td className="py-4 px-4 text-slate-500 font-medium">
                    {pay.period}
                  </td>
                  <td className="py-4 px-4 font-mono font-bold text-slate-800">
                    ₹{pay.grossRevenue.toLocaleString()} <span className="text-[10px] font-medium text-slate-400">({pay.consultationsCount} visits)</span>
                  </td>
                  <td className="py-4 px-4 font-bold text-teal-600 font-display">
                    {pay.splitPercent}%
                  </td>
                  <td className="py-4 px-4 font-extrabold text-blue-600 font-display text-sm">
                    ₹{pay.doctorShare.toLocaleString()}
                  </td>
                  <td className="py-4 px-4">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider',
                        pay.status === 'PAID' && 'bg-emerald-50 text-emerald-700 border border-emerald-100',
                        pay.status === 'APPROVED' && 'bg-blue-50 text-blue-700 border border-blue-100',
                        pay.status === 'PENDING' && 'bg-amber-50 text-amber-700 border border-amber-100'
                      )}
                    >
                      {pay.status === 'PAID' ? `Disbursed (${pay.processedDate})` : pay.status}
                    </span>
                  </td>
                  <td className="py-4 px-6 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {pay.status === 'PENDING' && (
                        <button
                          disabled={pending} onClick={() => handleApprovePayout(pay.id, pay.doctorName)}
                          className="h-7 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-200 text-indigo-600 text-[10px] font-bold transition-all active:scale-95 cursor-pointer"
                        >
                          Approve Sheet
                        </button>
                      )}

                      {pay.status === 'APPROVED' && (
                        <button
                          disabled={pending} onClick={() => handleProcessPayout(pay.id, pay.doctorName)}
                          className="h-7 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold transition-all shadow-sm active:scale-95 cursor-pointer"
                        >
                          Record external payment
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {pay.status === 'PAID' && (
                        <span className="text-[10px] font-bold text-slate-400">Reconciled</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Success toast absolute banner */}
        <AnimatePresence>
          {successToast && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="absolute bottom-6 left-6 right-6 bg-slate-900 text-white rounded-xl py-3 px-4 shadow-xl flex items-center justify-between z-40"
            >
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4.5 w-4.5 text-emerald-500 shrink-0" />
                <span className="text-xs font-bold">{successToast}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

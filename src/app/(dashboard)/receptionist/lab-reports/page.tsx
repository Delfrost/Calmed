import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export default async function LabReportsTracker() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (!['ADMIN', 'RECEPTIONIST'].includes(session.user.role)) redirect('/');
  const orders = await prisma.labOrder.findMany({
    where: { patient: { clinicId: session.user.clinicId }, prescription: { status: { notIn: ['DRAFT', 'CANCELLED'] } } },
    select: { id: true, status: true, orderedAt: true, patient: { select: { firstName: true, lastName: true } }, labTest: { select: { name: true, category: true } }, report: { select: { fileName: true } } },
    orderBy: { orderedAt: 'desc' }, take: 100,
  });
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Lab reports</h1>
        <p className="mt-2 text-sm text-slate-600">Recent laboratory orders from finalized prescriptions.</p>
      </div>
      <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Report uploads require a configured private storage workflow. Arrange uploads through your clinic administrator. Saved patient reports are available through verified patient access.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Latest 100 laboratory orders for this clinic</caption>
          <thead className="bg-slate-50 text-slate-600"><tr>{['Patient', 'Test', 'Ordered', 'Status', 'Report'].map(label => <th key={label} scope="col" className="p-4 font-medium">{label}</th>)}</tr></thead>
          <tbody>{orders.map(order => <tr key={order.id} className="border-t border-slate-100">
            <td className="p-4">{order.patient.firstName} {order.patient.lastName}</td>
            <td className="p-4">{order.labTest.name}</td>
            <td className="p-4 whitespace-nowrap">{order.orderedAt.toISOString().slice(0, 10)}</td>
            <td className="p-4">{order.status.replaceAll('_', ' ')}</td>
            <td className="p-4">{order.report?.fileName || 'Awaiting report'}</td>
          </tr>)}</tbody>
        </table>
        {!orders.length && <p className="p-8 text-center text-slate-500">No laboratory orders recorded.</p>}
      </div>
    </div>
  );
}

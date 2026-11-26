import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { withClinicAccess } from '@/lib/api-access';
import { ApiError, amount, requiredText } from '@/lib/api-error';

const select = { id: true, name: true, address: true, phone: true, email: true, licenseNo: true, consultationFee: true, defaultDoctorSplit: true, currency: true, timezone: true } as const;
export const GET = withClinicAccess('admin', async () => {
  const session = (await auth())!;
  return NextResponse.json({ clinic: await prisma.clinic.findUniqueOrThrow({ where: { id: session.user.clinicId }, select }) });
});
export const PATCH = withClinicAccess('admin', async (req: NextRequest) => {
  const session = (await auth())!;
  const body = await req.json();
  const split = amount(body.defaultDoctorSplit, 'Doctor split');
  if (split > 100) throw new ApiError(400, 'Doctor split must be between 0 and 100.');
  const currency = requiredText(body.currency, 'Currency', 3);
  if (currency !== 'INR') throw new ApiError(400, 'This release supports INR billing only.');
  const timezone = requiredText(body.timezone, 'Timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { throw new ApiError(400, 'Invalid timezone.'); }
  const clinic = await prisma.$transaction(async tx => {
    const updated = await tx.clinic.update({ where: { id: session.user.clinicId }, data: {
      name: requiredText(body.name, 'Clinic name'), address: requiredText(body.address, 'Address', 500), phone: requiredText(body.phone, 'Phone', 30),
      licenseNo: typeof body.licenseNo === 'string' ? body.licenseNo.trim().slice(0, 100) : null,
      consultationFee: amount(body.consultationFee, 'Consultation fee'), defaultDoctorSplit: split, currency, timezone,
    }, select });
    await tx.auditLog.create({ data: { userId: session.user.id, action: 'UPDATE', resource: 'Clinic', resourceId: updated.id } });
    return updated;
  });
  return NextResponse.json({ clinic });
});

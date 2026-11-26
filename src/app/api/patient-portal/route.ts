import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashToken, newToken, patientCookie, validToken } from '@/lib/patient-access';
import { readLimitedBody, parseObject } from '@/lib/request-body';

const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const invalid = () => NextResponse.json({ error: 'This access code is invalid or expired. Ask reception for a new code.' }, { status: 401, headers: privateHeaders });
const crossSite = (req: NextRequest) => (req.headers.get('origin') && req.headers.get('origin') !== req.nextUrl.origin) || req.headers.get('sec-fetch-site') === 'cross-site';

export async function POST(req: NextRequest) {
  if (crossSite(req)) return invalid();
  try {
    const { token } = parseObject(await readLimitedBody(req.body, 4096));
    if (!validToken(token)) return invalid();
    const sessionToken = newToken();
    const now = new Date();
    const claimed = await prisma.patientPortalAccess.updateMany({
      where: { tokenHash: hashToken(token), redeemedAt: null, expiresAt: { gt: now } },
      data: { redeemedAt: now, sessionHash: hashToken(sessionToken), sessionExpiresAt: new Date(now.getTime() + 60 * 60 * 1000) },
    });
    if (claimed.count !== 1) return invalid();
    const response = NextResponse.json({ success: true }, { headers: privateHeaders });
    response.cookies.set(patientCookie, sessionToken, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 3600 });
    return response;
  } catch { return invalid(); }
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(patientCookie)?.value;
  if (!validToken(token)) return invalid();
  try {
    const access = await prisma.patientPortalAccess.findFirst({ where: { sessionHash: hashToken(token), sessionExpiresAt: { gt: new Date() } }, select: { patientId: true } });
    if (!access) return invalid();
    const patient = await prisma.patient.findUnique({
      where: { id: access.patientId },
      select: {
        id: true, firstName: true, lastName: true, phone: true, gender: true, bloodGroup: true, dateOfBirth: true,
        clinic: { select: { name: true, phone: true, email: true, address: true, logo: true } },
        prescriptions: {
          where: { status: { notIn: ['DRAFT', 'CANCELLED'] } }, orderBy: { createdAt: 'desc' }, take: 100,
          select: {
            id: true, diagnosis: true, notes: true, vitals: true, createdAt: true,
            doctor: { select: { specialization: true, qualification: true, licenseNumber: true, user: { select: { firstName: true, lastName: true } } } },
            items: { select: { id: true, dosage: true, frequency: true, duration: true, quantity: true, instructions: true, medicine: { select: { name: true, strength: true, genericName: true } } } },
            labOrders: { select: { id: true, status: true, orderedAt: true, labTest: { select: { name: true } }, report: { select: { id: true, fileName: true, notes: true } } } },
          },
        },
        appointments: { orderBy: { date: 'desc' }, take: 20, select: { id: true, date: true, timeSlot: true, status: true, doctor: { select: { user: { select: { firstName: true, lastName: true } } } } } },
      },
    });
    if (!patient) return invalid();
    return NextResponse.json({ patient }, { headers: privateHeaders });
  } catch { return NextResponse.json({ error: 'Unable to load your records. Please retry or contact reception.' }, { status: 503, headers: privateHeaders }); }
}

export async function DELETE(req: NextRequest) {
  if (crossSite(req)) return invalid();
  const token = req.cookies.get(patientCookie)?.value;
  if (validToken(token)) await prisma.patientPortalAccess.deleteMany({ where: { sessionHash: hashToken(token) } });
  const response = NextResponse.json({ success: true }, { headers: privateHeaders });
  response.cookies.set(patientCookie, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}

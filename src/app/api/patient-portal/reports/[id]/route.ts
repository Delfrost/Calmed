import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashToken, patientCookie, validToken } from '@/lib/patient-access';
import { readLimitedBytes } from '@/lib/request-body';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const token = req.cookies.get(patientCookie)?.value;
  if (!validToken(token)) return NextResponse.json({ error: 'Sign in to access this report.' }, { status: 401, headers });
  try {
    const access = await prisma.patientPortalAccess.findFirst({ where: { sessionHash: hashToken(token), sessionExpiresAt: { gt: new Date() } }, select: { patientId: true } });
    if (!access) return NextResponse.json({ error: 'Session expired.' }, { status: 401, headers });
    const { id } = await params;
    const report = await prisma.labReport.findFirst({ where: { id, patientId: access.patientId }, select: { fileUrl: true, fileName: true } });
    if (!report) return NextResponse.json({ error: 'Report not found.' }, { status: 404, headers });
    const url = new URL(report.fileUrl);
    const allowed = (process.env.PRIVATE_REPORT_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowed.includes(url.hostname.toLowerCase())) return NextResponse.json({ error: 'Contact reception for this report. Private report storage is not configured for this file.' }, { status: 503, headers });
    const upstream = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!upstream.ok || !upstream.headers.get('content-type')?.toLowerCase().startsWith('application/pdf') || Number(upstream.headers.get('content-length') || 0) > 20 * 1024 * 1024) throw new Error('Report unavailable');
    // Enforce the cap even when storage omits Content-Length or uses chunked encoding.
    const file = await readLimitedBytes(upstream.body, 20 * 1024 * 1024);
    return new NextResponse(file, { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${report.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)}"` } });
  } catch { return NextResponse.json({ error: 'Report is temporarily unavailable. Contact reception.' }, { status: 503, headers }); }
}

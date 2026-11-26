import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ApiError, positiveInteger, requiredText } from '@/lib/api-error';
import { consumeLimit } from '@/lib/rate-limit';
import { readLimitedBody, parseObject } from '@/lib/request-body';

export async function POST(req: NextRequest) {
  try {
    if ((req.headers.get('origin') && req.headers.get('origin') !== req.nextUrl.origin) || req.headers.get('sec-fetch-site') === 'cross-site') throw new ApiError(403, 'Submit this request from the CalMed website.');
    const body = parseObject(await readLimitedBody(req.body, 10000));
    if (body.website) throw new ApiError(400, 'Unable to accept this request.');
    const name = requiredText(body.name, 'Name', 100), clinic = requiredText(body.clinic, 'Clinic', 200);
    const email = requiredText(body.email, 'Email', 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Enter a valid email address.');
    const doctors = positiveInteger(body.doctors, 'Doctor count');
    if (doctors > 1000 || typeof body.plan !== 'string' || !['Starter', 'Core', 'One-time license', 'Unsure'].includes(body.plan)) throw new ApiError(400, 'Choose a valid plan and doctor count.');
    await consumeLimit('demo-requests-global', 30, 60000);
    await consumeLimit(`demo-request:${email}`, 3, 86400000);
    await prisma.demoRequest.create({ data: { name, clinic, email, doctors, plan: body.plan } });
    return NextResponse.json({ success: true }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof ApiError ? error.message : error instanceof SyntaxError ? 'Invalid request.' : 'Unable to save your request. Please retry.' }, { status: error instanceof ApiError ? error.status : error instanceof SyntaxError ? 400 : 503 });
  }
}

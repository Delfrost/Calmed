import { createHash } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api-error';

export async function consumeLimit(scope: string, maximum: number, windowMs: number) {
  const window = Math.floor(Date.now() / windowMs);
  const id = createHash('sha256').update(`${scope}:${window}`).digest('hex');
  const limit = await prisma.requestLimit.upsert({ where: { id }, create: { id, count: 1, expiresAt: new Date((window + 1) * windowMs) }, update: { count: { increment: 1 } } });
  if (limit.count > maximum) throw new ApiError(429, 'Request allowance reached. Please try again later.');
}

export async function consumeMonthlyLimit(scope: string, maximum: number) {
  const now = new Date();
  const id = createHash('sha256').update(`${scope}:${now.toISOString().slice(0, 7)}`).digest('hex');
  const expiresAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const limit = await prisma.requestLimit.upsert({ where: { id }, create: { id, count: 1, expiresAt }, update: { count: { increment: 1 } } });
  if (limit.count > maximum) throw new ApiError(429, 'Monthly clinical AI allowance reached.');
}

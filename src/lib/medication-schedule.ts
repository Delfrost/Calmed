import { ApiError } from './api-error';

const hoursByFrequency: Record<string, number[]> = {
  OD: [9], QD: [9], 'ONCE DAILY': [9],
  BD: [9, 21], BID: [9, 21], 'TWICE DAILY': [9, 21],
  TDS: [9, 13, 21], TID: [9, 13, 21], 'THREE TIMES DAILY': [9, 13, 21],
  QID: [8, 12, 16, 20], 'FOUR TIMES DAILY': [8, 12, 16, 20],
  'EVERY 8 HOURS': [6, 14, 22], 'EVERY 12 HOURS': [9, 21],
};

export function generateMARSchedule(start: Date, end: Date, frequency: unknown): Date[] {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start || end.getTime() - start.getTime() > 90 * 86400000) {
    throw new ApiError(400, 'Medication dates must be valid, ordered and no more than 90 days apart.');
  }
  const key = typeof frequency === 'string' ? frequency.trim().toUpperCase() : '';
  const hours = Object.hasOwn(hoursByFrequency, key) ? hoursByFrequency[key] : undefined;
  if (!hours) throw new ApiError(400, 'Choose a supported medication frequency.');
  // Keep the existing clinic/server timezone convention; never guess an unknown frequency.
  const current = new Date(start);
  current.setHours(0, 0, 0, 0);
  const times: Date[] = [];
  while (current <= end) {
    for (const hour of hours) {
      const scheduled = new Date(current);
      scheduled.setHours(hour, 0, 0, 0);
      if (scheduled >= start && scheduled <= end) times.push(scheduled);
    }
    current.setDate(current.getDate() + 1);
  }
  if (!times.length) throw new ApiError(400, 'These dates contain no scheduled medication times.');
  return times;
}

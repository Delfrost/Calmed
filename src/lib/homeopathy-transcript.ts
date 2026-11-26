export const sampleRate = 16_000;
export const maxSeconds = 600;
export const maxAudioBytes = sampleRate * maxSeconds * 2;

export const sections = [
  'Presenting concerns', 'Daily routine and life circumstances', 'Feelings, fears and relationships',
  'Sleep, dreams, appetite and wellbeing', 'Previous history and treatments', 'Other relevant statements',
] as const;
export const roles = ['Unconfirmed', 'Doctor', 'Patient'] as const;
export type SpeakerRole = typeof roles[number];
export type Segment = { id: number; speaker: number; start: number; end: number; text: string };
export type ReviewLine = { id: number; speaker: SpeakerRole; correction: string | null; section: number | null };
export type SavedSession = {
  id: string; transcript: Segment[] | null; review: ReviewLine[] | null;
  approvedAt: string | null; createdAt: string; revision: number; hasAudio: boolean;
};

export function timestamp(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^\d+:\d{2}:\d{2}(\.\d+)?$/.test(value)) return NaN;
  return value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

export function snapshot(lines: unknown[]): Segment[] {
  const segments: Segment[] = [];
  for (const entry of lines) {
    const line = entry as { speaker?: number; text?: string; start?: unknown; end?: unknown } | null;
    if (!line || typeof line.text !== 'string' || !line.text.trim() || line.speaker === -2) continue;
    const start = timestamp(line.start);
    const end = timestamp(line.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) continue;
    segments.push({ id: segments.length + 1, speaker: Number.isInteger(line.speaker) ? line.speaker! : -1, start, end, text: line.text });
  }
  return segments;
}

export function quotedText(segment: Segment, review?: ReviewLine) {
  return review?.correction ?? segment.text;
}

export function defaultReview(segments: Segment[]): ReviewLine[] {
  return segments.map(({ id }) => ({ id, speaker: 'Unconfirmed', correction: null, section: sections.length - 1 }));
}

export function applyDraft(review: ReviewLine[], draft: unknown): ReviewLine[] {
  const groups = (draft as { passages?: unknown } | null)?.passages;
  if (!Array.isArray(groups) || groups.length !== review.length) throw new Error('Incomplete draft');
  const choices = new Map<number, number | null>();
  for (const row of groups) {
    if (!row || !Number.isInteger(row.id) || choices.has(row.id) ||
      (row.section !== null && (!Number.isInteger(row.section) || row.section < 0 || row.section >= sections.length))) {
      throw new Error('Invalid draft');
    }
    choices.set(row.id, row.section);
  }
  return review.map((line) => {
    if (!choices.has(line.id)) throw new Error('Unknown passage');
    return { ...line, section: choices.get(line.id)! };
  });
}

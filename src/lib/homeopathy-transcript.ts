export const sampleRate = 16_000;
export const maxSeconds = 600;
export const maxAudioBytes = sampleRate * maxSeconds * 2;

export const sections = [
  'Presenting concerns', 'Daily routine and life circumstances', 'Feelings, fears and relationships',
  'Sleep, dreams, appetite and wellbeing', 'Previous history and treatments', 'Other relevant statements',
] as const;
export const roles = ['Unconfirmed', 'Doctor', 'Patient'] as const;
export type SpeakerRole = typeof roles[number];
export type Segment = { id: number; speaker: number; start: number; end: number; text: string; requiresReview?: boolean };
export type VoiceSample = { role: 'Doctor' | 'Patient'; start: number; end: number };
export type ReviewLine = { id: number; speaker: SpeakerRole; correction: string | null; section: number | null; textConfirmed?: boolean };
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
    const line = entry as { speaker?: number; text?: string; start?: unknown; end?: unknown; requiresReview?: boolean } | null;
    if (!line || typeof line.text !== 'string' || !line.text.trim() || line.speaker === -2) continue;
    const start = timestamp(line.start);
    const end = timestamp(line.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) continue;
    segments.push({ id: segments.length + 1, speaker: Number.isInteger(line.speaker) ? line.speaker! : -1, start, end, text: line.text,
      ...(line.requiresReview === true ? { requiresReview: true } : {}) });
  }
  return segments;
}

export function quotedText(segment: Segment, review?: ReviewLine) {
  return review?.correction ?? segment.text;
}

function overlap(a: { start: number; end: number }, b: { start: number; end: number }) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

export function matchVoiceSamples(segments: Segment[], samples: VoiceSample[]) {
  if (samples.length !== 2 || samples[0].role === samples[1].role) return new Map<number, VoiceSample['role']>();
  const matches = samples.map((sample) => {
    const coverage = new Map<number, number>();
    for (const line of segments) {
      if (line.speaker < 1) continue;
      coverage.set(line.speaker, (coverage.get(line.speaker) ?? 0) + overlap(sample, line));
    }
    const [[speaker, seconds] = [0, 0], [, competitor] = [0, 0]] = [...coverage].sort((a, b) => b[1] - a[1]);
    return [seconds >= Math.max(1.2, (sample.end - sample.start) * 0.45) && seconds > 2 * competitor ? speaker : 0, sample.role] as const;
  });
  // A single identified sample cannot tell us whether the two people were separated.
  if (!matches[0][0] || !matches[1][0] || matches[0][0] === matches[1][0]) return new Map<number, VoiceSample['role']>();
  return new Map(matches);
}

export function defaultReview(segments: Segment[], samples: VoiceSample[] = [], verifiedSpeakerRoles = false): ReviewLine[] {
  const labels = verifiedSpeakerRoles ? new Map<number, 'Doctor' | 'Patient'>([[1, 'Doctor'], [2, 'Patient']]) : matchVoiceSamples(segments, samples);
  return segments.map((line) => {
    const sampleOnly = samples.some((sample) => overlap(sample, line) >= 0.85 * Math.max(line.end - line.start, 0.1));
    return {
      id: line.id, speaker: labels.get(line.speaker) ?? 'Unconfirmed',
      correction: null, section: sampleOnly ? null : sections.length - 1,
      ...(line.requiresReview ? { textConfirmed: false } : {}),
    };
  });
}

export function consultationOnly(segments: Segment[], samples: VoiceSample[], startsAt: number, verifiedSpeakerRoles = false) {
  const review = defaultReview(segments, samples, verifiedSpeakerRoles);
  const kept = segments.map((segment, index) => ({ segment, review: review[index] }))
    .filter(({ segment }) => segment.start >= startsAt);
  return {
    transcript: kept.map(({ segment }, index) => ({
      ...segment, id: index + 1, start: segment.start - startsAt, end: segment.end - startsAt,
    })),
    review: kept.map(({ review }, index) => ({ ...review, id: index + 1, section: sections.length - 1 })),
  };
}

export function labelSpeakerTrack(review: ReviewLine[], segments: Segment[], track: number, role: SpeakerRole) {
  const ids = new Set(segments.filter(({ speaker }) => speaker === track).map(({ id }) => id));
  const otherTracks = new Set(segments.filter(({ speaker }) => speaker > 0 && speaker !== track).map(({ id }) => id));
  return review.map((line): ReviewLine => {
    if (ids.has(line.id)) return { ...line, speaker: role };
    if (role !== 'Unconfirmed' && line.speaker === role && otherTracks.has(line.id)) return { ...line, speaker: 'Unconfirmed' };
    return line;
  });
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

import rehearsal from './homeopathy-rehearsal.json';
import type { ReviewLine } from './homeopathy-transcript';

export const demoExample = {
  transcript: rehearsal.map(({ id, speaker, start, end, text }) => ({ id, speaker, start, end, text })),
  review: rehearsal.map(({ id, speaker, section }): ReviewLine => ({
    id, speaker: speaker === 1 ? 'Doctor' : 'Patient', correction: null, section,
  })),
};

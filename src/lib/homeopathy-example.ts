import rehearsal from './homeopathy-rehearsal.json';
import kabir from './homeopathy-kabir.json';
import maya from './homeopathy-maya.json';
import type { ReviewLine } from './homeopathy-transcript';

const recordings = {
  'jeevandeep-demo-patient-1': { title: 'Ira · First consultation', file: 'homeopathy-rehearsal.wav', rows: rehearsal },
  'jeevandeep-demo-patient-2': { title: 'Kabir · Follow-up visit', file: 'homeopathy-kabir.wav', rows: kabir },
  'jeevandeep-demo-patient-3': { title: 'Maya · Work and daily life', file: 'homeopathy-maya.wav', rows: maya },
};

export function demoExampleFor(id: string) {
  if (!Object.hasOwn(recordings, id)) return null;
  const example = recordings[id as keyof typeof recordings];
  return {
    title: example.title,
    file: example.file,
    transcript: example.rows.map(({ id, speaker, start, end, text }) => ({ id, speaker, start, end, text })),
    review: example.rows.map(({ id, speaker, section }): ReviewLine => ({
      id, speaker: speaker === 1 ? 'Doctor' : 'Patient', correction: null, section,
    })),
  };
}

import { useEffect, useState } from 'react';

export function useCompleteRecording(source?: string): { url?: string; error?: string } {
  const [loaded, setLoaded] = useState<{ source: string; url?: string; error?: string }>();
  useEffect(() => {
    if (!source || source.startsWith('blob:')) return;
    const abort = new AbortController();
    let url: string | undefined;
    void (async () => {
      try {
        const response = await fetch(source, { signal: abort.signal, cache: 'no-store' });
        if (response.status !== 200) throw new Error('Incomplete recording');
        const recording = await response.blob();
        if (recording.size < 44) throw new Error('Empty recording');
        const header = new DataView(await recording.slice(0, 8).arrayBuffer());
        if (header.getUint32(0) !== 0x52494646 || header.getUint32(4, true) + 8 !== recording.size) {
          throw new Error('Incomplete WAV');
        }
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(recording);
        setLoaded({ source, url });
      } catch {
        if (!abort.signal.aborted) setLoaded({ source, error: 'Could not load the full recording. Reopen the session to try again.' });
      }
    })();
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);
  if (source?.startsWith('blob:')) return { url: source };
  return source && loaded?.source === source ? loaded : {};
}

import { ApiError } from './api-error';

// Count bytes while reading; Content-Length is optional and untrusted.
export async function readLimitedBytes(body: ReadableStream<Uint8Array> | null, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        void reader.cancel().catch(() => {});
        throw new ApiError(413, 'Request is too large.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function readLimitedBody(body: ReadableStream<Uint8Array> | null, maximum: number): Promise<string> {
  return new TextDecoder().decode(await readLimitedBytes(body, maximum));
}

export function parseObject(raw: string): Record<string, unknown> {
  const body = JSON.parse(raw);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Expected a JSON object.');
  return body;
}

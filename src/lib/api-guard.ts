export class ApiLimitError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

/** Count actual streamed bytes; Content-Length alone can be omitted or forged. */
export async function readJsonLimited(request: Request, maxBytes: number): Promise<any> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiLimitError('Request is too large.', 413);
  if (!request.body) throw new ApiLimitError('JSON body is required.', 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiLimitError('Request is too large.', 413);
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof ApiLimitError) throw error;
    throw new ApiLimitError('Valid JSON is required.', 400);
  } finally {
    reader.releaseLock();
  }
}

/** Per-instance guard; deployment-level rate limits must cover all instances. */
const windows = new Map<string, { count: number; until: number }>();
const activeUsers = new Set<string>();
let activeTotal = 0;

export function acquireWork(kind: 'grade' | 'report', sub: string): () => void {
  const key = `${kind}:${sub}`;
  const now = Date.now();
  if (windows.size > 1000) {
    for (const [oldKey, oldWindow] of windows) if (oldWindow.until <= now) windows.delete(oldKey);
  }
  const window = windows.get(key);
  const next = window && window.until > now ? window : { count: 0, until: now + 60_000 };
  const maxPerMinute = kind === 'grade' ? 8 : 4;
  if (next.count >= maxPerMinute) throw new ApiLimitError('Please wait before trying again.', 429);
  if (activeTotal >= 2 || activeUsers.has(key)) throw new ApiLimitError('A request is already running. Please retry shortly.', 429);
  next.count++;
  windows.set(key, next);
  activeTotal++;
  activeUsers.add(key);
  return () => { activeTotal--; activeUsers.delete(key); };
}

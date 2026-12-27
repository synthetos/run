import type { StoredFile } from '@synthetos/contracts';
import type { FetchLike } from './live.ts';
import { RecordsError } from './recordsClient.ts';

export class FilesError extends RecordsError {
  readonly reason: string;
  constructor(status: number, reason: string) { super(status, null, reason); this.reason = reason; }
}
export interface FilesClient {
  put(hash: string, blob: Blob, signal: AbortSignal): Promise<void>;
  get(hash: string, signal: AbortSignal): Promise<Blob>;
  list(signal: AbortSignal, sha256?: string): Promise<StoredFile[]>;
  remove(hash: string, signal: AbortSignal): Promise<void>;
}
const validHash = (hash: string): boolean => /^[0-9a-f]{64}$/.test(hash);
const validFile = (f: StoredFile): boolean => validHash(f.sha256) && Number.isSafeInteger(f.size) && f.size >= 0 && Number.isSafeInteger(f.createdAt) && f.createdAt >= 0;
const advances = (prev: StoredFile | undefined, last: StoredFile): boolean =>
  !prev || last.createdAt > prev.createdAt || (last.createdAt === prev.createdAt && last.sha256 > prev.sha256);

/** Same-origin session requests only. Fetch sets Content-Length from the Blob, including zero bytes. */
export function filesClient(fetchFn: FetchLike = (i, o) => fetch(i, o)): FilesClient {
  async function request(hash: string | null, method: string, signal: AbortSignal, { blob, query = '' }: { blob?: Blob; query?: string } = {}): Promise<Response> {
    if (hash !== null && !validHash(hash)) throw new FilesError(422, 'invalid');
    const response = await fetchFn(`/api/files${hash === null ? query : `/${hash}`}`, {
      method, signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      ...(method === 'GET' ? {} : { headers: { 'x-synthetos-request': '1', ...(blob === undefined ? {} : { 'content-type': 'application/octet-stream' }) } }),
      ...(blob === undefined ? {} : { body: blob }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null) as { error?: string } | null;
      throw new FilesError(response.status, data?.error ?? 'failed');
    }
    return response;
  }
  return {
    async put(hash, blob, signal) { await request(hash, 'PUT', signal, { blob }); },
    async get(hash, signal) { return (await request(hash, 'GET', signal)).blob(); },
    async list(signal, sha256) {
      if (sha256 !== undefined && !validHash(sha256)) throw new FilesError(422, 'invalid');
      const files: StoredFile[] = [];
      let query = sha256 === undefined ? '' : '?sha256=' + sha256;
      for (;;) {
        const data = await (await request(null, 'GET', signal, { query })).json() as { files?: StoredFile[]; next?: string };
        if (!Array.isArray(data.files) || !data.files.every(validFile)) throw new FilesError(502, 'invalid');
        const previous = files.at(-1);
        const last = data.files.at(-1);
        files.push(...data.files);
        if (data.next === undefined) return files;
        if (sha256 !== undefined || !last || data.next !== `${last.createdAt}.${last.sha256}` || !advances(previous, last)) throw new FilesError(502, 'invalid');
        query = '?after=' + data.next;
      }
    },
    async remove(hash, signal) {
      try { await request(hash, 'DELETE', signal); }
      catch (error) { if (!(error instanceof FilesError && (error.status === 404 || (error.status === 409 && error.reason === 'in_use')))) throw error; }
    },
  };
}

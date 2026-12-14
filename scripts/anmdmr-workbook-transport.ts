import type { WorkbookDownload } from '../packages/importer/src/anmdmr-refresh';

export const ANMDMR_XLSX_URL =
  'https://nomenclator.anm.ro/files/nomenclator.xlsx';
const MAX_WORKBOOK_BYTES = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;

async function readWorkbook(response: Response): Promise<Uint8Array | null> {
  const size = response.headers.get('content-length');
  if (size !== null && Number(size) > MAX_WORKBOOK_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_WORKBOOK_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length === 0) return null;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function downloadAnmdmrWorkbook(
  request: typeof fetch,
): Promise<WorkbookDownload> {
  const response = await request(ANMDMR_XLSX_URL, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { ok: false, reason: 'upstream-http' };
  }
  const bytes = await readWorkbook(response);
  return bytes ? { ok: true, bytes } : { ok: false, reason: 'size' };
}

import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  fetchWithValidatedRedirects,
  validateOfficialTransferUrl,
} from '../../scripts/rcp-official-fetch.ts';
import {
  ensurePrivateDirectory,
  preparePrivateOutputPath,
  writePrivateFile,
} from '../../scripts/rcp-private-files.ts';

const HASH = 'a'.repeat(64);

type FetchCall = { readonly url: string };

function fetchScript(responses: readonly Response[]) {
  const calls: FetchCall[] = [];
  const fetcher = async (input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push({ url });
    const response = responses[calls.length - 1];
    if (!response) throw new Error('unexpected extra fetch');
    return response;
  };
  return { calls, fetcher };
}

describe('official source transfer validation', () => {
  it('rejects legacy plain HTTP without an independently pinned hash before any request', () => {
    expect(() =>
      validateOfficialTransferUrl('http://www.anm.ro/_/_RCP/FICT.pdf'),
    ).toThrow(/trusted SHA-256/u);
    expect(() =>
      validateOfficialTransferUrl('http://www.anm.ro/_/_RCP/FICT.pdf', HASH),
    ).not.toThrow();
    expect(() =>
      validateOfficialTransferUrl('https://www.anm.ro/_/_RCP/FICT.pdf'),
    ).not.toThrow();
  });

  it('validates a redirect destination before requesting it', async () => {
    const { calls, fetcher } = fetchScript([
      new Response(null, {
        status: 302,
        headers: { location: 'https://www.ema.europa.eu/ro/final.pdf' },
      }),
      new Response(new Uint8Array([1]), { status: 200 }),
    ]);
    const response = await fetchWithValidatedRedirects(
      'https://www.ema.europa.eu/ro/start.pdf',
      undefined,
      fetcher as typeof fetch,
    );
    expect(response.status).toBe(200);
    expect(calls.map((call) => call.url)).toEqual([
      'https://www.ema.europa.eu/ro/start.pdf',
      'https://www.ema.europa.eu/ro/final.pdf',
    ]);
  });

  it('never requests an unapproved redirect destination', async () => {
    const { calls, fetcher } = fetchScript([
      new Response(null, {
        status: 302,
        headers: { location: 'https://unapproved.example/remote.pdf' },
      }),
      new Response(new Uint8Array([1]), { status: 200 }),
    ]);
    await expect(
      fetchWithValidatedRedirects(
        'https://www.ema.europa.eu/ro/start.pdf',
        undefined,
        fetcher as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'invalid-source-url' });
    expect(calls).toHaveLength(1);
  });

  it('rejects an HTTPS-to-HTTP redirect downgrade before requesting it', async () => {
    const requested: string[] = [];
    const redirect = new Response(null, {
      status: 302,
      headers: { location: 'http://www.anm.ro/_/_RCP/example.pdf' },
    });
    await expect(
      fetchWithValidatedRedirects(
        'https://www.anm.ro/_/_RCP/example.pdf',
        'a'.repeat(64),
        async (input) => {
          requested.push(String(input));
          return redirect.clone();
        },
      ),
    ).rejects.toMatchObject({ code: 'invalid-source-url' });
    expect(requested).toEqual(['https://www.anm.ro/_/_RCP/example.pdf']);
  });

  it('rejects redirect loops within a small bound', async () => {
    const redirect = new Response(null, {
      status: 302,
      headers: { location: 'https://www.ema.europa.eu/ro/start.pdf' },
    });
    const { calls, fetcher } = fetchScript(
      Array.from({ length: 8 }, () => redirect),
    );
    await expect(
      fetchWithValidatedRedirects(
        'https://www.ema.europa.eu/ro/start.pdf',
        undefined,
        fetcher as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'invalid-source-url' });
    expect(calls.length).toBeLessThanOrEqual(6);
  });
});

describe('private output file boundaries', () => {
  it('creates private directories and files with restrictive permissions from creation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'intermed-private-files-'));
    try {
      const nested = join(directory, 'private-output');
      await ensurePrivateDirectory(nested);
      const filePath = join(nested, 'output.json');
      await writePrivateFile(filePath, '{"ok":true}\n');
      expect((await stat(nested)).mode & 0o777).toBe(0o700);
      expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite a symlinked output target', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'intermed-private-files-'));
    try {
      const victim = join(directory, 'victim.txt');
      const link = join(directory, 'output.json');
      writeFileSync(victim, 'original');
      symlinkSync(victim, link);
      await expect(writePrivateFile(link, 'replacement')).rejects.toMatchObject(
        { code: 'invalid-output-target' },
      );
      expect((await stat(victim)).isFile()).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('prepares regular existing outputs for exclusive recreation but rejects symlinks', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'intermed-private-files-'));
    try {
      const regular = join(directory, 'regular.json');
      writeFileSync(regular, 'old');
      await preparePrivateOutputPath(regular);
      await writePrivateFile(regular, 'new');
      expect((await stat(regular)).mode & 0o777).toBe(0o600);

      const victim = join(directory, 'victim.txt');
      const link = join(directory, 'linked.json');
      writeFileSync(victim, 'original');
      symlinkSync(victim, link);
      await expect(preparePrivateOutputPath(link)).rejects.toMatchObject({
        code: 'invalid-output-target',
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

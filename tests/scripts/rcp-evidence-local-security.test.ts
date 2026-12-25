import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { stat } from 'node:fs/promises';
import { physicalPathOutsideDirectory } from '../../scripts/rcp-private-files.ts';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchWithValidatedRedirects,
  validateOfficialTransferUrl,
} from '../../scripts/rcp-official-fetch.ts';
import {
  assertPrivateFilePermissionsSupported,
  ensurePrivateDirectory,
  preparePrivateOutputPath,
  writePrivateFile,
} from '../../scripts/rcp-private-files.ts';

const HASH = 'a'.repeat(64);

function privateTempDirectory(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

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

async function withFetchImplementation<T>(
  fetcher: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  vi.stubGlobal('fetch', fetcher);
  try {
    return await run();
  } finally {
    vi.unstubAllGlobals();
  }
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
    expect(() =>
      validateOfficialTransferUrl(
        'https://spor.ema.europa.eu/web-ui-data-backend/download/csv',
        HASH,
      ),
    ).not.toThrow();
    expect(() =>
      validateOfficialTransferUrl(
        'https://example.ema.europa.eu/fictional.csv',
      ),
    ).toThrow(/outside the approved official pilot boundary/u);
  });

  it('validates a redirect destination before requesting it', async () => {
    const { calls, fetcher } = fetchScript([
      new Response(null, {
        status: 302,
        headers: { location: 'https://www.ema.europa.eu/ro/final.pdf' },
      }),
      new Response(new Uint8Array([1]), { status: 200 }),
    ]);
    const response = await withFetchImplementation(
      fetcher as typeof fetch,
      () =>
        fetchWithValidatedRedirects(
          'https://www.ema.europa.eu/ro/start.pdf',
          undefined,
        ),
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
      withFetchImplementation(fetcher as typeof fetch, () =>
        fetchWithValidatedRedirects(
          'https://www.ema.europa.eu/ro/start.pdf',
          undefined,
        ),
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
      withFetchImplementation(
        (async (input) => {
          requested.push(String(input));
          return redirect.clone();
        }) as typeof fetch,
        () =>
          fetchWithValidatedRedirects(
            'https://www.anm.ro/_/_RCP/example.pdf',
            'a'.repeat(64),
          ),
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
      withFetchImplementation(fetcher as typeof fetch, () =>
        fetchWithValidatedRedirects(
          'https://www.ema.europa.eu/ro/start.pdf',
          undefined,
        ),
      ),
    ).rejects.toMatchObject({ code: 'invalid-source-url' });
    expect(calls.length).toBeLessThanOrEqual(6);
  });
});

describe('private output file boundaries', () => {
  it('creates private directories and files with restrictive permissions from creation', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
    try {
      const nested = join(directory, 'private-output');
      const filePath = join(nested, 'output.json');
      if (process.platform === 'win32') {
        await expect(ensurePrivateDirectory(nested)).rejects.toMatchObject({
          code: 'unsupported-platform',
        });
        mkdirSync(nested);
        await expect(writePrivateFile(filePath, '{}')).rejects.toMatchObject({
          code: 'unsupported-platform',
        });
        expect(existsSync(filePath)).toBe(false);
        return;
      }
      await ensurePrivateDirectory(nested);
      await writePrivateFile(filePath, '{"ok":true}\n');
      expect((await stat(nested)).mode & 0o777).toBe(0o700);
      expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails closed for simulated Windows private-file access before any write', () => {
    expect(() => assertPrivateFilePermissionsSupported('win32')).toThrow(
      /macOS or Linux/u,
    );
    expect(() => assertPrivateFilePermissionsSupported('darwin')).not.toThrow();
    expect(() => assertPrivateFilePermissionsSupported('linux')).not.toThrow();
  });

  it('refuses to overwrite a symlinked output target', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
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

  it('rejects in-boundary names that merely start with dot-dot as a string', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
    try {
      const boundary = join(directory, 'fake-repo');
      mkdirSync(boundary);
      await expect(
        physicalPathOutsideDirectory(join(boundary, '..fake'), boundary),
      ).rejects.toMatchObject({ code: 'invalid-output-directory' });
      const resolvedOutside = await physicalPathOutsideDirectory(
        join(directory, '..fake'),
        boundary,
      );
      expect(basename(resolvedOutside)).toBe('..fake');
      expect(basename(dirname(resolvedOutside))).toBe(basename(directory));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('uses platform separators rather than treating backslash as dot-dot evidence', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
    try {
      const boundary = join(directory, 'fake-repo');
      mkdirSync(boundary);
      const separatorSensitivePath = join(boundary, '..\\fake');
      if (process.platform === 'win32') {
        const resolvedOutside = await physicalPathOutsideDirectory(
          separatorSensitivePath,
          boundary,
        );
        expect(basename(resolvedOutside)).toBe('fake');
        expect(basename(dirname(resolvedOutside))).toBe(basename(directory));
      } else {
        await expect(
          physicalPathOutsideDirectory(separatorSensitivePath, boundary),
        ).rejects.toMatchObject({ code: 'invalid-output-directory' });
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects a symlinked private directory before changing its target mode', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
    try {
      const target = join(directory, 'dummy-target');
      const parent = join(directory, 'fake-output');
      mkdirSync(target);
      mkdirSync(parent);
      if (process.platform !== 'win32') chmodSync(target, 0o755);
      const modeBefore = (await stat(target)).mode & 0o777;
      const link = join(parent, 'source-cache');
      symlinkSync(target, link, 'dir');
      await expect(ensurePrivateDirectory(link)).rejects.toMatchObject({
        code: 'invalid-output-target',
      });
      expect((await stat(target)).mode & 0o777).toBe(modeBefore);
      if (process.platform !== 'win32') expect(modeBefore).toBe(0o755);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('prepares regular existing outputs for exclusive recreation but rejects symlinks', async () => {
    const directory = privateTempDirectory('intermed-private-files-');
    try {
      const regular = join(directory, 'regular.json');
      writeFileSync(regular, 'old');
      if (process.platform === 'win32') {
        await expect(preparePrivateOutputPath(regular)).rejects.toMatchObject({
          code: 'unsupported-platform',
        });
      } else {
        await preparePrivateOutputPath(regular);
        await writePrivateFile(regular, 'new');
        expect((await stat(regular)).mode & 0o777).toBe(0o600);
      }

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

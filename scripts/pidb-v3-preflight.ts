import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PidbV3Analyzer } from './pidb-v3-analyzer.ts';
import type {
  PidbV3PreflightOptions,
  PidbV3PreflightReport,
} from './pidb-v3-model.ts';
import {
  fail,
  PidbV3PreflightError,
  SafeXmlEventParser,
} from './pidb-v3-xml.ts';

export type { PidbV3PreflightOptions, PidbV3PreflightReport };

const DEFAULT_MAX_FILE_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_ELEMENTS = 2_000_000;
const DEFAULT_MAX_DEPTH = 64;
const DEFAULT_MAX_FIELD_CHARACTERS = 1024 * 1024;

function detectXmlEncoding(bytes: Buffer): string {
  if (
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xfe && bytes[1] === 0xff)
  )
    fail(
      'unsupported-encoding',
      'UTF-16 XML input is outside this preflight contract',
    );
  const prefix = bytes
    .subarray(0, Math.min(bytes.length, 4096))
    .toString('latin1');
  const match = /^\uFEFF?<\?xml\s+[^?]*?encoding\s*=\s*["']([^"']+)["']/iu.exec(
    prefix,
  );
  const label = (match?.[1] ?? 'utf-8').toLowerCase();
  if (label === 'utf-8' || label === 'utf8') return 'utf-8';
  if (label === 'iso-8859-1' || label === 'latin1') return 'iso-8859-1';
  fail(
    'unsupported-encoding',
    'XML encoding is outside this preflight contract',
  );
}

function decoderFor(encoding: string): {
  readonly write: (chunk: Buffer) => string;
  readonly end: () => string;
} {
  if (encoding === 'iso-8859-1')
    return {
      write: (chunk) => chunk.toString('latin1'),
      end: () => '',
    };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return {
    write: (chunk) => {
      try {
        return decoder.decode(chunk, { stream: true });
      } catch {
        fail(
          'malformed-encoding',
          'XML input is not valid for its declared encoding',
        );
      }
    },
    end: () => {
      try {
        return decoder.decode();
      } catch {
        fail('malformed-encoding', 'XML input ends inside a UTF-8 sequence');
      }
    },
  };
}

function isPathSeparator(value: string | undefined): boolean {
  return value === '/' || value === '\\';
}

export function validatePidbV3LocalPathLexically(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): void {
  const absolute =
    platform === 'win32'
      ? win32.isAbsolute(filePath)
      : posix.isAbsolute(filePath);
  if (!absolute)
    fail(
      'invalid-local-file',
      'An explicit absolute local file path is required',
    );
  if (isPathSeparator(filePath[0]) && isPathSeparator(filePath[1]))
    fail(
      'invalid-local-file',
      'UNC, device-namespace and network-style input paths are rejected before file access',
    );
}

function validateExpectedSha256(value: string | undefined): void {
  if (value !== undefined && !/^[0-9a-f]{64}$/u.test(value))
    fail('invalid-local-arguments', 'Expected SHA-256 must be lowercase hex');
}

export async function validatePidbV3PreflightFile(
  filePath: string,
  options: PidbV3PreflightOptions = {},
): Promise<PidbV3PreflightReport> {
  validatePidbV3LocalPathLexically(filePath);
  validateExpectedSha256(options.expectedSha256);
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const info = await lstat(filePath).catch(() => {
    fail('invalid-local-file', 'The explicit local input file is unavailable');
  });
  if (!info.isFile() || info.size === 0)
    fail(
      'invalid-local-file',
      'The explicit local input must be a nonempty regular file',
    );
  if (info.size > maxFileBytes)
    fail(
      'input-too-large',
      'The explicit local input exceeds the configured byte bound',
    );
  if (
    options.expectedBytes !== undefined &&
    info.size !== options.expectedBytes
  )
    fail(
      'input-metadata-mismatch',
      'Input byte count does not match expected metadata',
    );

  const parser = new SafeXmlEventParser({
    maxElements: options.maxElements ?? DEFAULT_MAX_ELEMENTS,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
  });
  const analyzer = new PidbV3Analyzer(
    options.maxFieldCharacters ?? DEFAULT_MAX_FIELD_CHARACTERS,
  );
  const hash = createHash('sha256');
  const handle = await open(filePath, 'r');
  try {
    let decoder: ReturnType<typeof decoderFor> | undefined;
    let encoding = '';
    const undecoded: Buffer[] = [];
    let undecodedBytes = 0;
    const decodeAndHandle = (chunk: Buffer) => {
      if (!decoder) return;
      for (const event of parser.feed(decoder.write(chunk)))
        analyzer.handle(event);
    };
    let bytesRead = 0;
    for await (const chunk of handle.createReadStream()) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytesRead += bytes.length;
      if (bytesRead > maxFileBytes)
        fail(
          'input-too-large',
          'The explicit local input exceeds the configured byte bound',
        );
      hash.update(bytes);
      if (!decoder) {
        undecoded.push(bytes);
        undecodedBytes += bytes.length;
        if (undecodedBytes < 1024) continue;
        const initialBytes = Buffer.concat(undecoded);
        encoding = detectXmlEncoding(initialBytes);
        decoder = decoderFor(encoding);
        for (const initial of undecoded) decodeAndHandle(initial);
        undecoded.length = 0;
      } else decodeAndHandle(bytes);
    }
    if (!decoder) {
      const initialBytes = Buffer.concat(undecoded);
      encoding = detectXmlEncoding(initialBytes);
      decoder = decoderFor(encoding);
      for (const initial of undecoded) decodeAndHandle(initial);
    }
    for (const event of parser.feed(decoder.end())) analyzer.handle(event);
    for (const event of parser.finish()) analyzer.handle(event);
    const sha256 = hash.digest('hex');
    if (
      options.expectedSha256 !== undefined &&
      sha256 !== options.expectedSha256
    )
      fail(
        'input-metadata-mismatch',
        'Input SHA-256 does not match expected metadata',
      );
    return analyzer.finish({ sha256, bytes: bytesRead, encoding });
  } finally {
    await handle.close();
  }
}

function parseCliArguments(argv: readonly string[]): {
  readonly filePath: string;
  readonly options: PidbV3PreflightOptions;
} {
  let filePath = '';
  const options: {
    expectedBytes?: number;
    expectedSha256?: string;
  } = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--expected-bytes') {
      const value = argv[index + 1];
      if (!value || !/^[0-9]+$/u.test(value))
        fail(
          'invalid-local-arguments',
          '--expected-bytes requires a nonnegative integer',
        );
      options.expectedBytes = Number(value);
      index += 1;
    } else if (argument === '--expected-sha256') {
      const value = argv[index + 1];
      if (!value)
        fail('invalid-local-arguments', '--expected-sha256 requires a value');
      options.expectedSha256 = value;
      index += 1;
    } else if (argument !== undefined && !argument.startsWith('-') && !filePath)
      filePath = argument;
    else
      fail(
        'invalid-local-arguments',
        'Usage: node scripts/pidb-v3-preflight.ts /absolute/local.xml [--expected-bytes N] [--expected-sha256 HEX]',
      );
  }
  if (!filePath)
    fail(
      'invalid-local-arguments',
      'An explicit absolute local XML file path is required',
    );
  return { filePath, options };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const { filePath, options } = parseCliArguments(process.argv.slice(2));
    const report = await validatePidbV3PreflightFile(filePath, options);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    if (error instanceof PidbV3PreflightError) {
      console.error(
        JSON.stringify({
          status: 'failed',
          code: error.code,
          detail: error.message,
        }),
      );
    } else {
      console.error(
        JSON.stringify({ status: 'failed', code: 'local-io-error' }),
      );
    }
    process.exitCode = 1;
  }
}

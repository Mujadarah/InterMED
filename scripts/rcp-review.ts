import {
  lstat,
  open,
  readdir,
  readFile,
  realpath,
  unlink,
} from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { stdin } from 'node:process';
import { text } from 'node:stream/consumers';
import {
  assertPrivateFilePermissionsSupported,
  physicalPathOutsideDirectory,
  writePrivateFile,
} from './rcp-private-files.ts';
import { hashText } from './rcp-evidence-shared.ts';
import { reviewSession } from './rcp-review-queue.ts';

async function checkPrivate(path: string, directory = false) {
  const stat = await lstat(path);
  if (
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o7777) !== (directory ? 0o700 : 0o600) ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw Error('Unsafe path');
}

const eventName = (index: number, raw: string) =>
  `event-${String(index + 1).padStart(4, '0')}-${hashText(raw)}.json`;

async function run() {
  assertPrivateFilePermissionsSupported();
  const [command, dir, ...extra] = process.argv.slice(2);
  if (
    !dir ||
    !isAbsolute(dir) ||
    extra.length ||
    !command ||
    !['show', 'decide', 'advance'].includes(command)
  )
    throw Error('Invalid arguments');
  const physical = await physicalPathOutsideDirectory(
    dir,
    resolve(import.meta.dirname, '..'),
  );
  if (physical !== resolve(dir) || physical !== (await realpath(dir)))
    throw Error('Symlink');
  await checkPrivate(physical, true);
  const lock = join(physical, '.review-lock');
  const handle = await open(lock, 'wx', 0o600);
  try {
    const session = reviewSession();
    const files = (await readdir(physical))
      .filter((file) => file !== '.review-lock')
      .sort();
    let index = 0;
    for (const file of files) {
      const path = join(physical, file);
      await checkPrivate(path);
      if (file === 'queue.json') continue;
      if (!/^event-\d{4}-[a-f0-9]{64}\.json$/u.test(file))
        throw Error('Unexpected file');
      const raw = await readFile(path, 'utf8');
      if (file !== eventName(index++, raw))
        throw Error('Unexpected file or audit gap');
      session.replay(raw);
    }
    if (command !== 'show') {
      const request: unknown =
        command === 'advance' ? null : JSON.parse(await text(stdin));
      if (command === 'decide' && !request) throw Error('Missing decision');
      const entry = session.record(new Date().toISOString(), request);
      const raw = JSON.stringify(entry) + '\n';
      const audit = await open(
        join(physical, eventName(index, raw)),
        'wx',
        0o600,
      );
      try {
        await audit.writeFile(raw);
        await audit.sync();
      } finally {
        await audit.close();
      }
    }
    const queue = session.queue();
    await writePrivateFile(
      join(physical, 'queue.json'),
      JSON.stringify(queue, null, 2) + '\n',
    );
    console.log(
      `Private fictional queue updated (${queue.cards.length} cards). Activation blocked.`,
    );
  } finally {
    await handle.close();
    await unlink(lock);
  }
}

run().catch(() => {
  console.error(
    'Review failed. Check command, private directory, audit sequence and decision token. Run show to verify before retrying.',
  );
  process.exitCode = 1;
});

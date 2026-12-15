import { afterEach, expect, test, vi } from 'vitest';
import ProgressReporter from '../../scripts/playwright-progress-reporter';

afterEach(() => {
  vi.restoreAllMocks();
});

test('logs each attempt with a stable identity, worker and reported outcome', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const reporter = new ProgressReporter();
  const testCase = {
    id: 'tablet-home',
    titlePath: () => [
      '',
      'webkit-tablet',
      'accessibility-audit.spec.ts',
      'Home',
    ],
  };
  const attempt = { retry: 0, workerIndex: 2 };

  reporter.onTestBegin(testCase, attempt);
  reporter.onTestEnd(testCase, {
    ...attempt,
    status: 'timedOut',
    duration: 30_000,
  });

  expect(
    log.mock.calls.map(([line]) =>
      JSON.parse(String(line).replace('[browser-progress] ', '')),
    ),
  ).toEqual([
    {
      event: 'test-start',
      id: 'tablet-home',
      title: ['webkit-tablet', 'accessibility-audit.spec.ts', 'Home'],
      retry: 0,
      worker: 2,
    },
    {
      event: 'test-finish',
      id: 'tablet-home',
      title: ['webkit-tablet', 'accessibility-audit.spec.ts', 'Home'],
      retry: 0,
      worker: 2,
      status: 'timedOut',
      durationMs: 30_000,
    },
  ]);
});

test('distinguishes a reported suite result from reporter exit', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const reporter = new ProgressReporter();

  expect(reporter.onEnd({ status: 'failed' })).toBeUndefined();
  await reporter.onExit();

  expect(log.mock.calls).toEqual([
    ['[browser-progress] {"event":"suite-finish","status":"failed"}'],
    ['[browser-progress] {"event":"reporter-exit"}'],
  ]);
});

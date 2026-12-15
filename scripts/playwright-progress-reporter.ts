import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';

type CaseIdentity = Pick<TestCase, 'id' | 'titlePath'>;
type AttemptIdentity = Pick<TestResult, 'retry' | 'workerIndex'>;

function emit(event: string, fields: Record<string, unknown> = {}) {
  console.log(`[browser-progress] ${JSON.stringify({ event, ...fields })}`);
}

function identity(test: CaseIdentity, result: AttemptIdentity) {
  return {
    id: test.id,
    title: test.titlePath().slice(1),
    retry: result.retry,
    worker: result.workerIndex,
  };
}

// Keep these breadcrumbs in the live job log, even if a run never produces
// its final summary or gets far enough to upload a Playwright trace.
export default class ProgressReporter implements Reporter {
  onTestBegin(test: CaseIdentity, result: AttemptIdentity) {
    emit('test-start', identity(test, result));
  }

  onTestEnd(
    test: CaseIdentity,
    result: AttemptIdentity & Pick<TestResult, 'status' | 'duration'>,
  ) {
    emit('test-finish', {
      ...identity(test, result),
      status: result.status,
      durationMs: result.duration,
    });
  }

  onEnd(result: Pick<FullResult, 'status'>) {
    emit('suite-finish', { status: result.status });
  }

  onExit() {
    emit('reporter-exit');
    return Promise.resolve();
  }
}

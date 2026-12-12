import { describe, expect, it, vi } from 'vitest';
import type { DatasetUpdateState } from '@intermed/domain';
import {
  createDatasetUpdateService,
  unavailableDatasetUpdateService,
} from './dataset-update';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createDatasetUpdateService', () => {
  it('delegates checkForUpdate and downloadAndActivate to the pipeline', async () => {
    const checked: DatasetUpdateState = { status: 'never-downloaded' };
    const downloaded: DatasetUpdateState = {
      status: 'update-failed',
      reason: 'bundle-unavailable',
      generation: null,
    };
    const pipeline = {
      checkForUpdate: vi.fn(async () => checked),
      downloadAndActivate: vi.fn(async () => downloaded),
    };
    const service = createDatasetUpdateService(pipeline);

    expect(service.available).toBe(true);
    await expect(service.checkForUpdate()).resolves.toBe(checked);
    await expect(service.downloadAndActivate()).resolves.toBe(downloaded);
    expect(pipeline.checkForUpdate).toHaveBeenCalledOnce();
    expect(pipeline.downloadAndActivate).toHaveBeenCalledOnce();
  });

  it('deduplicates concurrent triggers until the in-flight operation settles', async () => {
    const first = deferred<DatasetUpdateState>();
    const second = deferred<DatasetUpdateState>();
    const pipeline = {
      checkForUpdate: vi.fn(() => second.promise),
      downloadAndActivate: vi.fn(() => first.promise),
    };
    const service = createDatasetUpdateService(pipeline);

    const callA = service.downloadAndActivate();
    const callB = service.downloadAndActivate();
    const callC = service.checkForUpdate();

    expect(callB).toBe(callA);
    expect(callC).toBe(callA);
    await Promise.resolve();
    expect(pipeline.downloadAndActivate).toHaveBeenCalledTimes(1);
    expect(pipeline.checkForUpdate).not.toHaveBeenCalled();

    const completed: DatasetUpdateState = { status: 'never-downloaded' };
    first.resolve(completed);
    await expect(callA).resolves.toBe(completed);

    // Once settled, a new trigger is allowed.
    const nextCall = service.checkForUpdate();
    await Promise.resolve();
    expect(pipeline.checkForUpdate).toHaveBeenCalledTimes(1);
    second.resolve(completed);
    await expect(nextCall).resolves.toBe(completed);
  });

  it('releases the concurrency guard after a rejected operation', async () => {
    let attempts = 0;
    const pipeline = {
      checkForUpdate: vi.fn(async (): Promise<DatasetUpdateState> => {
        attempts += 1;
        if (attempts === 1) throw new Error('synthetic failure');
        return { status: 'never-downloaded' };
      }),
      downloadAndActivate: vi.fn(async (): Promise<DatasetUpdateState> => ({
        status: 'never-downloaded',
      })),
    };
    const service = createDatasetUpdateService(pipeline);

    await expect(service.checkForUpdate()).rejects.toThrow('synthetic failure');
    await expect(service.checkForUpdate()).resolves.toEqual({
      status: 'never-downloaded',
    });
    expect(attempts).toBe(2);
  });

  it('exposes unavailableDatasetUpdateService as unavailable', async () => {
    expect(unavailableDatasetUpdateService.available).toBe(false);
    await expect(
      unavailableDatasetUpdateService.checkForUpdate(),
    ).rejects.toThrow(/unavailable/i);
    await expect(
      unavailableDatasetUpdateService.downloadAndActivate(),
    ).rejects.toThrow(/unavailable/i);
  });
});

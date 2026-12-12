import { describe, expect, it } from 'vitest';
import { createLatestTaskQueue, createSerialTaskQueue } from '../src/shared/save-queue.js';

describe('草稿保存队列', () => {
  it('严格按加入顺序执行并等待最后一项完成', async () => {
    const queue = createSerialTaskQueue();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    const first = queue.enqueue(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
    });
    const second = queue.enqueue(async () => {
      events.push('second:start');
      events.push('second:end');
    });

    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, second, queue.idle()]);
    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  it('前一次保存失败后仍继续处理下一次保存', async () => {
    const queue = createSerialTaskQueue();
    const events: string[] = [];
    const failed = queue.enqueue(async () => {
      events.push('failed');
      throw new Error('save failed');
    });
    const recovered = queue.enqueue(async () => {
      events.push('recovered');
      return 'ok';
    });

    await expect(failed).rejects.toThrow('save failed');
    await expect(recovered).resolves.toBe('ok');
    expect(events).toEqual(['failed', 'recovered']);
  });
});

describe('草稿最新值保存队列', () => {
  it('保存进行中时只执行最后一个等待中的草稿快照', async () => {
    const queue = createLatestTaskQueue();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    const first = queue.enqueue(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
    });
    const superseded = queue.enqueue(async () => { events.push('second'); });
    const latest = queue.enqueue(async () => { events.push('latest'); });

    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, superseded, latest, queue.idle()]);
    expect(events).toEqual(['first:start', 'first:end', 'latest']);
  });

  it('当前保存失败后仍执行最新等待快照', async () => {
    const queue = createLatestTaskQueue();
    let rejectFirst!: (error: Error) => void;
    const firstGate = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
    const events: string[] = [];

    const failed = queue.enqueue(async () => firstGate);
    const recovered = queue.enqueue(async () => { events.push('recovered'); });
    rejectFirst(new Error('save failed'));

    await expect(failed).rejects.toThrow('save failed');
    await expect(recovered).resolves.toBeUndefined();
    await queue.idle();
    expect(events).toEqual(['recovered']);
  });
});

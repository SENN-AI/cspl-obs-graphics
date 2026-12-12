export type SerialTaskQueue = {
  enqueue<T>(task: () => Promise<T>): Promise<T>;
  idle(): Promise<void>;
};

export type LatestTaskQueue<T = void> = {
  enqueue(task: () => Promise<T>): Promise<T>;
  idle(): Promise<void>;
};

export function createSerialTaskQueue(): SerialTaskQueue {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(task: () => Promise<T>) {
      const result = tail.then(task);
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
    idle() {
      return tail;
    },
  };
}

type PendingTask<T> = {
  task: () => Promise<T>;
  waiters: Array<{ resolve: (value: T) => void; reject: (error: unknown) => void }>;
};

export function createLatestTaskQueue<T = void>(): LatestTaskQueue<T> {
  let running = false;
  let pending: PendingTask<T> | null = null;
  let idleWaiters: Array<() => void> = [];

  const resolveIdle = () => {
    if (running || pending) return;
    const waiters = idleWaiters;
    idleWaiters = [];
    waiters.forEach((resolve) => resolve());
  };

  const runNext = () => {
    if (running || !pending) {
      resolveIdle();
      return;
    }
    const current = pending;
    pending = null;
    running = true;
    void Promise.resolve()
      .then(current.task)
      .then(
        (value) => current.waiters.forEach(({ resolve }) => resolve(value)),
        (error) => current.waiters.forEach(({ reject }) => reject(error)),
      )
      .finally(() => {
        running = false;
        runNext();
      });
  };

  return {
    enqueue(task) {
      const result = new Promise<T>((resolve, reject) => {
        if (pending) {
          pending.task = task;
          pending.waiters.push({ resolve, reject });
        } else {
          pending = { task, waiters: [{ resolve, reject }] };
        }
      });
      runNext();
      return result;
    },
    idle() {
      if (!running && !pending) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
  };
}

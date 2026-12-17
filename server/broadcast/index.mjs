import { isDeepStrictEqual } from 'node:util';
import { createObs, diagnostics } from './obs.mjs';
import { execute, plan, selectSteps } from './plan.mjs';

/**
 * @typedef {import('../../src/broadcast/model.ts').BroadcastConfig} BroadcastConfig
 * @typedef {import('../../src/broadcast/model.ts').BroadcastStatus} BroadcastStatus
 * @typedef {NonNullable<BroadcastStatus['receipt']>} Receipt
 * @typedef {import('./plan.mjs').Job} Job
 * @typedef {{
 *   controller: AbortController
 *   action: string
 *   payload: Record<string, any>
 *   promise?: Promise<any>
 *   usesObs?: boolean
 * }} Task
 * @typedef {{
 *   controller: AbortController
 *   action: string
 *   payload?: Record<string, any>
 *   promise?: Promise<any>
 *   usesObs?: boolean
 * }} ActiveTask
 */

/**
 * @param {{
 *   getConfig: () => BroadcastConfig
 *   getPassword: () => unknown
 *   local: (action: string, payload: Record<string, any>) => Promise<any>
 *   notify: (status: BroadcastStatus) => void
 *   isCurrent?: (payload: Record<string, any>) => boolean
 * }} options
 */
export function createBroadcast({ getConfig, getPassword, local, notify, isCurrent = () => true }) {
  let closed = false;
  /** @type {ActiveTask | undefined} */
  let active;
  /** @type {Job | undefined} */
  let recovery;
  let recoveryId = 0;
  /** @type {{ action: string, payload: Record<string, any>, result: any, time: number, config: BroadcastConfig } | undefined} */
  let last;
  /** @type {BroadcastStatus} */
  const state = { connected: false, busy: '', obsError: '', canRetry: false, canLocal: false };
  const obs = createObs(getConfig, getPassword, publish);

  /** @param {Record<string, any>} patch */
  function publish(patch) {
    Object.assign(state, patch);
    notify(structuredClone(state));
  }

  function status() {
    obs.reconcile();
    if (recovery && !isCurrent(recovery.payload)) clearRecovery();
    return structuredClone(state);
  }

  function clearRecovery() {
    recovery = undefined;
    publish({ recoveryId: undefined, canRetry: false, canLocal: false, receipt: undefined });
  }

  /** @param {string} reason */
  function cancel(reason) {
    const running = active;
    active = undefined;
    recovery = undefined;
    last = undefined;
    running?.controller.abort(new Error(reason));
    if (running?.usesObs) obs.disconnect(reason);
  }

  async function emergency() {
    cancel('紧急停止已取消操作');
    /** @type {Receipt} */
    const receipt = { action: 'emergency', label: '紧急停止', steps: [{ label: '紧急停止', state: 'running' }] };
    /** @type {ActiveTask} */
    const task = { controller: new AbortController(), action: 'emergency' };
    active = task;
    publish({ receipt, busy: task.action, canRetry: false, canLocal: false });
    try {
      const result = await local('emergency', {});
      receipt.steps[0].state = 'success';
      return result ?? structuredClone(receipt);
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地执行失败';
      Object.assign(receipt.steps[0], { state: 'failed', error: message });
      throw new Error(`紧急停止失败：${message}`);
    } finally {
      if (active === task) {
        active = undefined;
        publish({ busy: '', receipt });
      }
    }
  }

  /**
   * @param {Task} task
   * @param {BroadcastConfig} config
   */
  async function perform(task, config) {
    const { action, payload, controller: { signal } } = task;
    if (diagnostics.has(action)) {
      task.usesObs = true;
      try {
        return await obs.inspect(action, config, payload, signal);
      } catch (error) {
        if (!signal.aborted) publish({ obsError: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    }

    const resume = action === 'retry' || action === 'local-only';
    if (resume && payload.recoveryId !== undefined && payload.recoveryId !== recoveryId)
      throw new Error('动作回执已变化，请重新核对失败步骤');
    const job = resume ? recovery : plan(action, payload, config);
    if (!job) throw new Error('没有可恢复的动作，请核对最新画面和动作回执。');
    if (resume && !isCurrent(job.payload)) {
      clearRecovery();
      throw new Error('比赛资料或输出已变化，原动作已取消。请核对后重新执行。');
    }
    const indices = selectSteps(job, action);
    if (!indices.length) throw new Error('没有符合条件的失败或未执行步骤');
    task.usesObs = indices.some(i => job.steps[i].kind !== 'local');
    recovery = undefined;
    last = undefined;
    try {
      const result = await execute(job, indices, config, signal, obs, local, publish, isCurrent);
      signal.throwIfAborted();
      if (!resume && !job.steps.some(step => step.kind === 'local' && step.action === 'replay')) {
        last = { action, payload: job.payload, result, time: performance.now(), config };
      }
      return result;
    } finally {
      if (!signal.aborted) {
        const canRetry = selectSteps(job, 'retry').length > 0;
        const canLocal = selectSteps(job, 'local-only').length > 0;
        const valid = isCurrent(job.payload);
        if (valid && (canRetry || canLocal)) {
          recovery = job;
          recoveryId++;
        }
        if (valid) publish({ canRetry, canLocal, recoveryId });
        else clearRecovery();
      }
    }
  }

  /**
   * @param {string} action
   * @param {Record<string, any>} [payload]
   * @param {import('node:http').ServerResponse} [response]
   * @param {boolean} [nativeOnly]
   * @returns {Promise<any>}
   */
  async function run(action, payload = {}, response, nativeOnly = false) {
    if (closed) throw new Error('导播服务已关闭');
    if (action === 'emergency') return emergency();
    if (action === 'obs:disconnect') {
      if (active?.usesObs) {
        cancel('OBS 连接已关闭，操作已取消');
        publish({ busy: '', receipt: undefined, canRetry: false, canLocal: false });
      }
      obs.disconnect('');
      return;
    }

    if (typeof action !== 'string' || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('导播指令或参数无效');
    }
    if (action === 'custom') {
      const { id, ...params } = payload;
      if (typeof id !== 'string' || !id.startsWith('custom:')) throw new Error('请指定自定义动作');
      action = id;
      payload = params;
    }
    if (active) {
      if (active.action === action && isDeepStrictEqual(active.payload, payload)) return active.promise;
      throw Object.assign(new Error('正在执行其他操作，请稍后再试'), { code: 'ACTION_BUSY' });
    }
    obs.reconcile();
    const config = structuredClone(getConfig());
    if (nativeOnly) config.actions = [];
    if (last?.action === action && performance.now() - last.time < 300 &&
        isDeepStrictEqual(last.payload, payload) && isDeepStrictEqual(last.config, config)) {
      return last.result;
    }

    /** @type {PromiseWithResolvers<any>} */
    const { promise, resolve, reject } = Promise.withResolvers();
    const controller = new AbortController();
    /** @type {Task} */
    const task = { action, payload: structuredClone(payload), controller, promise };
    active = task;
    const onClose=()=>{
      if (response && !response.writableEnded && active===task) cancelActive('控制台已断开，取消后续步骤')
    }
    response?.once('close',onClose)
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    publish({ busy: action });
    perform(task, config).finally(() => {
      response?.off('close',onClose)
      if (active !== task) return;
      active = undefined;
      publish({ busy: '' });
    }).then(resolve, reject);
    return promise;
  }

  function close() {
    if (closed) return;
    closed = true;
    cancel('导播服务已关闭');
    obs.disconnect('');
    publish({ busy: '', receipt: undefined, canRetry: false, canLocal: false });
  }

  /** @param {string} reason */
  function cancelActive(reason) {
    cancel(reason)
    publish({busy:'',canRetry:false,canLocal:false,receipt:undefined,recoveryId:undefined})
  }
  return { run, status, close, cancelActive };
}

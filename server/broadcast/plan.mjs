import { actionLabels, customId, maxDelay, maxSteps } from './catalog.mjs';
import { name } from './sources.mjs';
import { setTimeout as wait } from 'node:timers/promises';

/**
 * @typedef {{ kind: 'local', delayMs: number, action: string, label: string }
 *   | { kind: 'scene', delayMs: number, scene: string, label: string }
 *   | { kind: 'source', delayMs: number, scene: string, source: string, visible: boolean, label: string }} PlanStep
 * @typedef {{ label: string, state: 'pending' | 'running' | 'success' | 'failed' | 'skipped', error?: string }} ReceiptStep
 * @typedef {{
 *   payload: Record<string, any>
 *   steps: PlanStep[]
 *   action: string
 *   receipt: { action: string, label: string, steps: ReceiptStep[] }
 * }} Job
 */

/** @type {Record<string, string>} */
const labels = actionLabels;

/**
 * @param {any} step
 * @returns {PlanStep}
 */
function validate(step) {
  const { kind, delayMs } = step ?? {};
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > maxDelay) {
    throw new Error('步骤延时须为 0 至 60000 毫秒的整数');
  }
  if (kind === 'local' && typeof step.action === 'string' && Object.hasOwn(actionLabels, step.action)
    && step.action !== 'emergency') {
    return { kind, delayMs, action: step.action, label: labels[step.action] };
  }
  if (kind === 'scene') {
    const scene = name(step.scene, '映射场景');
    return { kind, delayMs, scene, label: `切换场景 · ${scene}` };
  }
  if (kind === 'source' && typeof step.visible === 'boolean') {
    const scene = name(step.scene, '映射场景');
    const source = name(step.source, '映射来源');
    return { kind, delayMs, scene, source, visible: step.visible,
      label: `${step.visible ? '显示' : '隐藏'}来源 · ${scene} / ${source}` };
  }
  throw new Error('不支持此步骤，紧急停止只能单独执行');
}

/**
 * @param {string} action
 * @param {Record<string, any>} payload
 * @param {import('../../src/broadcast/model.ts').BroadcastConfig} config
 * @returns {Job}
 */
export function plan(action, payload, config) {
  const builtIn = Object.hasOwn(labels, action);
  if (!builtIn && !customId.test(action)) throw new Error('未知导播动作');
  const entries = (config.actions ?? []).filter(item => item.id === action);
  if (entries.length > 1) throw new Error('动作标识重复');
  const entry = entries[0];
  if (!entry && !builtIn) throw new Error('找不到自定义动作');
  const label = builtIn ? labels[action] : name(entry?.label, '动作名称').trim();
  if (!builtIn && (Object.values(labels).includes(label) ||
    config.actions.some(item => item.id !== action && item.label?.trim() === label))) {
    throw new Error('动作名称重复，请更换自定义名称');
  }
  const raw = entry ? entry.steps : [{ kind: 'local', action, delayMs: 0 }];
  if (!Array.isArray(raw) || !raw.length || raw.length > maxSteps) {
    throw new Error(`每个动作需要 1 至 ${maxSteps} 个步骤`);
  }
  const steps = raw.map(validate);
  return {
    payload: structuredClone(payload), steps, action,
    receipt: { action, label, steps: steps.map(step => ({ label: step.label, state: 'pending' })) },
  };
}

/**
 * @param {Job} job
 * @param {string} mode
 * @returns {number[]}
 */
export function selectSteps(job, mode) {
  const results = job.receipt.steps;
  return job.steps.flatMap((step, i) => {
    const { state } = results[i];
    if (mode === 'retry' && state !== 'failed') return [];
    if (mode === 'local-only' && (step.kind !== 'local' || !['failed', 'skipped'].includes(state))) return [];
    return [i];
  });
}

/**
 * @param {Job} job
 * @param {number[]} indices
 * @param {import('../../src/broadcast/model.ts').BroadcastConfig} config
 * @param {AbortSignal} signal
 * @param {import('./obs.mjs').ObsService} obs
 * @param {(action: string, payload: Record<string, any>) => Promise<any>} local
 * @param {(patch: Record<string, any>) => void} publish
 * @param {(payload: Record<string, any>) => boolean} isCurrent
 */
export async function execute(job, indices, config, signal, obs, local, publish, isCurrent) {
  const { steps, payload, receipt } = job;
  const results = receipt.steps;
  const mapped = indices.filter(i => steps[i].kind !== 'local');
  /** @type {Map<number, () => Promise<any>>} */
  const commands = new Map();
  let connected = signal;
  let current = indices[0];
  /** @type {any} */
  let result;
  for (const i of indices) results[i] = { label: steps[i].label, state: 'pending' };
  publish({ receipt, canRetry: false, canLocal: false });

  try {
    if (mapped.length) {
      current = mapped[0];
      const { prepare, disconnected } = await obs.mappings(config, signal);
      connected = AbortSignal.any([signal, disconnected]);
      for (const i of mapped) {
        current = i;
        commands.set(i, await prepare(/** @type {import('./obs.mjs').MappingStep} */ (steps[i])));
      }
    }
    for (const i of indices) {
      current = i;
      signal.throwIfAborted();
      const step = steps[i];
      results[i].state = 'running';
      publish({ receipt });
      if (step.delayMs) await wait(step.delayMs, undefined, { signal: connected });
      connected.throwIfAborted();
      if (!isCurrent(payload)) throw new Error('比赛资料或输出已变化，已取消后续步骤');
      const command = /** @type {() => Promise<any>} */ (commands.get(i));
      result = step.kind === 'local'
        ? await local(step.action, payload)
        : await command();
      signal.throwIfAborted();
      results[i].state = 'success';
    }
    publish({ receipt });
    return result ?? structuredClone(receipt);
  } catch (error) {
    signal.throwIfAborted();
    const cause = /** @type {{ name?: unknown }} */ (error);
    if (connected.aborted && (cause?.name === 'AbortError' || error === connected.reason)) {
      error = connected.reason;
      current = mapped.find(i => results[i].state !== 'success') ?? current;
    }
    const message = error instanceof Error ? error.message : '执行失败，请检查动作配置';
    for (const i of indices) {
      if (results[i].state !== 'success') results[i].state = 'skipped';
    }
    Object.assign(results[current], { state: 'failed', error: message });
    const obsError = steps[current].kind !== 'local' ? { obsError: message } : {};
    publish({ receipt, ...obsError });
    throw new Error(`「${receipt.label}」第 ${current + 1} 步 · ${steps[current].label} 失败：${message}`);
  }
}

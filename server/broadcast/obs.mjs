import { connect, endpoint } from './socket.mjs';
import { inspectSource, readOverview, readScenes, resolveMapping, writeSource } from './sources.mjs';

/**
 * @typedef {import('./socket.mjs').ObsConnection & { port?: number, host?: string }} ObsClient
 * @typedef {import('../../src/broadcast/model.ts').BroadcastConfig} BroadcastConfig
 * @typedef {import('../../src/broadcast/model.ts').Inspection} Inspection
 * @typedef {import('../../src/broadcast/model.ts').Overview} Overview
 * @typedef {{ kind: 'scene', scene: string } | { kind: 'source', scene: string, source: string, visible: boolean }} MappingStep
 * @typedef {{
 *   inspect: (action: string, config: BroadcastConfig, payload: Record<string, any>, signal: AbortSignal) => Promise<any>
 *   mappings: (config: BroadcastConfig, signal: AbortSignal) => Promise<{
 *     prepare: (step: MappingStep) => Promise<() => Promise<any>>
 *     disconnected: AbortSignal
 *   }>
 *   reconcile: () => void
 *   disconnect: (reason: string) => void
 * }} ObsService
 */

export const diagnostics = new Set(['obs:check', 'obs:inspect', 'obs:create', 'obs:repair']);

/**
 * @param {() => BroadcastConfig} getConfig
 * @param {() => unknown} getPassword
 * @param {(patch: Record<string, any>) => void} publish
 * @returns {ObsService}
 */
export function createObs(getConfig, getPassword, publish) {
  /** @type {ObsClient | undefined} */
  let client;
  /** @type {Overview | undefined} */
  let overview;
  /** @type {Inspection | undefined} */
  let source;
  /** @type {string | undefined} */
  let lastEndpoint;

  /** @param {string} reason */
  function clear(reason) {
    client = undefined;
    overview = undefined;
    source = undefined;
    publish({ connected: false, overview, source, obsError: reason });
  }

  /** @param {string} reason */
  function disconnect(reason) {
    if (client) client.close(reason);
    else clear(reason);
  }

  function reconcile() {
    const config = getConfig();
    const key = [config.enabled, config.host, config.port].join('|');
    const changed = lastEndpoint !== undefined && lastEndpoint !== key;
    lastEndpoint = key;
    if (!client) {
      if (changed) publish({ obsError: '' });
      return;
    }
    if (!config.enabled) return disconnect('');
    if (config.port !== client.port || config.host !== client.host) {
      disconnect('OBS 连接参数已变更，请重新连接');
    }
  }

  /** @param {string} type @param {any} data */
  function event(type, data) {
    if (type === 'CurrentSceneCollectionChanging' || type === 'CurrentSceneCollectionChanged') {
      disconnect('OBS 场景集合已变化，请重新检查');
    } else if (type === 'CurrentProgramSceneChanged' && overview) {
      overview = { ...overview, currentScene: data.sceneName };
      publish({ overview });
    } else if (/^(Scene|Input)/.test(type) && overview) {
      overview = { ...overview, stale: true };
      source = undefined;
      publish({ overview, source });
    }
  }

  /**
   * @param {BroadcastConfig} config
   * @param {AbortSignal} signal
   * @returns {Promise<{ request: (type: string, data?: Record<string, any>) => Promise<any>, disconnected: AbortSignal }>}
   */
  async function session(config, signal) {
    signal.throwIfAborted();
    reconcile();
    const url = endpoint(config);
    if (endpoint(getConfig()) !== url) throw new Error('OBS 连接参数已变更');
    if (!client) {
      client = connect(url, getPassword, clear, event);
      client.port = config.port;
      client.host = config.host;
      const opening = client;
      await opening.ready;
      signal.throwIfAborted();
      if (client !== opening) throw new Error('OBS 连接已断开');
      publish({ connected: true, obsError: '' });
    }
    const active = client;
    /** @param {string} type @param {Record<string, any>} [data] */
    const request = (type, data) => {
      signal.throwIfAborted();
      reconcile();
      if (!active || client !== active) throw new Error('OBS 连接已断开，请重新检查');
      return active.request(type, data);
    };
    return { request, disconnected: active.disconnected };
  }

  /**
   * @param {string} action
   * @param {BroadcastConfig} config
   * @param {Record<string, any>} payload
   * @param {AbortSignal} signal
   */
  async function inspect(action, config, payload, signal) {
    const previous = source;
    source = undefined;
    if (overview) overview = { ...overview, stale: true };
    publish({ source, overview, obsError: '' });
    const { request } = await session(config, signal);
    /** @returns {Promise<Inspection | undefined>} */
    async function refresh() {
      const info = await readOverview(request);
      signal.throwIfAborted();
      overview = info;
      publish({ overview });
      if (action === 'obs:check') return;
      const result = await inspectSource(request, info, config, payload.outputUrl);
      signal.throwIfAborted();
      source = result;
      publish({ source });
      return result;
    }
    const inspected = await refresh();
    if (action === 'obs:check') return structuredClone(overview);
    if (action === 'obs:inspect') return structuredClone(source);
    if (!inspected) throw new Error('来源检查未完成，请重新检查');
    const current = getConfig();
    if (config.sceneName !== current.sceneName || config.sourceName !== current.sourceName ||
        previous?.fingerprint !== inspected.fingerprint || previous?.sceneName !== inspected.sceneName ||
        previous?.inputName !== inspected.inputName || previous?.outputUrl !== inspected.outputUrl) {
      throw new Error('来源或配置有变，请先检查来源再操作');
    }
    await writeSource(request, action, inspected, payload);
    source = undefined;
    publish({ source });
    const verified = await refresh();
    if (verified?.state !== 'ready') throw new Error('写入后检查未通过，请核对 OBS 来源设置');
    return structuredClone(verified);
  }

  /**
   * @param {BroadcastConfig} config
   * @param {AbortSignal} signal
   */
  async function mappings(config, signal) {
    const { request, disconnected } = await session(config, signal);
    const { scenes } = await readScenes(request);
    publish({ obsError: '' });
    /** @param {MappingStep} step @returns {Promise<() => Promise<any>>} */
    async function prepare(step) {
      const [type, data] = await resolveMapping(request, scenes, step);
      return async () => {
        if (step.kind === 'source') {
          const [, latest] = await resolveMapping(request, scenes, step);
          if (latest.sceneItemId !== data.sceneItemId) throw new Error('OBS 来源已变更，请重新检查');
        }
        await request(type, data);
      };
    }
    return { prepare, disconnected };
  }

  return { inspect, mappings, reconcile, disconnect };
}

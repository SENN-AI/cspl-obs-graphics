import { connect, endpoint } from './socket.mjs';
import { inspectSource, readOverview, readScenes, resolveMapping, writeSource } from './sources.mjs';

export const diagnostics = new Set(['obs:check', 'obs:inspect', 'obs:create', 'obs:repair']);

export function createObs(getConfig, getPassword, publish) {
  let client;
  let overview;
  let source;
  let lastEndpoint;

  function clear(reason) {
    client = undefined;
    overview = undefined;
    source = undefined;
    publish({ connected: false, overview, source, obsError: reason });
  }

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
    const request = (type, data) => {
      signal.throwIfAborted();
      reconcile();
      if (!active || client !== active) throw new Error('OBS 连接已断开，请重新检查');
      return active.request(type, data);
    };
    return { request, disconnected: active.disconnected };
  }

  async function inspect(action, config, payload, signal) {
    const previous = source;
    source = undefined;
    if (overview) overview = { ...overview, stale: true };
    publish({ source, overview, obsError: '' });
    const { request } = await session(config, signal);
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
    }
    await refresh();
    if (action === 'obs:check') return structuredClone(overview);
    if (action === 'obs:inspect') return structuredClone(source);
    const current = getConfig();
    if (config.sceneName !== current.sceneName || config.sourceName !== current.sourceName ||
        previous?.fingerprint !== source.fingerprint || previous?.sceneName !== source.sceneName ||
        previous?.inputName !== source.inputName || previous?.outputUrl !== source.outputUrl) {
      throw new Error('来源或配置有变，请先检查来源再操作');
    }
    await writeSource(request, action, source, payload);
    source = undefined;
    publish({ source });
    await refresh();
    if (source?.state !== 'ready') throw new Error('写入后检查未通过，请核对 OBS 来源设置');
    return structuredClone(source);
  }

  async function mappings(config, signal) {
    const { request, disconnected } = await session(config, signal);
    const { scenes } = await readScenes(request);
    publish({ obsError: '' });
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

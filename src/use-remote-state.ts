import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { io } from 'socket.io-client';
import { ensureStateLibrary } from './shared/library.js';
import { savedDraftFingerprint } from './shared/draft-content.mjs';
import { readPayload } from './shared/http.js';
import type { GraphicDraft, GraphicState } from './shared/state.js';

export type RuntimeStatus = { appId: string; version: string; buildId: string; installationId: string; outputClients: number; visibilityEpoch: number; outputUrl: string; controlUrl: string; export: { ready: boolean; message: string } };

export function useRemoteState() {
  const [state, rawSetState] = useState<GraphicState | null>(null);
  const current = useRef<GraphicState | null>(null);
  const dirty = useRef(false);
  const [connected, setConnected] = useState(false);
  const [serviceConnected, setServiceConnected] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [conflict, setConflict] = useState<GraphicState | null>(null);
  const retryRef = useRef<() => void>(() => undefined);
  const setState: Dispatch<SetStateAction<GraphicState | null>> = useCallback((action) => {
    const next = typeof action === 'function' ? action(current.current) : action;
    current.current = next;
    rawSetState(next);
  }, []);
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let loading = false;
    let pending: AbortController | undefined;
    const query = new URLSearchParams(location.search);
    const output = location.pathname.startsWith('/render') && query.get('capture') !== '1' && query.get('mode') !== 'draft';
    const socket = io({ transports: ['websocket'], auth: { role: output ? 'output' : 'control' } });
    const load = async () => {
      if (loading || !socket.connected) return;
      loading = true;
      const request = ++generation;
      const controller = new AbortController();
      pending = controller;
      const timer = window.setTimeout(() => controller.abort(), 12000);
      const options = { signal: controller.signal };
      setConnected(false);
      try {
        const [payload, status] = await Promise.all([
          fetch('/api/state', options).then((r) => readPayload(r, '读取资料失败')),
          fetch('/api/runtime', options).then((r) => readPayload(r, '读取运行状态失败')),
        ]);
        if (disposed || request !== generation || !socket.connected) return;
        if (!payload?.draft || !payload?.live || !payload?.library) throw new Error('服务返回的资料不完整，请检查版本与服务日志。');
        const remote = ensureStateLibrary(payload);
        setRuntime(status);
        setLoadError('');
        if (dirty.current && current.current && savedDraftFingerprint(current.current.draft) !== savedDraftFingerprint(remote.draft)) {
          setConflict(remote);
          setState({ ...remote, draft: current.current.draft });
          return;
        }
        dirty.current = false;
        setConflict(null);
        setState(remote);
        setConnected(true);
      } catch (error) {
        if (!disposed && request === generation) setLoadError(controller.signal.aborted ? '读取超时，请重试。' : error instanceof Error ? error.message : '读取失败，请重试。');
      } finally {
        window.clearTimeout(timer);
        controller.abort();
        if (request === generation) { loading = false; pending = undefined; }
      }
    };
    retryRef.current = () => { if (socket.connected) void load(); else socket.connect(); };
    socket.on('connect', () => { setServiceConnected(true); void load(); });
    socket.on('connect_error', () => { setServiceConnected(false); setConnected(false); setLoadError('无法连接本地服务，请运行 npm start，确认端口未被占用后重试。'); });
    socket.on('disconnect', () => { generation += 1; pending?.abort(); loading = false; setConflict(null); setServiceConnected(false); setConnected(false); });
    socket.on('state:runtime', setRuntime);
    socket.on('state:live', (live) => setState((old) => old ? { ...old, live } : old));
    socket.on('state:holding-countdown', (holdingCountdown) => setState((old) => old ? { ...old, holdingCountdown } : old));
    socket.on('state:audio-cues', (audioCues) => setState((old) => old ? { ...old, audioCues } : old));
    return () => { disposed = true; pending?.abort(); socket.close(); };
  }, [setState]);
  return { state, setState, connected, serviceConnected, runtime, loadError, conflict, dirty,
    audioCueApiAvailable: state ? true : null,
    retry: () => retryRef.current(),
    markDraftDirty: () => { dirty.current = true; },
    acknowledgeDraft: (snapshot: GraphicDraft) => { if (current.current && savedDraftFingerprint(current.current.draft) === savedDraftFingerprint(snapshot)) dirty.current = false; },
    resolveConflict: (useLocal: boolean) => {
      if (!conflict || !serviceConnected) return;
      if (!useLocal) {
        dirty.current = false;
        setState(old => old && { ...old, draft: conflict.draft });
      }
      setConflict(null); setConnected(true);
    },
  };
}

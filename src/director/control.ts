import { useEffect, useRef, useState } from 'react'
import { appendUploads, type Snapshot, type Studio } from './model'
import type { MediaStatus, MediaCommand, Channel, Track } from '../media/model'
import type { BroadcastStatus } from '../broadcast/model'
import { prepareImageForUpload } from '../shared/image-upload'
import { combine } from '../shared/reconcile.mjs'
import type { Appearance, DesktopBridge, Question } from '../shared/desktop'
import { useQuestion } from './Dialogs'

declare global {
  interface Window {
    director: DesktopBridge
    imageReady?: Promise<void>
  }
}
export type Machine = {
  appearance: Appearance
  warning?: string
  version: string
  root: string
  nextRoot?: string
  enabled: boolean
  keys: Record<string, string>
  conflicts: string[]
  startAtLogin: boolean
  external: boolean
  passwordSet: boolean
  freeGB: number
}
export type Monitor = Pick<Snapshot, 'epoch' | 'clock' | 'live' | 'previous' | 'revision'> & {
  outputUrl: string
  connected: number
  media: MediaStatus | null
  signal: number
  receipt: null | {
    signal: number
    revision: number
    delay: number | null
    fps: number
    at: number
    error: string
  }
  obs: BroadcastStatus
  errors: string[]
  warnings: string[]
  storageError: string
}
export const desktop = window.director
class Failure extends Error {
  constructor(
    message: string,
    readonly info: { warnings?: string[]; approved?: string[]; conflict?: boolean; revision?: number },
  ) {
    super(message)
  }
}
export async function api<T>(path: string, data?: unknown, method = data ? 'POST' : 'GET'): Promise<T> {
  const form = data instanceof FormData
  const response = await fetch('/api/' + path, {
    method,
    headers: form || !data ? {} : { 'Content-Type': 'application/json' },
    body: form ? data : JSON.stringify(data),
    signal: path === 'action' ? undefined : AbortSignal.timeout(form ? 180000 : 15000),
  })
  const result = await response.json()
  if (!response.ok) throw new Failure(result.error || '操作失败', result)
  return result
}
let activeUploads = 0
export async function upload(file: File) {
  activeUploads++
  try {
    const isVideo = /\.(webm|mp4)$/i.test(file.name)
    const form = new FormData()
    const payload = file.type.startsWith('image/') ? (await prepareImageForUpload(file)).file : file
    form.append(isVideo ? 'video' : 'asset', payload)
    return (await api<{ url: string }>(isVideo ? 'videos' : 'assets', form)).url
  } finally {
    activeUploads--
  }
}

export function useDirector() {
  const [state, set] = useState<Snapshot>()
  const [monitor, update] = useState<Monitor>()
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const [online, connect] = useState(false)
  const [saving, mark] = useState(false)
  const [undoCount, setCount] = useState(0)
  const current = useRef<Snapshot | undefined>(undefined)
  const version = useRef(0)
  const undo = useRef<{ before: Studio; after: Studio }[]>([])
  const [conflict, setConflict] = useState<number>()
  const resolveAt = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  const block = useRef(false)
  const scheduled = useRef<number>(0)
  const pending = useRef<Promise<void> | null>(null)
  const actionEpoch = useRef(0)
  const cancel = useRef(0)
  const requestSeq = useRef(0)
  const { question, ask, answer } = useQuestion()
  async function confirmEdit(prompt: Question) {
    if (!(await ask(prompt))) return false
    if (JSON.stringify(state?.studio) === JSON.stringify(current.current?.studio)) return true
    notify('草稿已变更，请核对后重新操作')
    return false
  }
  function apply(next: Snapshot) {
    version.current = next.revision
    current.current = next
    set(next)
  }
  async function reload(force = false) {
    const next = await api<Snapshot>('studio')
    if (!force && (dirty.current || version.current > next.revision)) return
    actionEpoch.current = Math.max(next.epoch, actionEpoch.current)
    apply(next)
    connect(true)
    fail('')
    block.current = false
    dirty.current = false
    mark(false)
    if (force) {
      undo.current = []
      setCount(0)
    }
    setConflict(undefined)
  }
  async function refresh() {
    const seq = ++requestSeq.current
    try {
      const info = await api<Monitor>('monitor')
      if (seq !== requestSeq.current) return
      actionEpoch.current = info.epoch
      update(info)
      connect(true)
      if (!current.current || (!dirty.current && version.current < info.revision)) await reload()
    } catch {
      if (seq === requestSeq.current) connect(false)
    }
  }
  function flush(): Promise<void> {
    window.clearTimeout(scheduled.current)
    if (pending.current) return pending.current
    if (block.current) return Promise.reject(Error('请先解决保存冲突'))
    if (!dirty.current) return Promise.resolve()
    pending.current = (async () => {
      try {
        while (dirty.current && current.current) {
          const saved = current.current
          const next = await api<Snapshot>(
            'studio',
            { revision: saved.revision, studio: saved.studio, resolveAt: resolveAt.current },
            'PUT',
          )
          resolveAt.current = undefined
          setConflict(undefined)
          if (current.current === saved) {
            dirty.current = false
            apply(next)
            mark(false)
          } else apply({ ...next, studio: combine(saved.studio, current.current.studio, next.studio) })
          fail('')
        }
      } catch (e) {
        resolveAt.current = undefined
        setConflict(e instanceof Failure && e.info.conflict ? e.info.revision : undefined)
        block.current = true
        fail((e as Error).message)
        throw e
      } finally {
        pending.current = null
      }
    })()
    return pending.current
  }
  function change(studio: Studio, record = true) {
    if (!current.current) return
    if (record) {
      undo.current = [...undo.current.slice(-49), { before: current.current.studio, after: studio }]
      setCount(undo.current.length)
    }
    dirty.current = true
    mark(true)
    apply({ ...current.current, studio })
    window.clearTimeout(scheduled.current)
    scheduled.current = window.setTimeout(() => void flush().catch(() => {}), 350)
  }
  function append(kind: Channel, items: Track[]) {
    const latest = current.current?.studio
    if (!state || !latest) return
    const next = appendUploads(state.studio, latest, kind, items)
    change(next)
    if (next.book === latest.book) notify('原播放列表已变动，上传的文件已保存在素材库')
  }
  const reverse = () => {
    const prev = undo.current.at(-1)
    if (!prev || !current.current) return
    try {
      const reverted = combine(prev.after, prev.before, current.current.studio)
      change(reverted, false)
      undo.current.pop()
      setCount(undo.current.length)
    } catch {
      notify('其他窗口已修改同一内容，已保留最新草稿')
    }
  }
  async function resolve(keep: boolean) {
    if (!keep) {
      if (
        !(await confirmEdit({
          title: '载入最新草稿？',
          message: '本窗口尚未保存的修改将被放弃。正在播出的画面保持不变。',
          action: '放弃修改并载入',
          danger: true,
        }))
      )
        return
      await reload(true)
      return
    }
    if (
      conflict &&
      !(await confirmEdit({
        title: '保留本窗口的修改？',
        message: '仅用本窗口的值覆盖冲突字段，其他字段会合并最新内容。',
        action: '保留并合并',
      }))
    )
      return
    resolveAt.current = conflict
    block.current = false
    fail('')
    await flush()
  }
  async function run(action: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    const fast = ['emergency', 'hide', 'stop', 'mute'].includes(action)
    if (action === 'emergency' || action === 'hide') {
      cancel.current++
      answer(false)
    }
    const key = cancel.current
    const epoch = actionEpoch.current
    try {
      if (!fast) await flush()
      const request = { action, payload: { ...payload, epoch, revision: version.current } }
      if (key !== cancel.current) return
      let result
      try {
        result = await api('action', request)
      } catch (e) {
        if (!(e instanceof Failure) || !e.info.warnings || key !== cancel.current) throw e
        const accepted = await ask({ title: '上屏前确认', message: e.info.warnings, action: '确认继续' })
        if (!accepted || key !== cancel.current) return
        result = await api('action', { action, payload: { ...request.payload, approved: e.info.approved } })
      }
      if (action === 'emergency') notify('已停止 CSPL 画面和声音')
      return result
    } catch (e) {
      notify((e as Error).message)
      throw e
    } finally {
      void refresh()
    }
  }
  async function mix({ action, value }: Pick<MediaCommand, 'action' | 'value'>) {
    if (action === 'emergency' || action === 'mute') {
      await run(action)
      return
    }
    const key = cancel.current
    const epoch = actionEpoch.current
    try {
      await flush()
      if (key !== cancel.current) return
      await api('mixer', { action, value, revision: version.current, epoch })
      await refresh()
    } catch (e) {
      notify((e as Error).message)
    }
  }
  function act(action: string, params?: Record<string, unknown>) {
    void run(action, params).catch(() => {})
  }
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden || !current.current) void refresh()
    }, 1200)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    const unsubscribe = desktop.onRequest(async (key) => {
      if (typeof key !== 'string') return ask(key)
      if (key === 'dismiss') return answer(false)
      if ((key === 'sleep' || key === 'flush') && activeUploads) throw Error('请等待素材上传完成')
      if (key === 'sleep') {
        if (
          undo.current.length ||
          document.querySelector(
            '.shade,.conflict,.editor,.settings,.ss-split,.ss-panel textarea:not(details textarea, .ss-bp textarea:placeholder-shown),.cspl-media-message,input[type=file]:focus',
          )
        )
          throw Error('保留当前编辑现场')
        await flush()
        return
      }
      if (key === 'flush') await flush()
      else await run(key)
    })
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      unsubscribe()
    }
  }, [])
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => notify(''), 5200)
      return () => clearTimeout(id)
    }
  }, [message])
  return {
    state,
    monitor,
    mix,
    conflict,
    message,
    notify,
    online,
    error,
    resolve,
    change,
    refresh,
    act,
    run,
    saving,
    append,
    flush,
    reverse,
    undoCount,
    question,
    ask,
    confirmEdit,
    answer,
  }
}
export type Control = ReturnType<typeof useDirector>

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeEvent, importContext, prepareOnlyMatch, type SeasonBook } from '../season/model'
import { actionContext, appendUploads, immediateStop, mixerContext, usesSyncedOutput, type Snapshot, type Studio } from './model'
import type { MediaStatus, MediaCommand, Channel, Track } from '../media/model'
import type { BroadcastStatus } from '../broadcast/model'
import { prepareImageForUpload } from '../shared/image-upload'
import { combineStudio } from '../shared/reconcile.mjs'
import type { Appearance, DesktopBridge, LocalSettings, Question } from '../shared/desktop'
import { useQuestion } from './Dialogs'

declare global {
  interface Window {
    director: DesktopBridge
    imageReady?: Promise<void>
  }
}
export type Machine = LocalSettings & {
  appearance: Appearance
  warning?: string
  version: string
  root: string
  nextRoot?: string
  conflicts: string[]
  passwordSet: boolean
  freeGB: number
}
export type Monitor = Pick<
  Snapshot,
  'epoch' | 'clock' | 'live' | 'previous' | 'previousLabel' | 'revision'
> & {
  outputUrl: string
  connected: number
  liveMediaMatches: boolean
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
  restoreError?: string
  storageError: string
}
function withEvent(studio: Studio, activeId: string) {
  return { ...studio, book: { ...studio.book, activeId } }
}
export const desktop = window.director
class Failure extends Error {
  constructor(
    message: string,
    readonly info: {
      warnings?: string[]
      confirmation?: { title: string; action: string }
      approved?: string[]
      liveRevision?: number
      conflict?: boolean
      missingBase?: boolean
      recheck?: boolean
      revision?: number
    },
  ) {
    super(message)
  }
}
export async function api<T>(path: string, data?: unknown, method = data ? 'POST' : 'GET', cancel?: AbortSignal): Promise<T> {
  const form = data instanceof FormData
  const timeout = path === 'action' ? undefined : AbortSignal.timeout(form ? 180000 : 15000)
  const response = await fetch('/api/' + path, {
    method,
    headers: form || !data ? {} : { 'Content-Type': 'application/json' },
    body: form ? data : JSON.stringify(data),
    signal: timeout && cancel ? AbortSignal.any([timeout, cancel]) : timeout ?? cancel,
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

export type UndoEntry = { before: Studio; after: Studio }

export function useDirector(
  pendingBp: () => string,
  initialUndo: UndoEntry[],
  saveSession: (history: UndoEntry[]) => string | false | undefined,
  preview = 'matchup',
) {
  const previewKey = useRef(preview)
  useLayoutEffect(() => {
    if (previewKey.current === preview) return
    previewKey.current = preview
    void refresh()
  }, [preview])
  const serialize = useRef(saveSession)
  useLayoutEffect(() => { serialize.current = saveSession })
  const [state, set] = useState<Snapshot>()
  const [monitor, update] = useState<Monitor>()
  const [notice, setNotice] = useState({ message: '', id: 0 })
  function notify(message: string) {
    setNotice((previous) => ({ message, id: previous.id + 1 }))
  }
  const [resolving, setResolving] = useState(false)
  const resolvingNow = useRef(false)
  const [loading, setLoading] = useState(true)
  const [error, fail] = useState('')
  const [online, connect] = useState(false)
  const [saving, mark] = useState(false)
  const [importError, setImportError] = useState('')
  const [importing, setImporting] = useState(false)
  const committing = useRef(false)
  const returnToInput = useRef(false)
  useLayoutEffect(() => {
    if (importing || !returnToInput.current) return
    returnToInput.current = false
    const active = document.activeElement
    if (active !== document.body && !active?.matches(':disabled, [inert] *')) return
    document
      .querySelector<HTMLElement>('dialog[open] textarea, .ss-panel textarea[aria-label="本场 BP 文本"], .ss-split textarea')
      ?.focus({ preventScroll: true })
  })
  const [undoCount, setCount] = useState(initialUndo.length)
  const current = useRef<Snapshot | undefined>(undefined)
  const savedBase = useRef<Snapshot | undefined>(undefined)
  const activeActions = useRef(0)
  const version = useRef(0)
  const undo = useRef(initialUndo)
  const [conflict, setConflict] = useState<number>()
  const resolveAt = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  const block = useRef(false)
  const scheduled = useRef<number>(0)
  const pending = useRef<Promise<void> | null>(null)
  const actionEpoch = useRef(0)
  const displayed = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    displayed.current = (monitor ?? state)?.live.revision
  }, [monitor, state])
  const cancel = useRef(0)
  const exiting = useRef(false)
  const requestSeq = useRef(0)
  const held = useRef<{ editor: string; remote: string; removed: boolean } | undefined>(undefined)
  const { question, ask, answer } = useQuestion()
  async function leaveEditor() {
    if (committing.current) return false
    if (document.querySelector('[data-saving-password=true]')) {
      notify('正在保存 OBS 密码，请稍后再离开')
      return false
    }
    const fields = document.querySelectorAll<HTMLElement>(
      '[data-unsaved=true]:not([inert] *),.editor input[type=file]:disabled',
    )
    const field = fields[0]
    if (!field) return true
    if (fields.length > 1) {
      const names: Record<string, string> = {
        action: '动作编排', settings: '快捷键、启动与本机控制设置', event: '赛事设置',
        schedule: '尚未合并的赛程', bp: '尚未导入的 BP', password: '未保存的 OBS 密码',
      }
      const inputs = Array.from(fields, (el) => names[el.dataset.entry ?? ''] ?? '素材修改')
      return confirmEdit({
        title: '放弃这些未完成的修改？',
        message: [...new Set(inputs), '离开会同时丢弃以上修改。取消可继续编辑。'],
        action: '放弃修改',
        danger: true,
      })
    }
    const kind = field.dataset.entry
    if (kind === 'password')
      return confirmEdit({
        title: '放弃未保存的 OBS 密码？',
        message: '离开会清空本次输入，已保存的密码保持不变。取消可继续编辑。',
        action: '放弃输入',
        danger: true,
      })
    if (kind === 'schedule' || kind === 'bp') {
      const what = kind === 'schedule' ? '赛程还没有合并' : 'BP 还没有导入'
      return confirmEdit({
        title: what + '，放弃输入？',
        message: '放弃会清空本次输入和核对选择。取消可继续编辑，草稿和播出都不会改变。',
        action: '放弃输入',
        danger: true,
      })
    }
    if (kind === 'action')
      return confirmEdit({
        title: '放弃未应用的动作？',
        message: '当前动作还没有应用。取消后可继续编排，已配置的动作保持不变。',
        action: '放弃修改',
        danger: true,
      })
    if (kind === 'event')
      return confirmEdit({
        title: '放弃赛事设置？',
        message: '还没有应用这些设置。取消可继续编辑。',
        action: '放弃修改',
        danger: true,
      })
    return confirmEdit({
      title: '放弃还没保存的修改？',
      message: '继续会丢失当前表单中的修改。要保留它们，请取消后先保存。',
      action: '放弃修改',
      danger: true,
    })
  }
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
  // Keep the editor on its event without changing the service's selection or its revision baseline.
  function forEditor(next: Snapshot) {
    const previous = current.current
    const editor = previous?.studio.book.activeId
    const remote = next.studio.book.activeId
    if (!previous || !editor || editor === remote || !document.querySelector('[data-unsaved=true]')) {
      held.current = undefined
      return next
    }
    const removed = !next.studio.book.events.some((event) => event.id === editor)
    if (held.current?.remote !== remote || held.current.removed !== removed)
      notify(removed
        ? '原赛事已移除。输入仍在本窗口，请先复制内容再返回。'
        : '另一个窗口切换了赛事。已保留当前输入，请先完成或放弃编辑。')
    held.current = { editor, remote, removed }
    if (removed) return previous
    return { ...next, studio: withEvent(next.studio, editor), draft: previous.draft, versions: [] }
  }
  function forService(studio: Studio) {
    const selection = held.current
    if (selection?.removed) throw Error('原赛事已移除，无法保存。请先复制输入再载入最新草稿。')
    return selection && studio.book.activeId === selection.editor ? withEvent(studio, selection.remote) : studio
  }
  async function readAfterConfirmation() {
    const before = current.current
    // Form edits, including bulk paste and undo, may never reach the saved studio model.
    const read = new AbortController()
    const changed = '已取消载入最新草稿，可以继续在本窗口编辑。'
    const cancelRead = (event: Event) => {
      if (event instanceof KeyboardEvent && (!(event.ctrlKey || event.metaKey) || !/^[zy]$/i.test(event.key))) return
      if (event.target instanceof Element && event.target.closest('.canvas, .dialog')) read.abort(Error(changed))
    }
    for (const type of ['beforeinput', 'input', 'change', 'click', 'keydown'])
      document.addEventListener(type, cancelRead, { capture: true, signal: read.signal })
    try {
      const next = await api<Snapshot>('studio', undefined, 'GET', read.signal)
      if (read.signal.aborted || current.current !== before) throw Error(changed)
      return next
    } catch (error) {
      read.signal.throwIfAborted()
      throw error
    } finally {
      read.abort()
    }
  }
  async function reload(force = false, seq = requestSeq.current) {
    const next = force ? await readAfterConfirmation() : await api<Snapshot>('studio')
    if (!force && seq !== requestSeq.current) return
    if (!force && (committing.current || dirty.current || version.current > next.revision)) return
    if (force) held.current = undefined
    actionEpoch.current = Math.max(next.epoch, actionEpoch.current)
    const firstOpen = !current.current && !force && !next.live.visible && !location.search && !desktop.resume
    savedBase.current = next
    apply(force ? next : forEditor(next))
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
    if (firstOpen) {
      const book = prepareOnlyMatch(next.studio.book)
      if (book !== next.studio.book) change({ ...next.studio, book })
    }
  }
  const polling = useRef(false)
  async function refresh(automatic = false) {
    if (automatic && polling.current) return
    polling.current = true
    const seq = ++requestSeq.current
    try {
      const studio = current.current?.studio
      const target = studio && !activeEvent(studio.book).matches.length ? 'opening' : previewKey.current
      const info = await api<Monitor>('monitor?scene=' + encodeURIComponent(target))
      if (seq !== requestSeq.current) return
      actionEpoch.current = Math.max(actionEpoch.current, info.epoch)
      update(info)
      const released = held.current && !document.querySelector('[data-unsaved=true]')
      if (!current.current || (!dirty.current && (version.current < info.revision || released))) await reload(false, seq)
      if (seq === requestSeq.current) connect(true)
    } catch {
      if (seq === requestSeq.current) connect(false)
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false)
        polling.current = false
      }
    }
  }
  function mergeDraft(base: Studio, edited: Studio, latest: Snapshot, preferEdit = false) {
    try {
      return combineStudio(base, edited, latest.studio, preferEdit)
    } catch (problem) {
      if (!(problem instanceof Error && 'code' in problem && problem.code === 'CONFLICT')) throw problem
      throw new Failure(problem.message, { conflict: true, revision: latest.revision })
    }
  }
  async function writeDraft(saved: Snapshot) {
    const studio = forService(saved.studio)
    const revision = saved.revision
    const resolve = resolveAt.current
    try {
      return await api<Snapshot>('studio', { revision, studio, resolveAt: resolve }, 'PUT')
    } catch (error) {
      const base = savedBase.current
      if (!(error instanceof Failure && error.info.missingBase && base?.revision === revision)) throw error
      // A restarted service only knows the last persisted revision. Never rebase from an edited snapshot.
      const latest = await api<Snapshot>('studio')
      const merged = mergeDraft(base.studio, studio, latest, resolve === latest.revision)
      if (merged === latest.studio) return latest
      return api<Snapshot>('studio', { revision: latest.revision, studio: merged }, 'PUT')
    }
  }
  function flush(): Promise<void> {
    window.clearTimeout(scheduled.current)
    if (pending.current) return pending.current
    if (block.current) return Promise.reject(Error('草稿未保存，请先处理保存提示'))
    if (!dirty.current) return Promise.resolve()
    pending.current = (async () => {
      try {
        while (dirty.current && current.current) {
          const saved = current.current
          const next = await writeDraft(saved)
          resolveAt.current = undefined
          setConflict(undefined)
          const accepted = forEditor(next)
          if (held.current?.removed) throw Error('原赛事已移除，无法保存。请先复制输入再载入最新草稿。')
          // A conflicting edit during PUT must retain its original base for the next retry.
          const updated = current.current === saved ? accepted :
            { ...accepted, studio: mergeDraft(saved.studio, current.current.studio, accepted) }
          if (current.current === saved) {
            dirty.current = false
            mark(false)
          }
          savedBase.current = next
          apply(updated)
          fail('')
        }
      } catch (e) {
        resolveAt.current = undefined
        setConflict(e instanceof Failure && e.info.conflict ? e.info.revision : undefined)
        block.current = true
        fail(
          e instanceof Failure && e.info.conflict
            ? '另一个窗口也改了同一处。请核对后选择要保留的内容。'
            : e instanceof TypeError
              ? '无法连接本机服务，修改已留在本窗口。'
              : (e as Error).message,
        )
        throw e
      }
    })().finally(() => {
      pending.current = null
    })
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
  async function submitImport(book: SeasonBook) {
    if (!state || committing.current) return false
    committing.current = true
    setImporting(true)
    setImportError('')
    const origin = state.studio
    const event = activeEvent(origin.book)
    try {
      await flush()
      const saved = current.current!
      const latest = activeEvent(saved.studio.book)
      if (importContext(event, origin.library) !== importContext(latest, saved.studio.library))
        throw Error('比赛资料已变更，输入已保留。请重新核对。')
      const studio = combineStudio(origin, { ...origin, book }, saved.studio)
      const next = await api<Snapshot>(
        'studio',
        { revision: saved.revision, studio: forService(studio), importEvent: event.id },
        'PUT',
      )
      const updated = current.current === saved ? next :
        { ...next, studio: mergeDraft(saved.studio, current.current!.studio, next) }
      undo.current = [...undo.current.slice(-49), { before: saved.studio, after: studio }]
      setCount(undo.current.length)
      savedBase.current = next
      held.current = undefined
      apply(updated)
      return activeEvent(next.studio.book)
    } catch (e) {
      if (document.querySelector('dialog[open]')) setImportError((e as Error).message)
      else notify((e as Error).message)
      returnToInput.current = true
      return false
    } finally {
      committing.current = false
      setImporting(false)
      void refresh()
    }
  }
  function append(kind: Channel, items: Track[]) {
    const latest = current.current?.studio
    if (!state || !latest) return
    const next = appendUploads(state.studio, latest, kind, items)
    change(next)
    // A completed batch can outlive its panel and even the visible window.
    void flush().catch(() => {})
    if (next.book === latest.book) notify('原播放列表已变动，上传的文件已保存在「素材」')
  }
  const reverse = () => {
    const prev = undo.current.at(-1)
    if (!prev || !current.current) return
    try {
      const reverted = combineStudio(prev.after, prev.before, current.current.studio)
      change(reverted, false)
      notify('已撤销上次编辑，播出不变')
      undo.current.pop()
      setCount(undo.current.length)
    } catch (error) {
      notify(error instanceof Error && 'code' in error && error.code === 'EXPIRED'
        ? '对阵、图池或 BP 已变更，无法撤销。请重新核对 BP。'
        : '其他窗口已修改同一内容，已保留最新草稿')
    }
  }
  async function resolve(keep: boolean) {
    if (resolvingNow.current) return
    resolvingNow.current = true
    setResolving(true)
    try {
      return await resolveDraft(keep)
    } finally {
      resolvingNow.current = false
      setResolving(false)
    }
  }
  async function resolveDraft(keep: boolean) {
    if (!keep) {
      if (!(await leaveEditor())) return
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
      notify('已载入最新草稿，播出不变')
      return true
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
    await flush()
    notify('草稿已保存')
  }
  async function prepare(context: (studio: Studio) => unknown) {
    if (committing.current) throw Error('正在写入导入内容，请稍后再试')
    const prepared = current.current?.studio
    await flush()
    if (held.current) throw Error('另一窗口已切换赛事，请先完成或放弃当前输入。')
    const latest = current.current?.studio
    if (
      prepared !== latest &&
      (!prepared || !latest || JSON.stringify(context(prepared)) !== JSON.stringify(context(latest)))
    )
      throw Error('准备内容已改变，已取消操作。请核对当前场次后重试。')
  }
  async function run(action: string, payload: Record<string, unknown> = {}, shortcut = false): Promise<unknown> {
    if (exiting.current && action !== 'emergency') return
    activeActions.current++
    const fast = immediateStop(current.current?.studio, action)
    if (action === 'emergency' || (action === 'hide' && fast)) {
      cancel.current++
      answer(false)
    }
    const key = cancel.current
    const epoch = actionEpoch.current
    const liveRevision = displayed.current
    try {
      if (!fast) await prepare((studio) => payload.hidden ? studio : actionContext(studio, action))
      const studio = current.current?.studio
      const target = action === 'custom' ? String(payload.id) : action
      const display = studio && !payload.hidden && usesSyncedOutput(studio, target)
      const request = {
        action,
        payload: {
          ...payload,
          direct: fast,
          liveRevision: payload.liveRevision ?? (display ? liveRevision ?? -1 : undefined),
          epoch: payload.epoch ?? epoch,
          revision: held.current ? -1 : version.current,
        },
      }
      if (key !== cancel.current) return
      let result
      try {
        result = await api('action', request)
      } catch (e) {
        if (!(e instanceof Failure) || !e.info.warnings || key !== cancel.current) throw e
        if (shortcut && !document.hasFocus()) await desktop.command('main')
        if (key !== cancel.current) return
        const accepted = await ask({
          title: e.info.confirmation?.title ?? '上屏前确认',
          message: e.info.warnings,
          action: e.info.confirmation?.action ?? '确认继续',
        })
        if (!accepted || key !== cancel.current) return
        if (dirty.current || request.payload.revision !== version.current) {
          notify('准备内容已改变，请核对预览后重新播出')
          return
        }
        result = await api('action', {
          action,
          payload: { ...request.payload, approved: e.info.approved, liveRevision: e.info.liveRevision },
        })
      }
      if (action === 'emergency') notify('已下达紧急停止，请核对 OBS 画面和声音')
      return result
    } catch (e) {
      notify((e as Error).message)
      throw e
    } finally {
      activeActions.current--
      void refresh()
    }
  }
  async function setClock(action: string, seconds?: number) {
    if (exiting.current) return
    activeActions.current++
    try {
      await api('clock', { action, seconds })
      await refresh()
    } catch (error) {
      notify(String(error))
    } finally {
      activeActions.current--
    }
  }
  async function mix({ action, value }: Pick<MediaCommand, 'action' | 'value'>) {
    if (action === 'emergency' || action === 'mute') {
      await run(action)
      return
    }
    if (exiting.current) return
    activeActions.current++
    const key = cancel.current
    const epoch = actionEpoch.current
    try {
      await prepare(mixerContext)
      if (key !== cancel.current) return
      await api('mixer', { action, value, revision: version.current, epoch })
      await refresh()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      activeActions.current--
    }
  }
  async function copyOutput() {
    if (!monitor?.outputUrl) return notify('等待本机服务提供输出地址')
    try {
      await navigator.clipboard.writeText(monitor.outputUrl)
      notify('已复制 OBS 来源地址')
    } catch {
      notify('无法访问剪贴板，请选中地址手动复制')
    }
  }
  function act(action: string, params?: Record<string, unknown>) {
    void run(action, params).catch(() => {})
  }
  const loaded = !!state
  useLayoutEffect(() => {
    if (loaded) void desktop.command('controls-loaded')
  }, [loaded])
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden || !current.current) void refresh(true)
    }, 1200)
    const onVisible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    let reviewedBp: string | undefined
    const unsubscribe = desktop.onRequest(async (key) => {
      if (typeof key !== 'string') return ask(key)
      if (key === 'dismiss') {
        cancel.current++
        return answer(false)
      }
      if (key === 'shortcut-unavailable') {
        notify('主台尚未就绪，快捷键未执行。请核对画面和场次后再按一次。')
        return
      }
      if (key === 'shortcut-remapped') {
        notify('这个快捷键已重新编排，本次未执行。请等主台就绪后核对动作再试。')
        return
      }
      if (key === 'shortcut-busy') {
        notify('正在执行其他动作，快捷键未执行。请稍后重试，或按紧急停止。')
        return
      }
      if (key === 'shortcut-uncertain') {
        notify('无法确认快捷键的执行结果。请先核对画面、声音和动作设置。')
        return
      }
      if (key === 'prepare-exit') {
        reviewedBp = pendingBp()
        return !!reviewedBp
      }
      if (key === 'resume-editing') {
        exiting.current = false
        document.body.inert = false
        return
      }
      const closing = key === 'flush' || key === 'flush-exit' || key === 'flush-idle'
      if ((key === 'sleep' || closing) && committing.current) return false
      if ((key === 'sleep' || closing) && activeUploads) throw Error('请等待素材上传完成')
      if (key === 'sleep') {
        const keepOpen = () =>
          !current.current || activeActions.current || resolvingNow.current || committing.current || activeUploads || pendingBp() ||
          document.querySelector('[data-unsaved=true]:not([inert] *),[data-keep-awake=true]') ||
          document.querySelector(
            '.shade[open],.conflict,.editor,.settings,.ss-split,.ss-panel textarea:not(details textarea, .ss-bp textarea:placeholder-shown),.cspl-media-message,input[type=file]:focus',
          )
        if (keepOpen()) return false
        await flush()
        if (keepOpen() || dirty.current || block.current) return false
        return serialize.current(undo.current)
      }
      if (!closing) {
        if (!current.current) return false
        // Acknowledge delivery immediately. A pending decision must not trigger the IPC timeout and steal focus.
        void run(key, {}, true).catch(() => desktop.command('main'))
        return
      }
      const editing = () => (key === 'flush-idle' && activeActions.current > 0) ||
        resolvingNow.current || committing.current || activeUploads ||
        document.querySelector('[data-unsaved=true]:not([inert] *),[data-saving-password=true],.editor input[type=file]:disabled')
      if (editing()) return false
      exiting.current = true
      cancel.current++
      await flush()
      if (!exiting.current || dirty.current || block.current || editing()) return false
      const pending = pendingBp()
      if (pending && (key !== 'flush-exit' || pending !== reviewedBp)) return false
      document.body.inert = true
      return true
    })
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      unsubscribe()
    }
  }, [])
  useEffect(() => {
    if (notice.message) {
      const id = setTimeout(() => notify(''), 5200)
      return () => clearTimeout(id)
    }
  }, [notice])
  return {
    state,
    monitor,
    mix,
    setClock,
    conflict,
    message: notice.message,
    noticeId: notice.id,
    resolving,
    copyOutput,
    loading,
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
    undoChangesEvent: undo.current.at(-1)?.before.book.activeId !== state?.studio.book.activeId,
    importing,
    submitImport,
    importError,
    clearImportError: () => setImportError(''),
    question,
    ask,
    confirmEdit,
    leaveEditor,
    answer,
  }
}
export type Control = ReturnType<typeof useDirector>

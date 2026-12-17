import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import {
  Settings2,
  PanelsTopLeft,
  Undo2,
  AlertTriangle,
  Tv,
  CalendarDays,
  Images,
  type LucideIcon,
} from 'lucide-react'
import type { Appearance } from '../shared/desktop'
import { GraphicRenderer } from '../main'
import { SeasonPanel } from '../season'
import type { TabSession } from '../season/match-tabs'
import { BpImport, ScheduleImport } from '../season/imports'
import { fixture } from '../season/match-editor'
import { activeEvent, prepareOnlyMatch, updateEvent, setMatch, type SeasonMatch } from '../season/model'
import type { MediaPanelProps } from '../media/model'
import { api, desktop, useDirector, upload, type Machine, type UndoEntry } from './control'
import { addProfiles, matchProfile, scene, type Snapshot, type Profile } from './model'
import { Mini, LiveDesk, Stop, OutputLine } from './LiveDesk'
import { Settings } from './Settings'
import { Decision, DialogLayer, StudioDialog } from './Dialogs'
import { History, Library, BrandPanel } from './Panels'
import './output.css'
import './studio.css'
import './appearance.css'

type Page = '直播台' | '赛程' | '素材' | '设置'
const pageTabs: [Exclude<Page, '设置'>, LucideIcon][] = [
  ['直播台', Tv],
  ['赛程', CalendarDays],
  ['素材', Images],
]
// Older sleeping windows saved the previous page names; keep them resumable.
const legacyPages: Record<string, Page> = { 赛事管理: '赛程', 素材库: '素材', 赛事包装: '设置' }
const query = new URLSearchParams(location.search)
const mini = query.has('mini')
const initialPage: Page = query.has('editor') ? '赛程' : '直播台'
const sessionLimit = 2_000_000
const root = createRoot(document.getElementById('root')!)
async function capture(mode: string) {
  document.body.className = 'capture'
  const s = await api<Snapshot>('studio')
  const draft = mode.startsWith('draft-')
  const data = draft ? scene(s.studio, s.draft, mode.slice(6)) : s.live
  const bpPlayback =
    data.template === 'bp'
      ? {
          ...s.live.bpPlayback,
          phase: 'complete' as const,
          animateIndex: undefined,
          revealedCount: 7,
          playing: false,
        }
      : undefined
  flushSync(() =>
    root.render(
      <GraphicRenderer data={{ ...data, bpPlayback, holdingCountdown: s.clock }} visible capture />,
    ),
  )
  await document.fonts.ready
  await Promise.all([...document.images].map((img) => img.decode()))
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}
type WindowSession = { page: string; preview: string; tabs: [string, TabSession][]; undo: UndoEntry[] }

function resolvePage(saved?: string): Page {
  if (saved === '直播台' || saved === '赛程' || saved === '素材' || saved === '设置') return saved
  return (saved && legacyPages[saved]) || initialPage
}

// Only local navigation and undo belong to a sleeping window. Live state always comes from the service.
function saveWindow(page: Page, preview: string, tabs: Map<string, TabSession>, undo: UndoEntry[]) {
  if (mini) return
  if (page !== '赛程' && page !== '直播台') return false
  if (!undo.length && !tabs.size && page === initialPage && preview === 'matchup') return
  const navigation = JSON.stringify({ page, preview, tabs: [...tabs] })
  const entries: string[] = []
  const prefix = navigation.slice(0, -1) + ',"undo":['
  const suffix = ']}'
  let length = prefix.length + suffix.length
  if (length > sessionLimit) return false
  for (const item of undo) {
    const text = JSON.stringify(item)
    length += text.length + (entries.length ? 1 : 0)
    if (length > sessionLimit) return false
    entries.push(text)
  }
  return prefix + entries.join(',') + suffix
}

function App({ session }: { session?: WindowSession }) {
  const [page, go] = useState<Page>(() => resolvePage(session?.page))
  const tabSessions = useRef(new Map<string, TabSession>(session?.tabs))
  const importSession = useRef(0)
  const [editorKey, resetEditor] = useState(0)
  const [transfers, setTransfers] = useState<Record<string, string>>({})
  const [importMode, setImport] = useState<'bp' | 'schedule'>()
  const [bpTarget, setBpTarget] = useState<SeasonMatch>()
  const [preview, setPreview] = useState(session?.preview ?? 'matchup')
  const [info, set] = useState<Machine>()
  const [infoError, setInfoError] = useState(false)
  const [selection, setSelection] = useState<Appearance>()
  const c = useDirector(() => {
    const entries = [...tabSessions.current.values()].flatMap(({ eventId, paste }) =>
      Object.entries(paste ?? {})
        .filter(([, text]) => text.trim())
        .map(([id, text]) => [eventId, id, text]),
    )
    return entries.length ? JSON.stringify(entries) : ''
  }, session?.undo ?? [], (history) => saveWindow(page, preview, tabSessions.current, history), preview)
  const reload = (saved?: Machine) => {
    if (saved) {
      set(saved)
      setInfoError(false)
      return
    }
    void desktop
      .command('info')
      .then((v) => {
        set(v as Machine)
        setInfoError(false)
      })
      .catch(() => {
        setInfoError(true)
        c.notify('无法读取本机设置，请重新连接')
      })
  }
  useEffect(() => desktop.onAppearance(setSelection), [])
  useEffect(() => desktop.onSettings(reload), [])
  useEffect(reload, [])
  useEffect(() => {
    if (query.has('editor')) document.title = 'CSPL 独立编辑窗口 · ' + page
  }, [page])
  const s = c.state
  const reconnect = async () => {
    try {
      await desktop.command('reconnect')
      reload()
      await c.refresh()
    } catch {
      c.notify('本机服务暂时无法启动，请检查资料目录和端口后再试。')
    }
  }
  const stop = () => c.act('emergency')
  const decision = c.question && <Decision question={c.question} answer={c.answer} stop={stop} />
  if (!s || !info)
    return (
      <main className="waiting">
        <h2>SENN Studio</h2>
        <span role="status">
          {c.message ||
            (infoError
              ? '无法读取本机设置，请重新连接'
              : c.loading || s
                ? '正在读取本机资料…'
                : '暂时读不到本机资料，正在重连…')}
        </span>
        {((!c.loading && !s) || infoError) && (
          <button onClick={reconnect}>
            重新连接
          </button>
        )}
        <button className="panic" onClick={stop}>
          紧急停止
        </button>
        {decision && <div className="director">{decision}</div>}
      </main>
    )
  const studio = s.studio
  const appearance = selection ?? info.appearance
  const setAppearance = (next: Appearance) => {
    if (next === appearance) return
    void desktop
      .command('appearance', next)
      .then(() => setSelection(next))
      .catch((e) => c.notify(String(e)))
  }
  const event = activeEvent(studio.book)
  const p = matchProfile(studio)
  const current = event.matches.find((item) => item.id === event.currentId)
  const patch = (update: Partial<Profile>) => {
    const library = update.media
      ? [...Object.values(update.media.playlists).flat(), ...update.media.videos]
      : []
    const catalog = library.length
      ? Array.from(new Map([...studio.catalog, ...library].map((t) => [t.url, t])).values())
      : studio.catalog
    const next = { ...p, ...update }
    const original = event.profile as Profile
    let revised = event
    if (current?.customMedia || current?.customSponsors) {
      revised = setMatch(event, {
        ...current,
        customMedia: current.customMedia ? next.media : undefined,
        customSponsors: current.customSponsors ? next.holding.sponsors : undefined,
      })
      if (current.customMedia) next.media = original.media
      if (current.customSponsors) next.holding = { ...next.holding, sponsors: original.holding.sponsors }
    }
    c.change({ ...studio, catalog, book: updateEvent(studio.book, { ...revised, profile: next }) })
  }
  const mixer: MediaPanelProps = {
    config: p.media,
    catalog: studio.catalog,
    status: c.monitor?.media ?? null,
    upload,
    uploads: {
      scope: JSON.stringify([event.id, current?.customMedia ? current.id : null]),
      status: transfers,
      report: (id, message) => setTransfers((before) => {
        const next = { ...before }
        if (message) next[id] = message
        else delete next[id]
        return next
      }),
    },
    append: c.append,
    notify: c.notify,
    onChange: (media, field) => {
      patch({ media })
      if (page === '直播台' && field) void c.mix({ action: 'configure', value: field })
    },
    send: (cmd) => {
      void c.mix(cmd).catch(() => {})
    },
  }
  const props = { s, c, patch }
  const ImportPanel = importMode === 'schedule' ? ScheduleImport : BpImport
  const closeImport = async () => {
    if (await c.leaveEditor()) setImport(undefined)
  }
  const focusAfterEdit = () => {
    const active = document.activeElement
    if (document.querySelector('dialog[open]')) return
    if (active && active !== document.body && !active.matches(':disabled,[inert] *')) return
    const target =
      document
      .querySelector<HTMLElement>(
        '.desk-setup .primary,.desk-switch [aria-pressed=true],.ss-tab[aria-selected=true]',
      )
      ?? document.querySelector<HTMLElement>('.onboarding-bar .primary')
    target?.focus({ preventScroll: true })
  }
  const m = c.monitor
  const warning =
    m?.storageError || m?.restoreError || info.warning || m?.media?.warning || m?.receipt?.error ||
    (m?.obs?.obsError && '上次联动提示 · ' + m.obs.obsError)
  const goTo = async (v: Page) => {
    if (page === v || !(await c.leaveEditor())) return
    go(v)
    setImport(undefined)
  }
  return (
    <main className={'director' + (mini ? ' mini' : '')} data-appearance={appearance}>
      {mini ? (
        <Mini {...props} />
      ) : (
        <>
          <header className="top">
            <strong className="studio-brand">
              <i aria-hidden="true" /> SENN <span>Studio</span>
            </strong>
            <nav>
              {pageTabs.map(([v, Icon]) => (
                <button key={v} aria-current={v === page ? 'page' : undefined} onClick={() => goTo(v)}>
                  <Icon aria-hidden="true" />
                  {v}
                </button>
              ))}
            </nav>
            <div className="inline utilities">
              <button title="开播检查" aria-label="开播检查" onClick={() => goTo('设置')}>
                <span className={'status-dot' + (m?.connected ? ' ok' : '')} />
                {!c.online ? '断线' : m?.connected ? '输出已接入' : '接入 OBS'}
              </button>
              <button
                title="撤销编辑"
                aria-label="撤销编辑"
                disabled={!c.undoCount || c.importing}
                onClick={async () => {
                  if (c.undoChangesEvent && !(await c.leaveEditor())) return
                  flushSync(c.reverse)
                  focusAfterEdit()
                }}
              >
                <Undo2 />
              </button>
              <button onClick={() => desktop.command('mini')}>
                <PanelsTopLeft />
                迷你台
              </button>
              <button
                aria-label="设置"
                aria-current={page === '设置' ? 'page' : undefined}
                onClick={() => goTo('设置')}
              >
                <Settings2 />
              </button>
            </div>
          </header>
          <section className="canvas" key={page + editorKey} inert={c.importing}>
            {page === '直播台' && (
              <LiveDesk
                {...props}
                mixer={mixer}
                selected={preview}
                select={setPreview}
                warning={
                  c.online &&
                  warning && (
                    <button className="issue" title={warning} onClick={() => goTo('设置')}>
                      <AlertTriangle />
                      <span>{warning}</span>
                    </button>
                  )
                }
                manage={(mode) => {
                  if (mode === 'manage') goTo('赛程')
                  else {
                    c.clearImportError()
                    importSession.current++
                    setBpTarget(mode === 'bp' ? current : undefined)
                    setImport(mode)
                  }
                }}
              />
            )}
            {page === '赛程' && (
              <SeasonPanel
                initialTabs={tabSessions.current.get(event.id)}
                removedTabs={[...tabSessions.current.values()].filter(
                  (session) => !studio.book.events.some((item) => item.id === session.eventId),
                )}
                leaveEditor={c.leaveEditor}
                rememberTabs={(session) => {
                  tabSessions.current.set(session.eventId, session)
                }}
                popOut={query.has('editor') ? undefined : () => desktop.command('editor')}
                history={<History {...props} />}
                library={studio.library}
                book={studio.book}
                notify={c.notify}
                onChange={async (book, reviewedImport) => {
                  if (reviewedImport) return !!(await c.submitImport(book))
                  const target = activeEvent(book)
                  if (
                    m?.live.visible &&
                    target.id !== event.id &&
                    !(await c.confirmEdit({
                      title: '切换赛事准备区？',
                      message: '将准备「' + target.name + ' ' + target.season + '」。当前播出画面保持不变。',
                      action: '切换赛事',
                    }))
                  )
                    return false
                  const prepared = target.id === event.id ? book : prepareOnlyMatch(book)
                  c.change({ ...studio, book: addProfiles(prepared, s.draft) })
                  return true
                }}
              />
            )}
            {page === '素材' && <Library {...props} mixer={mixer} />}
            {page === '设置' && (
              <Settings
                {...props}
                info={info}
                reload={reload}
                appearance={appearance}
                onAppearance={setAppearance}
                brandPanel={<BrandPanel key={event.id} {...props} />}
              />
            )}
          </section>
          <footer className="transport">
            <OutputLine {...props} />
            {c.message && (
              <span
                key={c.noticeId}
                className="inline-message"
                role="status"
                title={c.message}
                onClick={() => c.notify('')}
              >
                {c.message}
              </span>
            )}
            <span className="save-label" role="status" data-saving={c.saving}>
              {m?.obs.busy ? '正在执行动作　' : ''}
              {c.error ? (
                '未保存'
              ) : c.importing ? (
                '正在导入'
              ) : c.saving ? (
                '正在保存'
              ) : (
                <>
                  <span className="saved">已保存</span>
                  <span className="unsaved">表单未保存</span>
                  <span className="bp-pending">BP 未导入</span>
                  <span className="schedule-pending">赛程未合并</span>
                </>
              )}
            </span>
            <Stop c={c} />
          </footer>
        </>
      )}
      {!c.online && (
        <aside className="offline" role="alert">
          <AlertTriangle />
          服务已断开，请在 OBS 中隐藏来源。正在重连…
          <button onClick={reconnect}>立即重试</button>
        </aside>
      )}
      <DialogLayer>
        {importMode && (
          <StudioDialog
            mode="import"
            title={importMode === 'schedule' ? '导入赛程' : '导入 BP'}
            cancel={closeImport}
            stop={stop}
          >
            {!c.online && (
              <div className="ss-bar ss-warning" role="alert">
                本机服务断开，输入仍在本窗口。
                <button onClick={reconnect}>立即重试</button>
              </div>
            )}
            {c.importError && <small role="alert">{c.importError}</small>}
            <div style={{ display: 'contents' }} inert={c.importing}>
              <ImportPanel
                key={importSession.current}
                event={event}
                library={studio.library}
                date={
                  current?.date ||
                  new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
                }
                match={bpTarget && (event.matches.find((item) => item.id === bpTarget.id) ?? bpTarget)}
                cancel={closeImport}
                apply={async (changed, focus, message) => {
                  const book = prepareOnlyMatch(updateEvent(studio.book, changed))
                  const saved = await c.submitImport(book)
                  if (!saved) return
                  const target = saved.currentId
                  const moved = saved.id !== event.id || target !== activeEvent(book).currentId ||
                    (importMode === 'bp' && target !== focus)
                  const prepared = saved.matches.find((match) => match.id === target)
                  flushSync(() => {
                    setImport(undefined)
                    if (moved) setPreview(target ? 'matchup' : 'today')
                    else if (importMode === 'bp' && target === focus) setPreview('bp')
                    else if (!event.currentId) setPreview(target ? 'matchup' : 'today')
                  })
                  focusAfterEdit()
                  c.notify(moved ? message + ' · 当前准备「' + saved.name + (prepared ? ' · ' + fixture(prepared) : ' · 未选场') + '」，请核对场次。'
                    : target ? message : message + ' · 请选择要准备的比赛')
                }}
              />
            </div>
          </StudioDialog>
        )}
      </DialogLayer>
      <DialogLayer>{decision}</DialogLayer>
      {c.error && c.online && (
        <aside className="conflict" role="alert" aria-busy={c.resolving}>
          <span>{c.error}</span>
          <button
            disabled={c.resolving}
            onClick={() => void c.resolve(true).catch((e) => c.notify(String(e)))}
          >
            {c.resolving ? '正在处理…' : c.conflict ? '保留本窗口的冲突字段' : '重试保存'}
          </button>
          <button
            disabled={c.resolving}
            onClick={async () => {
              if (await c.resolve(false).catch((e) => c.notify(e instanceof Error ? e.message : String(e)))) {
                setImport(undefined)
                resetEditor((value) => value + 1)
              }
            }}
          >
            载入最新草稿
          </button>
        </aside>
      )}
      {mini && c.message && (
        <div key={c.noticeId} className="notification" role="status" onClick={() => c.notify('')}>
          {c.message}
        </div>
      )}
    </main>
  )
}
if (query.has('capture')) window.imageReady = capture(query.get('capture')!)
else if (desktop?.resume) {
  void desktop.command('resume').then((value) => {
    root.render(<App session={typeof value === 'string' ? JSON.parse(value) : undefined} />)
  })
} else root.render(<App />)

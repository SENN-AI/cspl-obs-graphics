import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Settings2, PanelsTopLeft, Undo2, AlertTriangle, Monitor } from 'lucide-react'
import { GraphicRenderer } from '../main'
import { SeasonPanel } from '../season'
import { BpImport, ScheduleImport } from '../season/imports'
import { activeEvent, chooseCurrent, updateEvent, setMatch } from '../season/model'
import type { MediaPanelProps } from '../media/model'
import { api, desktop, useDirector, upload, type Machine } from './control'
import { addProfiles, matchProfile, scene, type Snapshot, type Profile } from './model'
import { Mini, LiveDesk, Stop, OutputLine } from './LiveDesk'
import { Settings } from './Settings'
import { History, Library, BrandPanel } from './Panels'
import './output.css'
import './studio.css'

const query = new URLSearchParams(location.search)
const mini = query.has('mini')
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
function App() {
  const [page, go] = useState(query.has('editor') ? '赛事管理' : '直播台')
  const [brand, branding] = useState(false)
  const [bp, importing] = useState(false)
  const [schedule, pasting] = useState(false)
  const [info, set] = useState<Machine>()
  const c = useDirector()
  const reload = () => {
    void desktop
      .command('info')
      .then((v) => set(v as Machine))
      .catch((e) => c.notify(String(e)))
  }
  useEffect(reload, [])
  const s = c.state
  if (!s || !info)
    return (
      <main className="waiting">
        <h2>CSPL　/　导播台</h2>
        <span>{c.message || '正在读取本机资料…'}</span>
        <button onClick={() => location.reload()}>重新连接</button>
      </main>
    )
  const studio = s.studio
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
  const m = c.monitor
  const warning =
    m?.storageError || info.warning || m?.media?.warning || m?.receipt?.error || m?.obs?.obsError
  const goTo = (v: string) => {
    go(v)
    branding(false)
    importing(false)
  }
  return (
    <main className={'director' + (mini ? ' mini' : '')}>
      {mini ? (
        <Mini {...props} />
      ) : (
        <>
          <header className="top">
            <strong>
              <i>///</i> CSPL
            </strong>
            <nav>
              {['直播台', '赛事管理', '素材库'].map((v) => (
                <button key={v} aria-current={v === page ? 'page' : undefined} onClick={() => goTo(v)}>
                  {v}
                </button>
              ))}
            </nav>
            <div className="inline utilities">
              <button title="开播检查" onClick={() => goTo('设置')}>
                <span className={'status-dot' + (m?.connected ? ' ok' : '')} />
                {!c.online ? '断线' : m?.connected ? '输出已接入' : '连接 OBS'}
              </button>
              <button title="撤销编辑" aria-label="撤销编辑" disabled={!c.undoCount} onClick={c.reverse}>
                <Undo2 />
              </button>
              <button onClick={() => desktop.command('mini')}>
                <PanelsTopLeft />
                迷你台
              </button>
              <button aria-label="设置" onClick={() => goTo('设置')}>
                <Settings2 />
              </button>
            </div>
          </header>
          <section className="canvas" key={page}>
            {page === '直播台' && (
              <LiveDesk
                {...props}
                mixer={mixer}
                manage={(mode) => {
                  if (mode === 'bp') importing(true)
                  else if (mode === 'schedule') pasting(true)
                  else goTo('赛事管理')
                }}
              />
            )}
            {page === '赛事管理' && (
              <>
                <div className="inline subsections">
                  <button className={!brand ? 'selected' : ''} onClick={() => branding(false)}>
                    比赛与 BP
                  </button>
                  <button className={brand ? 'selected' : ''} onClick={() => branding(true)}>
                    赛事包装
                  </button>
                  {!query.has('editor') && (
                    <button onClick={() => desktop.command('editor')}>
                      <PanelsTopLeft />
                      独立编辑窗口
                    </button>
                  )}
                </div>
                {brand ? (
                  <BrandPanel key={event.id + current?.id} {...props} />
                ) : (
                  <>
                    <SeasonPanel
                      library={studio.library}
                      book={studio.book}
                      notify={c.notify}
                      onChange={(book) => {
                        if (
                          m?.live.visible &&
                          activeEvent(book).id !== event.id &&
                          !confirm('切换赛事准备区？当前播出画面将保持不变。')
                        )
                          return
                        c.change({ ...studio, book: addProfiles(book, s.draft) })
                      }}
                    />
                    <History {...props} />
                  </>
                )}
              </>
            )}
            {page === '素材库' && <Library key={current?.id ?? event.id} {...props} mixer={mixer} />}
            {page === '设置' && <Settings {...props} info={info} reload={reload} />}
          </section>
          <footer className="transport">
            <OutputLine {...props} />
            {c.message && (
              <span className="inline-message" role="status" title={c.message} onClick={() => c.notify('')}>
                {c.message}
              </span>
            )}
            <span className="save-label">
              {m?.obs.busy ? '正在执行动作　' : ''}
              {c.error ? '未保存' : c.saving ? '正在保存' : '已保存'}
            </span>
            <Stop c={c} />
          </footer>
        </>
      )}
      {!c.online && (
        <aside className="offline">
          <AlertTriangle />
          服务已断开，请在 OBS 中隐藏来源。正在重连…
        </aside>
      )}
      {c.online && warning && !mini && page === '直播台' && (
        <button className="issue" onClick={() => goTo('设置')}>
          <AlertTriangle />
          {warning}
        </button>
      )}
      {schedule && (
        <div className="shade">
          <div className="dialog ss-panel">
            <ScheduleImport
              event={event}
              library={studio.library}
              date={
                current?.date ??
                new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
              }
              cancel={() => pasting(false)}
              apply={(changed, focus, message) => {
                let book = updateEvent(studio.book, changed)
                if (!event.currentId && focus) book = chooseCurrent(book, focus)
                c.change({ ...studio, book })
                pasting(false)
                c.notify(message)
              }}
            />
          </div>
        </div>
      )}
      {bp && (
        <div className="shade">
          <div className="dialog ss-panel">
            <BpImport
              event={event}
              library={studio.library}
              date={current?.date ?? ''}
              match={current}
              cancel={() => importing(false)}
              apply={(changed, focus, message) => {
                let book = updateEvent(studio.book, changed)
                if (!event.currentId && focus) book = chooseCurrent(book, focus)
                c.change({ ...studio, book })
                importing(false)
                c.notify(message)
              }}
            />
          </div>
        </div>
      )}
      {c.choice && (
        <div className="shade">
          <div className="dialog" role="alertdialog">
            <h2>上屏前确认</h2>
            {c.choice.lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <div className="inline">
              <button onClick={() => c.answer(false)}>取消</button>
              <button className="primary" onClick={() => c.answer(true)}>
                确认继续
              </button>
            </div>
          </div>
        </div>
      )}
      {c.error && (
        <aside className="conflict">
          <span>{c.error}</span>
          <button onClick={() => void c.resolve(true).catch((e) => c.notify(String(e)))}>
            {c.conflict ? '保留本窗口的冲突字段' : '重试保存'}
          </button>
          <button
            onClick={() => {
              if (confirm('放弃本窗口未保存内容，载入最新草稿？')) void c.resolve(false)
            }}
          >
            载入最新草稿
          </button>
        </aside>
      )}
      {mini && c.message && (
        <div className="notification" role="status" onClick={() => c.notify('')}>
          {c.message}
        </div>
      )}
      {(bp || schedule || c.choice) && (
        <button
          className="panic safety"
          onClick={() => {
            c.answer(false)
            importing(false)
            pasting(false)
            c.act('emergency')
          }}
        >
          紧急停止
        </button>
      )}
    </main>
  )
}
if (query.has('capture')) window.imageReady = capture(query.get('capture')!)
else root.render(<App />)

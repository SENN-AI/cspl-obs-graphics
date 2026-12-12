import { useEffect, useState } from 'react'
import {
  ChevronRight,
  ArrowUp,
  FolderOpen,
  Expand,
  EyeOff,
  Gamepad2,
  Music2,
  Pause,
  Play,
  Square,
  Volume2,
  VolumeX,
  Trophy,
  Timer,
  RotateCcw,
  Radio,
} from 'lucide-react'
import { activeEvent, chooseCurrent, nextMatchId, schedulePage } from '../season/model'
import { getHoldingRemainingSeconds } from '../shared/state'
import { isDraftSynced } from '../shared/control-workflow'
import { PreviewFrame } from '../main'
import { Mixer, type MediaPanelProps } from '../media'
import { listActions } from '../broadcast'
import { type Control, desktop, api } from './control'
import { captions, profile, scene, scenes, type Snapshot } from './model'

type Props = { s: Snapshot; c: Control }
function ClockValue({ s, c }: Props) {
  const [, tick] = useState(0)
  const clock = c.monitor?.clock ?? s.clock
  const left = getHoldingRemainingSeconds(clock)
  const running = clock.status === 'running'
  useEffect(() => {
    if (running) {
      const t = setInterval(() => tick((n) => n + 1), 500)
      return () => clearInterval(t)
    }
  }, [running])
  if (clock.status === 'complete') return '已归零'
  if (!left && clock.status === 'idle') return '∞'
  return [Math.floor(left / 60), left % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

export function TimeControls({ s, c }: Props) {
  const [minutes, setMinutes] = useState('10')
  const clock = c.monitor?.clock ?? s.clock
  const left = getHoldingRemainingSeconds(clock)
  const running = clock.status === 'running'
  const nextId = nextMatchId(s.studio.book)
  const next = activeEvent(s.studio.book).matches.find((m) => m.id === nextId)
  async function setClock(action: string, seconds?: number) {
    try {
      await api('clock', { action, seconds })
      await c.refresh()
    } catch (e) {
      c.notify(String(e))
    }
  }
  function until() {
    if (!next?.date || !next.time) return c.notify('下一场尚未填写完整日期和时间')
    const seconds = Math.ceil((+new Date(next.date + 'T' + next.time) - Date.now()) / 1000)
    if (!(seconds > 0)) return c.notify('下一场时间已过，请检查赛程')
    void setClock('start', seconds)
  }
  return (
    <section id="time-tools" className="timer-tools" aria-label="中场计时">
      <div className="inline">
        <Timer size={18} />
        <b>中场计时</b>
        <strong>
          <ClockValue s={s} c={c} />
        </strong>
        <button
          onClick={() =>
            setClock(
              running ? 'pause' : clock.status === 'paused' ? 'resume' : 'start',
              left || clock.configuredSeconds,
            )
          }
        >
          {running ? '暂停计时' : clock.status === 'paused' ? '继续计时' : '开始计时'}
        </button>
        {[-1, 1, 5].map((n) => (
          <button key={n} onClick={() => setClock('adjust', n * 60)}>
            {n > 0 ? '+' : ''}
            {n} 分
          </button>
        ))}
      </div>
      <div className="inline presets">
        {[1, 3, 5, 10, 15, 30].map((n) => (
          <button key={n} onClick={() => setClock('start', n * 60)}>
            {n} 分
          </button>
        ))}
        <input
          type="number"
          min={1}
          max={10080}
          aria-label="自定义分钟"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
        <button
          disabled={!Number.isInteger(+minutes) || +minutes < 1 || +minutes > 10080}
          onClick={() => setClock('start', Number(minutes) * 60)}
        >
          按分钟开始
        </button>
        <button onClick={until}>到下一场</button>
        <button onClick={() => setClock('infinite')}>不限时</button>
        <button onClick={() => setClock('reset')}>重置</button>
      </div>
    </section>
  )
}
export function Cues({ c }: Pick<Props, 'c'>) {
  const media = c.monitor?.media
  const muted = media?.muted && !media.cold
  return (
    <div className="inline cue-buttons">
      <button
        className={media?.channels.pause ? 'selected' : ''}
        onClick={() => c.act(media?.channels.pause ? 'resume' : 'pause')}
      >
        <Pause />
        {media?.channels.pause ? '恢复比赛' : '暂停音乐'}
      </button>
      <button onClick={() => c.act('victory')}>
        <Trophy />
        胜利音乐
      </button>
      <button onClick={() => c.act('stop')}>
        <Square />
        停提示音
      </button>
      <button
        aria-label={muted ? '取消静音' : '全部静音'}
        title="全部静音"
        onClick={() => c.act(muted ? 'unmute' : 'mute')}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
    </div>
  )
}
export function Stop({ c }: Pick<Props, 'c'>) {
  return (
    <div className="inline rescue">
      <button onClick={() => c.act('hide')}>
        <EyeOff />
        隐藏画面
      </button>
      <button
        className="panic"
        onClick={() => c.act('emergency')}
        title="立即隐藏 CSPL，停止声音、BP 和待执行动作"
      >
        <Square />
        紧急停止
      </button>
    </div>
  )
}
export function OutputLine({ s, c }: Props) {
  const air = c.monitor?.live ?? s.live
  const m = c.monitor
  const ack = m?.receipt
  const arrived = ack && ack.signal === m?.signal && Date.now() - ack.at < 5000
  return (
    <div className="air-info">
      <span className={air.visible ? 'lit' : ''}>
        <Radio />
        {!c.online ? '最后状态' : air.visible ? '输出显示中' : '输出已隐藏'}
      </span>
      {air.revision > 0 && <b>{captions[air.card || air.template]}</b>}
      {!!m?.connected && <small>{arrived ? '输出已确认' : '等待回执'}</small>}
    </div>
  )
}

export function LiveDesk({
  s,
  c,
  manage,
  mixer,
}: Props & { manage: (mode: 'bp' | 'schedule' | 'manage') => void; mixer: MediaPanelProps }) {
  const [selected, select] = useState('matchup')
  const [compare, toggle] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  useEffect(() => {
    const event = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', event)
    return () => document.removeEventListener('visibilitychange', event)
  }, [])
  const { studio } = s
  const event = activeEvent(studio.book)
  const profileData = profile(studio)
  const active = event.matches.find((m) => m.id === event.currentId)
  const next = nextMatchId(studio.book)
  const page = schedulePage(event)
  const onair = c.monitor?.live ?? s.live
  const prereq = selected === 'bp' && !active?.bp
  const draft = scene(studio, s.draft, selected)
  const actions = listActions({ ...studio.obs, actions: profileData.actions })
  const pins = profileData.pins
  const label = (k: string) => captions[k] ?? actions.find((a) => a.id === k)?.label ?? k
  function switchTo(id: string) {
    if (event.currentId === id) return
    if (onair.visible && event.currentId && !window.confirm('切换当前比赛？正在播出的画面将保持不变。'))
      return
    c.change({ ...studio, book: chooseCurrent(studio.book, id) })
  }
  function launch(key: string) {
    if (key === 'bp' && !active?.bp) {
      manage('bp')
      return
    }
    if (Object.hasOwn(scenes, key)) select(key)
    c.act(key)
  }
  const audio = c.monitor?.media
  const playing = audio && Object.values(audio.channels).find((v) => v?.state === 'playing')
  const sync = isDraftSynced(draft, onair)
  const previewLabels: Record<string, string> = {
    today: '赛程',
    matchup: '对阵',
    bp: '地图 BP',
    break: '中场',
    opening: '开场',
    ending: '结束',
    announcement: '公告',
  }
  function jump(id: string) {
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }
  if (!event.matches.length)
    return (
      <div className="first-show">
        <small>
          {event.name}　{event.season}
        </small>
        <h1>准备今天的比赛</h1>
        <p>粘贴一整天的对阵和时间。核对一次，开播时直接选场。</p>
        <div className="inline">
          <button className="primary" onClick={() => manage('schedule')}>
            导入赛程
            <ChevronRight />
          </button>
          <button onClick={() => manage('manage')}>管理场次</button>
        </div>
        <div className="first-source">
          <span>{c.monitor?.connected ? '输出已接入' : 'OBS 浏览器来源'}</span>
          <code>{c.monitor?.outputUrl}</code>
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(c.monitor?.outputUrl ?? '')
              c.notify('已复制 OBS 来源地址')
            }}
          >
            复制地址
          </button>
        </div>
      </div>
    )
  return (
    <div className="live-grid" id="desk">
      <header className="match-strip">
        <div className="match-identity">
          <h1>
            {active ? (
              <>
                {active.teamA.name || '待定'} <em>VS</em> {active.teamB.name || '待定'}
              </>
            ) : (
              '选择本场比赛'
            )}
          </h1>
          <span>{[active?.time, active?.bestOf, active?.stage].filter(Boolean).join('　')}</span>
        </div>
        <div className="inline">
          {active && <button onClick={() => manage('bp')}>{active.bp ? '核对 BP' : '粘贴 BP'}</button>}
          <button
            className={!active ? 'primary' : ''}
            onClick={() =>
              !active
                ? page.matches[0]
                  ? switchTo(page.matches[0].id)
                  : manage('manage')
                : next
                  ? switchTo(next)
                  : manage('manage')
            }
          >
            {!active ? '准备首场' : next ? '准备下一场' : '管理场次'}
            <ChevronRight />
          </button>
        </div>
      </header>
      <div className="program-pane">
        <div className="scene-line">
          <b>预览</b>
          <div className="choose" role="group" aria-label="准备画面">
            {Object.keys(scenes).map((k) => (
              <button
                key={k}
                aria-pressed={selected === k}
                title={'预览' + label(k)}
                onClick={() => select(k)}
              >
                {previewLabels[k]}
              </button>
            ))}
          </div>
        </div>
        <div className={'screens' + (compare && onair.revision ? ' compare' : '')}>
          <div className="screen">
            {prereq ? <div className="no-bp">本场还没有 BP</div> : visible && <PreviewFrame data={draft} />}
          </div>
          {compare && onair.revision > 0 && (
            <div className="screen" title="已同步版本">
              {visible && (
                <PreviewFrame data={{ ...onair, visible: true, holdingCountdown: c.monitor?.clock }} />
              )}
              <span>播出版</span>
            </div>
          )}
        </div>
        <div className="inline publish">
          <button className="primary" onClick={() => launch(selected)}>
            <Play />
            {prereq ? '导入 BP' : '播出' + label(selected)}
          </button>
          <button disabled={prereq} onClick={() => c.act(selected, { hidden: true })}>
            同步并隐藏
          </button>
          {onair.revision > 0 && !onair.visible && (
            <button onClick={() => c.act('show')}>显示已同步画面</button>
          )}
          {onair.template === 'bp' && onair.revision > 0 && (
            <button onClick={() => c.act('replay')}>重播 BP</button>
          )}
          {c.monitor?.previous != null && (
            <button
              onClick={() => {
                if (confirm('确认恢复上一播出版本？')) c.act('restore', { expected: c.monitor?.previous })
              }}
            >
              <RotateCcw />
              恢复上一版
            </button>
          )}
        </div>
        <div className="inline exports">
          {onair.revision > 0 && (
            <button aria-pressed={compare} onClick={() => toggle(!compare)}>
              <Expand />
              {compare ? '单画面' : '对比输出'}
            </button>
          )}
          {sync && !prereq && onair.revision > 0 && <span>与播出一致</span>}
          {(onair.revision > 0 ? ['draft', 'live'] : ['draft']).map((mode) => (
            <button
              key={mode}
              className={mode === 'draft' ? 'export-draft' : undefined}
              disabled={mode === 'draft' && prereq}
              onClick={async () => {
                try {
                  await c.flush()
                  const result = await desktop.command(
                    'export',
                    mode === 'draft' ? 'draft-' + selected : mode,
                  )
                  c.notify('已导出 ' + result)
                } catch (e) {
                  c.notify(String(e))
                }
              }}
            >
              导出{mode === 'draft' ? '预览' : '播出'} PNG
            </button>
          ))}
          <button aria-label="打开导出目录" title="打开导出目录" onClick={() => desktop.command('exports')}>
            <FolderOpen />
          </button>
        </div>
      </div>
      <aside className="op-pane">
        <div className="section-line">
          <b>一键播出</b>
        </div>
        <div className="pinned">
          {pins.map((key) => (
            <button key={key} onClick={() => launch(key)}>
              {key === 'game' ? <Gamepad2 /> : key === 'break' ? <Timer /> : <Play />}
              {key === 'game' ? '进入比赛' : key === 'bp' && !active?.bp ? '导入 BP' : label(key)}
            </button>
          ))}
        </div>
        <div className="section-line">
          <b>声音</b>
          <span>{audio?.muted && !audio.cold ? '已静音' : playing?.name}</span>
          <button onClick={() => jump('mix-tools')}>
            <Music2 />
            混音器
          </button>
        </div>
        <Cues c={c} />
        <div className="section-line">
          <b>赛程</b>
          <span>{page.date}</span>
          <button onClick={() => manage('manage')}>
            编辑场次
            <ChevronRight />
          </button>
        </div>
        <div className="fixtures">
          {page.matches.map((m) => (
            <button
              key={m.id}
              onClick={() => switchTo(m.id)}
              className={m.id === active?.id ? 'selected' : ''}
            >
              <time>{m.time || '待定'}</time>
              <b>
                {m.teamA.name || '待定'} <em>vs</em> {m.teamB.name || '待定'}
              </b>
              {m.id === active?.id ? <span>本场</span> : m.status === 'finished' && <span>结束</span>}
            </button>
          ))}
          {!page.matches.length && (
            <button className="empty" onClick={() => manage('manage')}>
              粘贴赛程或快速创建一场 <ChevronRight />
            </button>
          )}
        </div>
        <button className="timer-jump" onClick={() => jump('time-tools')}>
          <Timer />
          中场计时
          {(c.monitor?.clock ?? s.clock).status !== 'idle' && (
            <strong>
              <ClockValue s={s} c={c} />
            </strong>
          )}
          <ChevronRight />
        </button>
      </aside>
      <div className="desk-tools">
        <TimeControls c={c} s={s} />
        <section id="mix-tools">
          <Mixer {...mixer} embedded />
        </section>
        <button onClick={() => jump('desk')}>
          <ArrowUp />
          回到预览
        </button>
      </div>
    </div>
  )
}

export function Mini({ s, c }: Props) {
  const event = activeEvent(s.studio.book)
  const item = event.matches.find((m) => m.id === event.currentId)
  const [pin, setPin] = useState(true)
  return (
    <div className="compact">
      <div className="section-line">
        <b>
          ///　{item?.teamA.name || 'CSPL'}　{item ? 'vs' : '导播台'}　{item?.teamB.name}
        </b>
        <button
          onClick={() => {
            void desktop.command('pin', !pin)
            setPin(!pin)
          }}
        >
          {pin ? '已置顶' : '置顶'}
        </button>
      </div>
      <OutputLine s={s} c={c} />
      <Cues c={c} />
      <div className="inline">
        <button onClick={() => c.act('game')}>
          <Gamepad2 />
          进入比赛
        </button>
        <button onClick={() => c.act('break')}>
          <Timer />
          中场休息
        </button>
      </div>
      <Stop c={c} />
      <button onClick={() => desktop.command('main')}>
        <Expand />
        展开直播台
      </button>
    </div>
  )
}

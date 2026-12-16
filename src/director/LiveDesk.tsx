import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ChevronRight,
  Clapperboard,
  Download,
  FolderOpen,
  Expand,
  EyeOff,
  Gamepad2,
  Music2,
  Music,
  Play,
  Square,
  Volume2,
  VolumeX,
  Trophy,
  Timer,
  RotateCcw,
  Radio,
  CalendarDays,
  Map as MapIcon,
  Users,
  type LucideIcon,
} from 'lucide-react'
import {
  activeEvent, chooseCurrent, emptyMatch, nextMatchId, ordered, prepareOnlyMatch, schedulePage, setMatch,
  updateEvent, type SeasonMatch,
} from '../season/model'
import { fixture, identity, MatchEditor } from '../season/match-editor'
import { bpProblem } from '../season/projection'
import { useHoldingSeconds } from '../shared/use-holding-seconds'
import { getHoldingRemainingSeconds } from '../shared/state'
import { getLiveActionUiState, isDraftSynced } from '../shared/control-workflow'
import { PreviewFrame } from '../main'
import { available as availableTracks } from '../media/model'
import { Mixer, type MediaPanelProps } from '../media'
import { listActions } from '../broadcast'
import { type Control, desktop } from './control'
import { captions, profile, scene, scenes, matchProfile, outputLabel, differentOutput, immediateStop, validateScene, type Snapshot, type Profile } from './model'

type Props = { s: Snapshot; c: Control }
const pinIcons: Record<string, LucideIcon> = {
  today: CalendarDays,
  matchup: Users,
  bp: MapIcon,
  game: Gamepad2,
  break: Timer,
}
function ClockValue({ s, c, dial }: Props & { dial?: boolean }) {
  const clock = c.monitor?.clock ?? s.clock
  const left = useHoldingSeconds(clock)
  const running = clock.status === 'running'
  const value =
    clock.status === 'complete'
      ? '已归零'
      : !left && clock.status === 'idle'
        ? '∞'
        : [Math.floor(left / 60), left % 60].map((n) => String(n).padStart(2, '0')).join(':')
  if (!dial) return value
  const fraction = Math.min(1, left / Math.max(1, clock.configuredSeconds))
  return (
    <span className="clock-readout" data-running={running} style={{ '--remaining': fraction + 'turn' } as CSSProperties}>
      <span>{running ? '中场剩余' : clock.status === 'paused' ? '计时暂停' : '中场计时'}</span>
      <strong>
        {value.includes(':') ? (
          <>
            {value.split(':')[0]}:<span key={left}>{value.slice(-2)}</span>
          </>
        ) : (
          value
        )}
      </strong>
      <i aria-hidden="true">
        <svg viewBox="-50 -50 100 100" fill="none">
          <g transform="rotate(-90)">
            <circle r="50" fill="#22291d17" />
            <circle r="25" stroke="var(--signal)" strokeWidth="50" pathLength="1" strokeDasharray={fraction + ' 1'} />
            <circle r="10" fill="#f6f6ee" />
            <circle r="39" stroke="#eeede7" strokeWidth="5" />
            <circle r="46" stroke="#292d29" strokeWidth="5" pathLength="360" strokeDasharray="1 5" />
          </g>
        </svg>
      </i>
    </span>
  )
}

export function TimeControls({ s, c }: Props) {
  const [minutes, setMinutes] = useState('10')
  const clock = c.monitor?.clock ?? s.clock
  const left = getHoldingRemainingSeconds(clock)
  const running = clock.status === 'running'
  const nextId = nextMatchId(s.studio.book)
  const next = activeEvent(s.studio.book).matches.find((m) => m.id === nextId)
  const startAt = next?.date && next.time ? +new Date(next.date + 'T' + next.time) : 0
  const untilNext = startAt - Date.now()
  const { setClock } = c
  function until() {
    const seconds = Math.ceil((startAt - Date.now()) / 1000)
    if (!(seconds > 0)) return c.notify('下一场时间已过，请检查赛程')
    void setClock('start', seconds)
  }
  return (
    <section className="timer-tools" aria-label="中场计时" data-keep-awake={minutes !== '10'}>
      <ClockValue s={s} c={c} dial />
      <div className="inline clock-line">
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
        <button onClick={() => setClock('reset')}>重置</button>
      </div>
      <div className="inline" role="group" aria-label="调整剩余时间">
        {[-1, 1, 5].map((n) => (
          <button key={n} onClick={() => setClock('adjust', n * 60)}>
            {n > 0 ? '+' : ''}
            {n} 分
          </button>
        ))}
      </div>
      <div className="inline presets">
        <b>按预设时长开始</b>
        {[1, 3, 5, 10, 15, 30].map((n) => (
          <button key={n} onClick={() => setClock('start', n * 60)}>
            {n} 分
          </button>
        ))}
      </div>
      <div className="inline">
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
      </div>
      <div className="inline">
        {untilNext > 0 && untilNext <= 604800000 && <button onClick={until}>到下一场 · {next?.time}</button>}
        <button onClick={() => setClock('infinite')}>不限时</button>
      </div>
    </section>
  )
}
function Cues({ s, c }: Props) {
  const media = c.monitor?.media
  const muted = media?.muted && !media.cold
  const config = matchProfile(s.studio)
  const paused = !!media?.channels.pause
  const muteLabel = muted ? '取消静音' : immediateStop(s.studio, 'mute') ? '全部静音' : '核对静音动作'
  function cue(key: 'pause' | 'victory') {
    const program = config.actions.find((item) => item.id === key)
    const mapped = program?.steps.some((step) => step.kind !== 'local' || step.action !== key)
    const available = !!mapped || availableTracks(config.media, key).length > 0
    const name = key === 'pause' ? '暂停' : '胜利'
    return { available, text: mapped ? '执行' + name + '动作' : '播放' + name + '曲' }
  }
  const pause = cue('pause')
  const victory = cue('victory')
  const missing = [!paused && !pause.available && '暂停', !victory.available && '胜利'].filter(Boolean)
  return (
    <>
      <div className="inline cue-buttons">
        <button
          disabled={!paused && !pause.available}
          className={paused ? 'selected' : ''}
          onClick={() => c.act(paused ? 'resume' : 'pause')}
        >
          {paused ? <Play /> : <Music />}
          {paused ? '恢复比赛' : pause.text}
        </button>
        <button disabled={!victory.available} onClick={() => c.act('victory')}>
          <Trophy />
          {victory.text}
        </button>
        <button onClick={() => c.act('stop')}>
          <Square />
          {immediateStop(s.studio, 'stop') ? '停提示音' : '停止动作…'}
        </button>
        <button
          aria-label={muteLabel}
          title={muteLabel}
          aria-pressed={!!muted}
          onClick={() => c.act(muted ? 'unmute' : 'mute')}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
      </div>
      {!!missing.length && (
        <small className="cue-hint">到「素材库 → 音乐与视频」添加或启用{missing.join('、')}曲</small>
      )}
    </>
  )
}
export function Stop({ c }: Pick<Props, 'c'>) {
  return (
    <div className="inline rescue">
      <button onClick={() => c.act('hide')}>
        <EyeOff />
        {immediateStop(c.state?.studio, 'hide') ? '隐藏画面' : '隐藏动作…'}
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
      <span key={String(air.visible) + c.online} className={air.visible && c.online ? 'lit' : ''}>
        <Radio />
        {!c.online ? '最后状态' : air.visible ? '输出显示中' : '输出已隐藏'}
      </span>
      {air.revision > 0 && <b title={outputLabel(air)}>{outputLabel(air)}</b>}
      {c.online && <small>{!m?.connected ? '未接入 OBS' : ack?.error ? '输出异常' : arrived ? '输出已确认' : '等待回执'}</small>}
    </div>
  )
}

export function LiveDesk({
  s,
  c,
  manage,
  mixer,
  warning,
  selected,
  select,
  patch,
}: Props & {
  manage: (mode: 'bp' | 'schedule' | 'manage') => void
  mixer: MediaPanelProps
  warning: ReactNode
  selected: string
  select: (value: string) => void
  patch: (value: Partial<Profile>) => void
}) {
  const [tool, setTool] = useState('现场')
  const [exporting, setExporting] = useState('')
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
  const nextId = nextMatchId(studio.book)
  const next = event.matches.find((item) => item.id === nextId)
  const page = schedulePage(event)
  const onair = c.monitor?.live ?? s.live
  const outputScene = onair.card || (onair.template === 'holding' ? 'break' : onair.template)
  const clock = c.monitor?.clock ?? s.clock
  const empty = !event.matches.length
  const needMatch = !active && (selected === 'matchup' || selected === 'bp')
  const issue = active && bpProblem(active, event, studio.library)
  const prereq = !empty && selected === 'bp' && !!issue
  const comparing = !empty && compare && onair.revision > 0
  const draft = scene(studio, s.draft, empty ? 'opening' : selected)
  const outputTitle = outputLabel(onair)
  const differs = differentOutput(onair, draft)
  function displayOutput(action: 'show' | 'replay') {
    c.act(action, { synced: true, liveRevision: onair.revision, epoch: c.monitor?.epoch ?? s.epoch })
  }
  const actions = listActions({ ...studio.obs, actions: profileData.actions })
  const pins = profileData.pins.filter((key) => key !== 'bp' || (active && !issue))
  const label = (k: string) => captions[k] ?? actions.find((a) => a.id === k)?.label ?? k
  function switchTo(id: string) {
    if (event.currentId === id) return
    const match = event.matches.find((item) => item.id === id)
    if (!match || match.disposition) return
    c.change({ ...studio, book: chooseCurrent(studio.book, id) })
    select('matchup')
    setTool('现场')
    c.notify('准备 ' + fixture(match) + ' · 播出不变')
  }
  function temporaryMatch() {
    const now = new Date()
    const date = new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    const item = { ...emptyMatch(crypto.randomUUID(), date, event.defaultMode, event.defaultStage), temporary: true }
    const book = updateEvent(studio.book, setMatch(event, item))
    c.change({ ...studio, book: chooseCurrent(book, item.id) })
    select('matchup')
    setTool('调整本场')
    c.notify('已添加临时场，可撤销 · 播出不变')
  }
  function editMatch(match: SeasonMatch) {
    c.change({ ...studio, book: updateEvent(studio.book, setMatch(event, match)) })
  }
  function launch(key: string) {
    const template = Object.hasOwn(scenes, key)
    if (template) select(key)
    if ((key === 'matchup' || key === 'bp') && !active) {
      c.notify('请先选择本场比赛')
      return
    }
    if (key === 'bp' && issue) {
      manage('bp')
      return
    }
    c.act(key, template ? { liveRevision: onair.revision, liveVisible: onair.visible } : undefined)
  }
  const audio = c.monitor?.media
  const playing = audio && Object.values(audio.channels).find((v) => v?.state === 'playing')
  const mediaMatches = !['bp', 'holding'].includes(onair.template) ||
    (!c.saving && !!c.monitor?.liveMediaMatches && c.monitor.revision === s.revision)
  const sync = onair.revision > 0 && mediaMatches && isDraftSynced(draft, onair)
  const mapped = profileData.actions.some((action) => action.id === selected)
  const publish = getLiveActionUiState({
    connected: c.online,
    busy: !!c.monitor?.obs.busy,
    draftSynced: sync && !mapped,
    liveVisible: onair.visible,
  })
  const problem = needMatch ? '请先选择本场比赛' : prereq ? issue :
    active?.disposition && ['matchup', 'bp'].includes(selected) ? '本场已延期或取消，请调整安排' :
      validateScene(draft, () => true).errors[0]
  const events = studio.book.events
  const eventPicker = events.length > 1 && (
    <select aria-label="准备赛事" value={event.id} onChange={async (e) => {
      const book = prepareOnlyMatch({ ...studio.book, activeId: e.target.value })
      const target = activeEvent(book)
      if (onair.visible && !(await c.confirmEdit({
        title: '切换赛事准备区？',
        message: '将准备「' + target.name + ' ' + target.season + '」。当前播出画面保持不变。',
        action: '切换赛事',
      }))) return
      c.change({ ...studio, book })
      select(target.currentId ? 'matchup' : 'today')
      setTool('现场')
      c.notify('已切换准备赛事 · 播出不变')
    }}>
      {events.map((item) => <option key={item.id} value={item.id}>{item.name} {item.season} · {item.matches.length} 场</option>)}
    </select>
  )
  const matchPicker = (
    <select aria-label="准备场次" value={active?.id ?? ''} onChange={(e) => switchTo(e.target.value)}>
      {!active && <option value="" disabled>选择本场比赛</option>}
      {ordered(event.matches).map((m) => (
        <option key={m.id} value={m.id} disabled={!!m.disposition}>
          {identity(m)}{m.disposition ? ' · 延期或取消' : m.status === 'finished' ? ' · 已结束' : ''}
        </option>
      ))}
    </select>
  )
  const outputMatches =
    onair.visible && mediaMatches &&
    (selected === outputScene ? sync : isDraftSynced(scene(studio, s.draft, outputScene), onair))
  const previewLabels: Record<string, string> = {
    today: '赛程',
    matchup: '对阵',
    bp: '地图 BP',
    break: '中场',
    opening: '开场',
    ending: '结束',
    announcement: '公告',
  }
  return (
    <div
      className="live-grid"
      data-keep-awake={!!exporting || compare || tool !== '现场'}
    >
      <aside className="op-pane" aria-label="现场操作">
        {empty ? (
          <div className="desk-setup">
            <small>
              {event.name}　{event.season}
            </small>
            <h1>准备本场比赛</h1>
            {events.some((item) => item.matches.length) ? (
              <p>当前赛事还没有场次，可切回已有赛事继续准备。</p>
            ) : <p>粘贴赛程或 BP，核对后写入草稿。只有一场也可以直接填写。</p>}
            {eventPicker}
            <div className="inline">
              <button className="primary" onClick={() => manage('schedule')}>
                导入赛程
                <ChevronRight />
              </button>
              <button onClick={() => manage('bp')}>粘贴 BP</button>
              <button onClick={temporaryMatch}>＋ 临时场</button>
              <button onClick={() => manage('manage')}>管理场次</button>
            </div>
            {!c.monitor?.connected && <div className="first-source">
              <span>OBS 浏览器来源</span>
              <button disabled={!c.monitor?.outputUrl} onClick={c.copyOutput}>
                复制地址
              </button>
              <code>{c.monitor?.outputUrl}</code>
            </div>}
          </div>
        ) : (
          <>
            {(events.length > 1 || !active || event.matches.length > 1) && (
              <div className="desk-pickers">
                {eventPicker}
                {(!active || event.matches.length > 1) && matchPicker}
              </div>
            )}
            <header className="match-strip">
              <div className="match-identity" key={active?.id}>
                <h1 title={active && [active.teamA.name || '待定', active.teamB.name || '待定'].join(' VS ')}>
                  {active ? (
                    <>
                      {active.teamA.name || '待定'} <em>VS</em> {active.teamB.name || '待定'}
                    </>
                  ) : (
                    '还未选场'
                  )}
                </h1>
                <span>{[active?.time, active?.bestOf, active?.stage].filter(Boolean).join('　')}</span>
              </div>
              {active ? (
                <button
                  aria-expanded={tool === '调整本场'}
                  onClick={() => setTool(tool === '调整本场' ? '现场' : '调整本场')}
                >
                  {tool === '调整本场' ? '返回现场' : '调整本场'}
                </button>
              ) : <button onClick={temporaryMatch}>＋ 临时场</button>}
            </header>

            <div className="desk-switch" role="group" aria-label="导播工具">
              {['现场', '中场计时', '混音器'].map((name) => (
                <button
                  key={name}
                  aria-label={name}
                  aria-pressed={tool === name}
                  onClick={() => setTool(name)}
                >
                  {name === '现场' ? <Clapperboard /> : name === '中场计时' ? <Timer /> : <Music2 />}
                  {name}
                  {name === '中场计时' &&
                    tool !== name &&
                    (c.monitor?.clock ?? s.clock).status !== 'idle' && (
                      <strong>
                        <ClockValue s={s} c={c} />
                      </strong>
                    )}
                </button>
              ))}
            </div>
            {active && tool === '调整本场' && (
              <div className="desk-content desk-edit ss-panel">
                <MatchEditor
                  key={event.id + ':' + active.id}
                  event={event}
                  match={active}
                  library={studio.library}
                  save={editMatch}
                  bpEntry={<button onClick={() => manage('bp')}>粘贴 BP</button>}
                  openBp={() => manage('bp')}
                />
              </div>
            )}
            <div className="desk-content" hidden={tool !== '现场' && (tool !== '调整本场' || !!active)}>
              <div className="section-line">
                <b>准备</b>
                {active && selected !== 'bp' && (
                  <button onClick={() => active.bp && !issue ? select('bp') : manage('bp')}>
                    {active.bp && !issue ? '核对 BP' : active.bp ? '修正 BP' : '粘贴 BP'}
                  </button>
                )}
                {next ? (
                  <button
                    className="prepare-next"
                    title={identity(next)}
                    onKeyDown={(e) => { if (e.repeat) e.preventDefault() }}
                    onClick={(e) => { if (e.detail < 2) switchTo(next.id) }}
                  >
                    {active ? '准备下一场' : '准备首场'} <span>{fixture(next)}</span>
                    <ChevronRight />
                  </button>
                ) : <button onClick={() => desktop.command('quit')}>收工退出…</button>}
              </div>
              {tool === '现场' && (clock.status === 'running' || clock.status === 'paused') && (
                <button className="clock-shortcut" onClick={() => setTool('中场计时')}>
                  <ClockValue s={s} c={c} dial />
                </button>
              )}
              <div className="section-line">
                <b>声音</b>
                <span>{audio?.muted && !audio.cold ? '已静音' : playing?.name}</span>
              </div>
              <Cues s={s} c={c} />
              {!!pins.length && <div className="section-line"><b>一键播出</b></div>}
              {!!pins.length && <div className="pinned">
                {pins.map((key, index) => {
                  const live = outputMatches && outputScene === key
                  const preview = selected === key && !prereq
                  const Icon = pinIcons[key] ?? Play
                  return (
                    <button
                      key={key}
                      disabled={(!active && (key === 'matchup' || key === 'bp')) || !c.online ||
                        (live && !profileData.actions.some((action) => action.id === key))}
                      aria-label={key === 'game' ? '进入比赛' : Object.hasOwn(scenes, key) ? '一键播出' + label(key) : label(key)}
                      data-live={live}
                      data-preview={preview}
                      aria-description={live ? '播出中' : preview ? '预览中' : undefined}
                      onClick={() => launch(key)}
                    >
                      <span className="pin-number" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <Icon />
                      {key === 'game' ? '进入比赛' : label(key)}
                      <span className="pin-status" aria-hidden="true">
                        {live ? '播出中' : preview ? '预览中' : ''}
                        {live ? <Radio /> : <ChevronRight />}
                      </span>
                    </button>
                  )
                })}
              </div>}
              <div className="section-line desk-schedule">
                <b>赛程</b>
                {active && <button onClick={temporaryMatch}>＋ 临时场</button>}
                <button onClick={() => manage('schedule')}>导入赛程</button>
                <button onClick={() => manage('manage')}>管理场次</button>
              </div>
            </div>
            <div className="desk-content" hidden={tool !== '中场计时'}>
              <TimeControls c={c} s={s} />
            </div>
            <div className="desk-content" hidden={tool !== '混音器'}>
              <Mixer {...mixer} embedded />
            </div>
          </>
        )}
        {warning}
      </aside>
      <section className="program-pane" aria-label="画面预览">
        <div className="scene-line">
          <b>{empty ? '开场预览' : '预览'}</b>
          {!empty && (
            <>
              <div className="choose" role="group" aria-label="准备画面">
                {Object.keys(scenes).map((k) => (
                  <button
                    key={k}
                    aria-pressed={selected === k}
                    aria-label={'预览' + previewLabels[k]}
                    title={'预览' + label(k)}
                    onClick={() => select(k)}
                  >
                    {previewLabels[k]}
                  </button>
                ))}
              </div>
              {onair.revision > 0 && (
                <button aria-pressed={compare} onClick={() => toggle(!compare)}>
                  <Expand />
                  {compare ? '单画面' : '对比输出'}
                </button>
              )}
            </>
          )}
        </div>
        <div className={'screens' + (comparing ? ' compare' : '')}>
          <div className="screen">
            {comparing && <span>准备 · {previewLabels[selected]}</span>}
            {!empty && (needMatch || prereq) ? (
              <div className="no-bp">{problem}</div>
            ) : (
              visible && <PreviewFrame data={{ ...draft, holdingCountdown: clock }} />
            )}
          </div>
          {comparing && (
            <div className="screen" title="已同步版本">
              {visible && (
                <PreviewFrame data={{ ...onair, visible: true, holdingCountdown: c.monitor?.clock }} />
              )}
              <span>{onair.visible ? '正在显示' : '已同步 · 隐藏'} · {previewLabels[outputScene]}</span>
            </div>
          )}
        </div>

        {(!empty || onair.revision > 0 || c.monitor?.previous != null) && (
          <div className="program-actions">
            <div className="preview-state">
              {empty ? <span title={outputTitle}>{outputTitle}</span> : draft.card ? (
                <label>
                  {label(selected)}
                  <input
                    maxLength={60}
                    value={profileData.brand[draft.card]}
                    placeholder="填写画面文案"
                    onChange={(e) => patch({ brand: { ...profileData.brand, [selected]: e.target.value } })}
                  />
                </label>
              ) : (
                <span title={problem || outputLabel(draft)} data-warning={!!problem}>
                  {problem || (selected === 'today'
                    ? [page.date, page.matches.length + ' 场'].join(' · ')
                    : outputLabel(draft))}
                </span>
              )}
              {selected === 'bp' && active?.bp && !issue && (
                <button onClick={() => manage('bp')}>重新导入 BP</button>
              )}
              <small>{!c.online ? '服务断开' : empty ? '当前赛事暂无场次' : sync ? onair.visible ? '与输出一致' : '已同步 · 隐藏' : '预览未上播'}</small>
            </div>
            <div className="inline exports">
              {[...(!empty ? ['draft'] : []), ...(onair.revision > 0 ? ['live'] : [])].map((mode) => (
                <button
                  key={mode}
                  className={mode === 'draft' ? 'export-draft' : undefined}
                  disabled={!!exporting || (mode === 'draft' && (needMatch || prereq))}
                  aria-busy={exporting === mode}
                  onClick={async () => {
                    try {
                      setExporting(mode)
                      await c.flush()
                      const result = await desktop.command(
                        'export',
                        mode === 'draft' ? 'draft-' + selected : mode,
                      )
                      c.notify('已导出 ' + result)
                    } catch (e) {
                      c.notify(String(e))
                    } finally {
                      setExporting('')
                    }
                  }}
                >
                  <Download />
                  {exporting === mode ? '正在导出…' : mode === 'draft' ? '导出预览 PNG' : '导出播出 PNG'}
                </button>
              ))}
              <button
                aria-label="打开导出目录"
                title="打开导出目录"
                onClick={async () => {
                  try {
                    const error = await desktop.command('exports')
                    if (error) c.notify('未能打开导出目录，请先导出一张 PNG')
                  } catch {
                    c.notify('无法打开导出目录，请检查本机资料目录')
                  }
                }}
              >
                <FolderOpen />
              </button>
            </div>
            <div className="inline publish">
              {!empty && !sync && !problem && (
                <button
                  disabled={publish.secondaryDisabled}
                  onClick={() => c.act(selected, {
                    hidden: true, liveRevision: onair.revision, liveVisible: onair.visible,
                  })}
                >
                  同步并隐藏
                </button>
              )}
              {onair.revision > 0 && !onair.visible && (empty || !sync || mapped || !!problem) && (
                <button title={outputTitle} onClick={() => displayOutput('show')}>
                  {differs ? '显示其他场次…' : '显示已同步' + previewLabels[outputScene]}
                </button>
              )}
              {onair.template === 'bp' && onair.revision > 0 && (
                <button title={outputTitle} onClick={() => displayOutput('replay')}>
                  {differs ? '重播其他场次 BP…' : '重播 BP'}
                </button>
              )}
              {c.monitor?.previous != null && (
                <button
                  onClick={async () => {
                    const expected = c.monitor?.previous
                    if (
                      await c.ask({
                        title: '恢复上一播出版本？',
                        message: [
                          '将恢复：' + (c.monitor?.previousLabel || '版本 ' + expected),
                          '画面的显示状态和中场计时保持不变。',
                        ],
                        action: '确认恢复',
                      })
                    )
                      c.act('restore', {
                        expected,
                        liveVisible: onair.visible,
                        liveRevision: onair.revision,
                        epoch: c.monitor?.epoch ?? s.epoch,
                      })
                  }}
                >
                  <RotateCcw />
                  恢复上一版
                </button>
              )}
              {empty ? null : problem && !draft.card ? (
                <button className="primary" onClick={() => {
                  if (needMatch) document.querySelector<HTMLSelectElement>('.desk-pickers select:last-child')?.focus()
                  else if (prereq) manage('bp')
                  else if (active && ['matchup', 'bp'].includes(selected)) setTool('调整本场')
                  else manage('manage')
                }}>
                  {needMatch ? '选择本场' : prereq ? '导入 BP' : active && ['matchup', 'bp'].includes(selected) ? '调整本场' : '检查赛程'}
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={publish.primaryDisabled || !!problem}
                  onClick={() => sync && !mapped ? displayOutput('show') : launch(selected)}
                >
                  <Play />
                  {sync && !mapped ? onair.visible ? '正在显示' : '显示' + label(selected) : '播出' + label(selected)}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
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
          <i className="studio-mark" aria-hidden="true" />
          {item?.teamA.name || 'SENN'}　{item ? 'vs' : 'Studio'}　{item?.teamB.name}
        </b>
        <button
          aria-pressed={pin}
          onClick={async () => {
            try {
              await desktop.command('pin', !pin)
              setPin(!pin)
            } catch {
              c.notify('置顶未更改，请重试')
            }
          }}
        >
          {pin ? '已置顶' : '置顶'}
        </button>
      </div>
      <OutputLine s={s} c={c} />
      <Cues s={s} c={c} />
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

import { createHash, randomUUID } from 'node:crypto'
import { chooseCurrent, nextMatchId } from '../../src/season/model.ts'
import { matchProfile } from '../../src/director/model.ts'
import { getHoldingRemainingSeconds } from '../../src/shared/state.ts'
import { available } from '../../src/media/model.ts'
import { programFingerprint, templateChannels } from '../director/air.mjs'

const names = { matchup: '本场对阵', bp: '地图 BP', break: '中场计时' }
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const identity = (m) => ({ a: m.teamA.name, b: m.teamB.name, time: m.time, date: m.date, bo: m.bestOf })
const same = (live, slot) => live.eventId === slot.event && live.match.id === slot.match
const cue = (media) =>
  ['pause', 'victory'].find((k) => ['playing', 'loading'].includes(media?.channels?.[k]?.state))

export function remoteDesk({ get, check, output, clock, broadcast, publish, hide, mix, failed, exists }) {
  let current,
    next,
    confirmation,
    pending,
    volume,
    stopped = false,
    generation = 0,
    last = '',
    confirmedAt = 0
  const invalidate = () => {
    generation++
    confirmation = undefined
  }
  function clear() {
    invalidate()
    current = next = volume = undefined
    last = ''
  }
  function sync() {
    if (current && current.revision !== get().studioRevision) clear()
    if (get().live.visible) stopped = false
    if (confirmation && confirmation.until <= Date.now()) confirmation = undefined
  }
  function inspect(studio) {
    const s = get()
    const source = { ...s, studio, live: { ...s.live, visible: false } }
    const actions = [],
      notes = [],
      proofs = {},
      fingerprints = {}
    const media = matchProfile(studio).media
    let fixture, match, event
    for (const [action, label] of Object.entries(names)) {
      const { draft, errors, warnings } = check(action, source)
      fingerprints[action] = programFingerprint(draft, media)
      const channels = templateChannels(draft.template, media)
      if (channels.some((kind) => available(media, kind).some((item) => !exists(item.url))))
        errors.push('配置的播放素材缺失，暂不放行')
      if (action === 'matchup') {
        fixture = identity(draft.match)
        match = draft.match.id
        event = draft.eventId
      }
      if (!errors.length) actions.push(action)
      notes.push(...(errors.length ? errors : warnings).map((w) => label + ' · ' + w))
      proofs[action] = digest([fingerprints[action], errors, warnings])
    }
    const cues = ['pause', 'victory'].filter((k) => {
      const list = available(media, k)
      const valid = list.every((t) => exists(t.url))
      if (!valid) notes.push((k === 'pause' ? '暂停曲' : '胜利曲') + ' · 文件缺失，暂不放行')
      return list.length && valid
    })
    return {
      studio,
      event,
      match,
      fixture,
      revision: s.studioRevision,
      proofs,
      fingerprints,
      media,
      cues,
      actions,
      notes,
    }
  }
  function following() {
    const studio = current?.studio ?? get().studio
    const id = nextMatchId(studio.book)
    return id ? inspect({ ...studio, book: chooseCurrent(studio.book, id) }) : null
  }
  function describe(slot) {
    if (!slot) return null
    const { fixture, actions, notes, cues, proofs } = slot
    return { fixture, actions, notes, cues, scope: digest([proofs, cues, generation]) }
  }
  function preview() {
    sync()
    const { studio, studioRevision } = get()
    return {
      revision: studioRevision,
      approved: !!current,
      allowed: !!next,
      current: describe(current ?? inspect(studio)),
      next: current ? describe(following()) : null,
      last,
    }
  }
  function validate(slot, revision, scope) {
    if (
      !slot ||
      slot.revision !== revision ||
      describe(slot).scope !== scope ||
      !slot.actions.includes('matchup') ||
      failed()
    )
      throw Error('场次或素材已变化，请重新核对可播版本')
  }
  function status() {
    const { live, holdingCountdown: timer } = get()
    const { media, receipt } = output.status()
    const playing = cue(media)
    const conflict = live.visible && current && !same(live, current)
    const confirmed = output.confirmed((status) => {
      if (pending?.play && status.channels[pending.play]?.state !== 'playing') return false
      if (pending?.required?.some((kind) => status.channels[kind]?.state !== 'playing')) return false
      if (pending?.silent && (status.channels.pause || status.channels.victory)) return false
      if (pending?.stop && status.channels[pending.stop]) return false
      return cue(status) === playing
    })
    if (confirmed) {
      pending = undefined
      confirmedAt = receipt.at
    }
    const template = live.template === 'holding' ? 'break' : live.template
    const old =
      live.visible &&
      current &&
      !conflict &&
      !live.card &&
      Object.hasOwn(names, template) &&
      programFingerprint(live, get().liveMedia) !== current.fingerprints[template]
    const scene = !live.visible
      ? stopped
        ? 'emergency'
        : 'game'
      : conflict || live.card || !current
        ? 'desktop'
        : old
          ? 'old'
          : template
    const channels = playing ? output.channels() : current?.media.channels
    const pause = volume ?? channels?.pause.volume,
      victory = volume ?? channels?.victory.volume
    const locked = !current || !!conflict || failed() || !!broadcast.status().busy
    const reason = !current
      ? '版本已变，请在电脑重新授权'
      : conflict
        ? '另一场正在输出，请用电脑接管'
        : locked
          ? '请在电脑核对当前操作'
          : ''
    return {
      confirmed,
      confirmedAt,
      locked,
      reason,
      scene,
      playing,
      clock: timer,
      muted:
        !!media?.muted ||
        !!(playing && (channels[playing].muted || output.itemMuted(playing, media.channels[playing].id))),
      mediaPending: !!(pending?.play || pending?.required?.length),
      volume: playing ? channels[playing].volume : pause,
      levels: !playing && pause !== victory ? [pause, victory] : undefined,
      waiting: !!pending && Date.now() - pending.at < 2000,
    }
  }
  function state() {
    sync()
    const s = status()
    if (s.locked || !s.confirmed) confirmation = undefined
    return {
      ...s,
      generation,
      fixture: current?.fixture,
      next: next?.fixture,
      confirm: confirmation?.id,
      actions: current?.actions ?? [],
      cues: current?.cues ?? [],
    }
  }
  function adjust(action) {
    const c = get().holdingCountdown
    const seconds = getHoldingRemainingSeconds(c)
    if (action === 'toggle') {
      if (!seconds) return false
      clock({
        action: c.status === 'running' ? 'pause' : c.status === 'paused' ? 'resume' : 'start',
        seconds,
      })
    } else {
      const delta = action === 'plus' ? 60 : -60
      if ((delta < 0 && !seconds) || (delta > 0 && seconds >= 604800)) return false
      if (['idle', 'complete'].includes(c.status))
        clock({ action: 'prepare', seconds: Math.min(604800, Math.max(0, seconds + delta)) })
      else clock({ action: 'adjust', seconds: delta })
    }
    return true
  }
  function perform({ action, generation: seen, value, confirm }) {
    sync()
    if (typeof action !== 'string') return false
    if (action === 'emergency') {
      broadcast.cancelActive('手机紧急停止已取消操作')
      invalidate()
      hide(true)
      stopped = true
      last = '紧急停止'
      pending = { at: Date.now(), silent: true }
      return { generation }
    }
    const s = status()
    if (!current || seen !== generation || s.locked || !s.confirmed) return false
    if (action === 'inspect' && next) {
      confirmation = { id: randomUUID(), until: Date.now() + 30000 }
      return { review: true }
    }
    if (action === 'cancel') {
      confirmation = undefined
      return { review: true }
    }
    if (confirmation && action !== 'next') return false
    let label, play, silent, stop, required
    try {
      if (action === 'next' || current.actions.includes(action)) {
        const cross = action === 'next'
        if (cross && (!next || !confirmation || confirm !== confirmation.id)) return false
        if (!cross && s.scene === action) return false
        const slot = cross ? next : current
        const target = cross ? 'matchup' : action
        const fresh = inspect(slot.studio)
        if (fresh.proofs[target] !== slot.proofs[target] || !fresh.actions.includes(target)) return false
        publish(target, slot.studio)
        const { live } = get()
        if (live.template !== 'bp' || !live.bpPlayback?.audioSuppressed) {
          required = templateChannels(live.template, slot.media).filter(
            (kind) => available(slot.media, kind).length,
          )
        }
        if (cross) {
          current = slot
          next = volume = undefined
          mix('stop')
          silent = true
        }
        stopped = false
        label = cross ? '播出下一场' : names[action]
      } else if (action === 'game') {
        if (s.scene === 'game' && !s.playing) return false
        hide(false)
        mix('game')
        silent = true
        stopped = false
        label = '进入比赛'
      } else if (['toggle', 'minus', 'plus'].includes(action)) {
        if (s.scene !== 'break' || !adjust(action)) return false
        label = '调整中场计时'
      } else if (action === 'volume' && !stopped) {
        if (!Number.isInteger(value) || value < 0 || value > 100) return false
        volume = value
        mix('volume', current.media, volume)
        label = '提示音量 ' + volume + '%'
      } else if (!stopped && ['stop:pause', 'stop:victory'].includes(action)) {
        stop = action.split(':')[1]
        if (!current.cues.includes(stop)) return false
        mix(action)
        label = stop === 'pause' ? '停止暂停曲' : '停止胜利曲'
      } else if (!stopped && current.cues.includes(action)) {
        if (s.playing === action || !inspect(current.studio).cues.includes(action)) return false
        play = action
        mix(play, current.media, volume)
        label = action === 'pause' ? '播放暂停曲' : '播放胜利曲'
      } else return false
    } catch {
      invalidate()
      last = '操作失败，请检查资料、素材及写入权限'
      return false
    }
    invalidate()
    last = label
    pending = { at: Date.now(), play, silent, stop, required }
    return { generation }
  }
  return {
    clear,
    preview,
    state,
    perform,
    disconnect() {
      confirmation = undefined
    },
    grant(revision, scope) {
      const slot = inspect(get().studio)
      validate(slot, revision, scope)
      current = slot
      invalidate()
    },
    next(allow, revision, scope) {
      sync()
      if (!current) throw Error('版本已变化，请重新配对')
      const slot = allow ? following() : undefined
      if (allow) validate(slot, revision, scope)
      next = slot
      invalidate()
    },
    desktop(action) {
      invalidate()
      if (['emergency', 'game', 'stop', 'resume'].includes(action)) pending = undefined
      if (action === 'emergency') stopped = true
      else if (get().live.visible || ['game', 'pause', 'victory', 'resume'].includes(action)) stopped = false
      if (action === 'mixer') volume = undefined
      sync()
    },
  }
}

import { randomUUID } from 'node:crypto'
import { createDefaultState } from '../../src/shared/state.ts'
import { createMediaConfig } from '../../src/media/model.ts'

function program(live) {
  const { visible, template, revision, card, brand, season, dayLabel } = live
  if (!visible) return { visible, template, revision }
  const style = brand && {
    custom: brand.custom,
    accent: brand.accent,
    background: brand.background,
    logo: brand.logo,
  }
  const base = { visible, template, revision, season, brand: style }
  if (card) return { ...base, card, dayLabel, brand: { ...style, [card]: brand[card] } }
  if (template === 'today')
    return {
      ...base,
      todayMatchCount: live.todayMatchCount,
      todayMatches: live.todayMatches.slice(0, live.todayMatchCount),
    }
  if (template === 'holding')
    return {
      ...base,
      brand: { ...style, zero: brand?.zero },
      holding: { ...live.holding, matches: live.holding.matches.slice(0, live.holding.matchCount) },
    }
  if (template === 'bp')
    return { ...base, match: live.match, bpPlayback: live.bpPlayback, bp: { ...live.bp, audio: { tracks: [] } } }
  return { ...base, match: live.match }
}
export function emptyPlayback() {
  const state = createDefaultState()
  return createMediaConfig(state.draft, state.audioCues)
}
export function forTemplate(old, config, template) {
  const next = {
    ...old,
    playlists: { ...old.playlists, bp: [], holding: [] },
    videos: [],
    channels: { ...old.channels },
    fadeInMs: config.fadeInMs,
    fadeOutMs: config.fadeOutMs,
  }
  if (template === 'holding') {
    next.playlists.holding = config.playlists.holding
    next.channels.holding = config.channels.holding
    next.channels.video = config.channels.video
    next.videoGroup = config.videoGroup
    next.holdingSource = config.holdingSource
    next.videos = config.videos
  }
  if (template === 'bp') {
    next.playlists.bp = config.playlists.bp
    next.channels.bp = config.channels.bp
  }
  return next
}
export function forMixer(old, config, action, value) {
  const kind = action.split(':')[1] || value || action
  const selected =
    ['play', 'restart', 'next', 'previous', 'select'].includes(action.split(':')[0]) ||
    Object.hasOwn(config.playlists, action)
  if (selected && Object.hasOwn(config.playlists, kind)) {
    return {
      ...old,
      channels: { ...old.channels, [kind]: config.channels[kind] },
      playlists: { ...old.playlists, [kind]: config.playlists[kind] },
    }
  }
  if (action !== 'configure' && !selected) return old
  const next = {
    ...old,
    channels: config.channels,
    fadeInMs: config.fadeInMs,
    fadeOutMs: config.fadeOutMs,
    holdingSource: config.holdingSource,
  }
  if (selected && kind === 'video') return { ...next, videos: config.videos, videoGroup: config.videoGroup }
  next.playlists = { ...old.playlists }
  for (const key of Object.keys(old.playlists)) {
    const list = config.playlists[key]
    next.playlists[key] = old.playlists[key].map(
      (track) => list.find((item) => item.id === track.id && item.url === track.url) ?? track,
    )
  }
  next.videos = old.videos.map(
    (video) => config.videos.find((item) => item.id === video.id && item.url === video.url) ?? video,
  )
  return next
}

export function outputs(io, get, config) {
  const clients = new Map()
  let signal = 0,
    commandAt = 0
  const air = () => ({ live: program(get().live), clock: get().holdingCountdown, config: config(), signal })
  io.use((socket, next) => next(socket.handshake.auth?.role === 'output' ? undefined : Error('仅接受本机输出页')))
  io.on('connection', (socket) => {
    const client = { receipt: null, media: null }
    clients.set(socket.id, client)
    socket.on('disconnect', () => clients.delete(socket.id))
    socket.emit('air', air())
    socket.on('acknowledged', (info) => {
      if (info?.signal !== signal || !Number.isFinite(info.fps)) return
      const previous = client.receipt
      const delay = previous?.signal === signal ? previous.delay : commandAt ? Date.now() - commandAt : null
      client.receipt = {
        signal,
        delay,
        at: Date.now(),
        fps: info.fps,
        revision: get().live.revision,
        error: String(info.error || '').slice(0, 180),
      }
    })
    socket.on('media:status', (status) => {
      if (status?.channels && typeof status.channels === 'object' && Object.keys(status.channels).length <= 6)
        client.media = status
    })
  })
  return {
    changed() {
      signal++
      commandAt = Date.now()
      io.emit('air', air())
    },
    command(action, value) {
      io.emit('media:command', { id: randomUUID(), action, value })
    },
    status() {
      const primary = clients.values().next().value
      return { signal, connected: clients.size, receipt: primary?.receipt ?? null, media: primary?.media ?? null }
    },
  }
}

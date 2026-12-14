import { validateState, validateStudio } from '../state-format.mjs'
import { isDeepStrictEqual as same } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { activeEvent, importContext } from '../../src/season/model.ts'
import { actionContext, migrate, scene, profile, initProfile } from '../../src/director/model.ts'

import { combine, keyed } from '../../src/shared/reconcile.mjs'
export function createStore({ get, commit, dataDir }) {
  let state = get()
  const folder = path.join(dataDir, 'daily')
  fs.mkdirSync(folder, { recursive: true })
  function backup() {
    const now = new Date()
    const file = path.join(
      folder,
      new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10) + '.json',
    )
    if (fs.existsSync(file)) return
    fs.copyFileSync(path.join(dataDir, 'state.json'), file + '.tmp')
    fs.renameSync(file + '.tmp', file)
    for (const old of fs
      .readdirSync(folder)
      .filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f))
      .sort()
      .slice(0, -30)) {
      const trash = path.join(dataDir, '.trash')
      fs.mkdirSync(trash, { recursive: true })
      fs.renameSync(
        path.join(folder, old),
        path.join(trash, path.basename(file, '.json') + '_' + Date.now() + '_' + old),
      )
    }
  }
  backup()
  if (!state.studio) {
    const studio = migrate(state)
    const { brand } = profile(studio)
    const adapt = (live) => ({ ...live, brand: live.brand ?? brand, eventId: studio.book.activeId })
    const previous = state.previousLive?.revision ? state.previousLive : null
    const migration = {
      studio,
      live: adapt(state.live),
      previousLive: previous ? adapt(previous) : null,
      liveMedia: initProfile(state.live, false).media,
      previousMedia: previous ? initProfile(previous, false).media : null,
      studioRevision: 1,
      history: {},
      schema: 1,
      draft: scene(studio, state.draft, 'matchup'),
    }
    validateState({ ...state, ...migration })
    commit(migration)
  }
  const { studio, draft } = get()
  for (const event of studio.book.events) {
    scene({ ...studio, book: { ...studio.book, activeId: event.id } }, draft, 'matchup')
  }
  const revisions = new Map()
  function remember() {
    const current = get()
    revisions.set(current.studioRevision, current.studio)
    if (revisions.size > 50) revisions.delete(revisions.keys().next().value)
  }
  remember()
  function change(revision, next, resolveAt, importEvent) {
    state = get()
    const base = revisions.get(revision)
    if (!base) throw Object.assign(Error('草稿版本已过期，请重新载入'), { code: 'EXPIRED' })
    if (importEvent !== undefined) {
      const origin = base.book.events.find((event) => event.id === importEvent)
      const current = state.studio.book.events.find((event) => event.id === importEvent)
      if (!origin || !current || importContext(origin, base.library) !== importContext(current, state.studio.library))
        throw Object.assign(Error('赛程或资料已变更，本次没有导入。请重新核对。'), { code: 'RECHECK' })
    }
    const studio = combine(base, next, state.studio, '', resolveAt === state.studioRevision)
    if (same(studio, state.studio)) return
    validateStudio(studio)
    if (base !== state.studio) {
      for (const event of studio.book.events) {
        const initial = base.book.events.find((item) => item.id === event.id)
        const current = state.studio.book.events.find((item) => item.id === event.id)
        if (!initial || !current) continue
        const before = new Map(initial.matches.map((m) => [m.id, m]))
        const after = new Map(current.matches.map((m) => [m.id, m]))
        for (const item of event.matches) {
          const prior = before.get(item.id)
          const latest = after.get(item.id)
          if (!prior || !latest || !item.bp) continue
          const pairing = (m) => [m.teamA, m.teamB, m.bestOf]
          if (
            (!same(prior.bp, latest.bp) && !same(pairing(latest), pairing(item))) ||
            (!same(prior.bp, item.bp) && !same(pairing(prior), pairing(latest)) && !same(item.bp, latest.bp))
          )
            throw Object.assign(Error('对阵或 BP 已变更，请载入最新草稿并重新核对。'), { code: 'EXPIRED' })
        }
      }
    }
    if (
      !keyed(studio.book.events) ||
      !studio.book.events.some((e) => e.id === studio.book.activeId) ||
      !keyed(studio.library.teams) ||
      !keyed(studio.library.maps)
    )
      throw Error('赛事或资料库结构无效')
    const history = { ...state.history }
    for (const event of studio.book.events) {
      if (!keyed(event.matches) || new Set(event.mapIds).size !== 7 || event.mapIds.length !== 7)
        throw Error('场次编号重复或地图池不足七张')
      const previous = state.studio.book.events.find((e) => e.id === event.id)
      if (!previous || same(previous.matches, event.matches)) continue
      const before = new Map(previous.matches.map((m) => [m.id, m]))
      for (const item of event.matches) {
        const old = before.get(item.id)
        if (!old || same(old, item)) continue
        const id = JSON.stringify([event.id, item.id])
        history[id] = [{ at: Date.now(), match: old }, ...(history[id] ?? [])].slice(0, 30)
      }
    }
    backup()
    commit({
      studio,
      history,
      studioRevision: state.studioRevision + 1,
      draft: scene(studio, state.draft, 'matchup'),
    })
    remember()
  }
  function versions() {
    const event = activeEvent(get().studio.book)
    return get().history[JSON.stringify([event.id, event.currentId])] ?? []
  }
  function unchangedCue(revision, action) {
    const before = revisions.get(revision)
    if (!before) return false
    const previous = actionContext(before, action)
    return previous !== before && same(previous, actionContext(get().studio, action))
  }
  return { change, versions, unchangedCue }
}

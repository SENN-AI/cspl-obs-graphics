import { afterEach, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { version } from '../package.json'
import { defaults, preferences } from '../desktop/settings'
import { copyLibrary, separate } from '../desktop/storage'
import { createReadyState } from './fixtures'
import { isAppearance, mergeSettings, normalizeAppearance } from '../src/shared/desktop'
import { combine, combineStudio } from '../src/shared/reconcile.mjs'
import { contentFingerprint } from '../src/shared/draft-content.mjs'
import { activeEvent, nextMatchId, schedulePage } from '../src/season/model'
import { actionContext, appendUploads, matchProfile, migrate, scene } from '../src/director/model'
import { canRestore, readState } from '../server/state-format.mjs'
import { emptyPlayback, forMixer, forTemplate } from '../server/director/air.mjs'

const scratch: string[] = []
it('登录启动与快捷键分别合并，交换急停绑定时不从其他窗口拼接键位', () => {
  const base = { enabled: true, startAtLogin: false, external: false, keys: { emergency: 'A', victory: 'B' } }
  const current = { ...base, keys: { emergency: 'B', victory: 'A' }, external: true }
  const edit = { ...base, startAtLogin: true }
  expect(mergeSettings(base, edit, current)).toEqual({ conflict: false, value: { ...current, startAtLogin: true } })
  expect(mergeSettings(base, { ...edit, enabled: false }, current).conflict).toBe(true)
  expect(mergeSettings(base, { ...edit, keys: { emergency: 'C', victory: 'B' } }, current).conflict).toBe(true)
  expect(mergeSettings(base, { ...edit, keys: current.keys }, current).conflict).toBe(false)
})
async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), 'cspl-director-'))
  scratch.push(dir)
  const source = path.join(dir, 'legacy')
  const file = path.join(source, 'data/state.json')
  const dest = path.join(dir, 'copy')
  await mkdir(path.join(source, 'data/assets'), { recursive: true })
  await mkdir(path.join(source, 'exports'))
  return { dir, source, dest, file }
}
afterEach(async () => {
  for (const dir of scratch.splice(0)) {
    if (path.dirname(dir) !== path.resolve(tmpdir()) || !path.basename(dir).startsWith('cspl-director-'))
      throw Error('验收目录无效')
    await rm(dir, { recursive: true })
  }
})
it.each([
  ['dark', 'dark'],
  ['light', 'light'],
  ['titanium', 'dark'],
  ['jade', 'dark'],
  ['swiss', 'light'],
  [undefined, 'dark'],
  ['unknown', 'dark'],
])('外观 %s 读入时归一为 %s，写入只接受新版枚举', (input, expected) => {
  expect(normalizeAppearance(input)).toBe(expected)
  expect(isAppearance(input)).toBe(input === 'dark' || input === 'light')
})
it.each([
  ['jade', 'dark'],
  ['titanium', 'dark'],
  ['swiss', 'light'],
  ['bad', 'dark'],
])('加载旧外观 %s 后直接读取 %s，查询设置不改写原文件', async (appearance, expected) => {
  const { dir, source } = await setup()
  const file = path.join(dir, 'machine.json')
  const original = JSON.stringify({ appearance }, null, 2)
  await writeFile(file, original)
  const prefs = preferences(dir, source, [], version)
  expect(prefs.currentAppearance()).toBe(expected)
  expect(prefs.info().appearance).toBe(expected)
  expect(await readFile(file, 'utf8')).toBe(original)
})
it('取窗口底色时不重读配置，也不要求资料库已就绪', async () => {
  const { dir, dest } = await setup()
  const file = path.join(dir, 'machine.json')
  await writeFile(file, JSON.stringify({ appearance: 'swiss' }))
  const prefs = preferences(dir, dest, [], version)
  await writeFile(file, JSON.stringify({ appearance: 'dark' }))
  expect(prefs.currentAppearance()).toBe('light')
})
async function unexpectedPrompt(): Promise<never> {
  throw Error('保存本机设置不应弹出确认框')
}
it.each(['jade', 'titanium', 'swiss', 'unknown'])('拒写外观 %s，保留内存和磁盘设置', async (appearance) => {
  const { dir, source } = await setup()
  const file = path.join(dir, 'machine.json')
  const original = JSON.stringify({ appearance: 'swiss' })
  await writeFile(file, original)
  const prefs = preferences(dir, source, [], version)
  await expect(prefs.command('appearance', appearance, unexpectedPrompt)).rejects.toThrow('未知的界面外观')
  expect(prefs.currentAppearance()).toBe('light')
  expect(await readFile(file, 'utf8')).toBe(original)
})
it('首次启动默认暗黑，切换浅白后内存、设置和重启读取一致', async () => {
  const { dir, source } = await setup()
  const file = path.join(dir, 'machine.json')
  const prefs = preferences(dir, source, [], version)
  expect(prefs.currentAppearance()).toBe('dark')
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(prefs.command('appearance', 'light', unexpectedPrompt)).resolves.toBe('light')
  expect(prefs.currentAppearance()).toBe('light')
  expect(prefs.info().appearance).toBe('light')
  expect(JSON.parse(await readFile(file, 'utf8')).appearance).toBe('light')
  expect(preferences(dir, source, [], version).currentAppearance()).toBe('light')
})
it('用户保存其他本机设置时一并写回归一后的外观', async () => {
  const { dir, source } = await setup()
  const file = path.join(dir, 'machine.json')
  await writeFile(file, JSON.stringify({ appearance: 'swiss' }))
  const prefs = preferences(dir, source, [], version)
  const edit = { ...defaults, startAtLogin: true }
  await prefs.command('settings', { base: defaults, edit }, unexpectedPrompt)
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ appearance: 'light', startAtLogin: true })
})
it('复制、读取和校验旧库不改原文，导出文件随迁，损坏引用可识别', async () => {
  const { source, dest, file } = await setup()
  const state = createReadyState()
  state.draft.match.teamA.logo = '/assets/missing.png'
  const text = '\uFEFF' + JSON.stringify(state)
  await writeFile(file, text)
  await writeFile(path.join(source, 'exports/image.png'), Buffer.from([1, 2, 3]))
  const copy = await copyLibrary(source, dest)
  expect(copy.missing).toEqual(1)
  expect(await readFile(file, 'utf8')).toEqual(text)
  expect(readState(await readFile(path.join(dest, 'data/state.json'), 'utf8'))).toEqual(state)
  expect(await readFile(path.join(dest, 'exports/image.png'))).toEqual(Buffer.from([1, 2, 3]))
  await expect(copyLibrary(source, dest)).rejects.toThrow()
  await expect(copyLibrary(source, path.join(source, 'nested'))).rejects.toThrow()
  expect(() => separate(source, path.dirname(source))).toThrow()
})
it.each(['schema', 'live', 'file', 'path'])('不启用无效库 %s', async (kind) => {
  const { source, dest, file } = await setup()
  const data = createReadyState()
  if (kind === 'live') Object.assign(data, { live: {} })
  if (kind === 'schema') Object.assign(data, { studio: {}, schema: 99 })
  if (kind === 'file') await writeFile(path.join(source, 'data/assets/not-media.txt'), 'not media')
  if (kind === 'path') data.draft.match.teamA.logo = '/assets/../file.png'
  const original = JSON.stringify(data)
  await writeFile(file, original)
  await expect(copyLibrary(source, dest)).rejects.toThrow()
  await expect(readFile(path.join(dest, 'data/state.json'))).rejects.toThrow()
  expect(await readFile(file, 'utf8')).toBe(original)
})
it('保留四场旧草稿及原展示数量，延期和取消自动跳过', () => {
  const data = createReadyState()
  data.draft.todayMatchCount = 1
  const { book } = migrate(data)
  const event = activeEvent(book)
  expect(event.matches).toHaveLength(4)
  expect(schedulePage(event).matches).toHaveLength(1)
  event.matches[1].disposition = 'cancelled'
  event.matches[2].disposition = 'deferred'
  expect(nextMatchId(book)).toBe(event.matches[3].id)
})
it('撤销只反向应用自己的字段，保留另一窗口的变更，同字段冲突显式解决', () => {
  const a = [
    { id: 'A', name: 'a', stage: '1' },
    { id: 'B', name: 'b', stage: '1' },
  ]
  const b = structuredClone(a),
    c = structuredClone(a)
  b[0].stage = '2'
  c[0].name = 'other'
  c[1].stage = '3'
  const current = combine(a, b, c)
  expect(current[0]).toMatchObject({ stage: '2', name: 'other' })
  expect(combine(b, a, current)).toEqual(c)
  c[0].stage = '4'
  expect(() => combine(a, b, c)).toThrow()
  expect(combine(a, b, c, '', true)).toEqual(current)
})
it('提示曲只核对场次、实际曲目与动作，画面和跨场宏仍核对准备内容', () => {
  const original = migrate(createReadyState())
  const next = structuredClone(original)
  const event = activeEvent(next.book)
  event.matches[1].note = '另一场修改'
  const same = (action: string) =>
    JSON.stringify(actionContext(original, action)) === JSON.stringify(actionContext(next, action))
  expect(same('pause')).toBe(true)
  expect(same('victory')).toBe(true)
  expect(same('matchup')).toBe(false)
  const current = event.matches.find((m) => m.id === event.currentId)!
  const priorName = current.teamA.name
  current.teamA.name = '临时替补队'
  expect(same('pause')).toBe(false)
  current.teamA.name = priorName
  const actions = matchProfile(next).actions
  actions.push({ id: 'pause', label: '切场', steps: [{ kind: 'local', action: 'show', delayMs: 0 }] })
  expect(same('pause')).toBe(false)
  matchProfile(original).actions.push(structuredClone(actions[0]))
  expect(same('pause')).toBe(false)
  matchProfile(next).media.channels.victory.muted = !matchProfile(original).media.channels.victory.muted
  expect(same('victory')).toBe(false)
  event.currentId = event.matches[1].id
  expect(same('resume')).toBe(false)
})
it('恢复旧版本时检查实际模板的赛程和地图，损坏的上一版不影响可用的当前画面', () => {
  const live = { ...createReadyState().live, revision: 2, template: 'today' }
  expect(canRestore(live)).toBe(true)
  expect(canRestore({ ...live, todayMatches: undefined })).toBe(false)
  expect(canRestore({ ...live, todayMatches: [null, ...live.todayMatches.slice(1)] })).toBe(false)
  expect(canRestore({ ...live, template: 'bp', bp: { ...live.bp, maps: [] } })).toBe(false)
  expect(canRestore({ ...live, template: 'matchup', todayMatches: undefined })).toBe(true)
})
it('本场对阵和 BP 结束画面只恢复可渲染且赛制有效的对阵', () => {
  const data = createReadyState()
  for (const template of ['matchup', 'bp'] as const) {
    const live = { ...data.live, revision: 2, template }
    expect(canRestore(live)).toBe(true)
    for (const bestOf of [undefined, null, {}, 'BO2']) {
      const damaged = { ...live, match: { ...live.match, bestOf } }
      expect(canRestore(damaged)).toBe(false)
      expect(() => readState(JSON.stringify({ ...data, live: damaged }))).toThrow(/已同步画面/)
    }
    expect(canRestore({ ...live, temporary: true, match: { ...live.match, time: '' } })).toBe(true)
  }
  const bp = { ...data.live, revision: 3, template: 'bp' }
  expect(canRestore({ ...bp, bp: { ...bp.bp, mode: 'BO5' } })).toBe(false)
  expect(canRestore({ ...bp, bp: { ...bp.bp, sideChoices: {} } })).toBe(false)
})
it('冲突时整项核对自定义动作，不能拼接另一窗口的新名称或新步骤', () => {
  const base = migrate(createReadyState())
  matchProfile(base).actions = [{ id: 'custom:cue', label: '提示', steps: [{ kind: 'local', action: 'victory', delayMs: 0 }] }]
  const edit = structuredClone(base)
  const latest = structuredClone(base)
  matchProfile(edit).actions[0].label = '胜利曲'
  matchProfile(latest).actions[0].steps = [{ kind: 'local', action: 'stop', delayMs: 0 }]
  expect(() => combineStudio(base, edit, latest)).toThrow(/同一字段/)
  expect(matchProfile(combineStudio(base, edit, latest, true)).actions).toEqual(matchProfile(edit).actions)
  expect(matchProfile(combineStudio(base, base, latest)).actions).toEqual(matchProfile(latest).actions)
})
it('撤销清除 BP 不会把原 BP 挂到新对手、赛制或图池，无关备注仍保留', () => {
  const original = migrate(createReadyState())
  const cleared = structuredClone(original)
  delete activeEvent(cleared.book).matches[0].bp
  const latest = structuredClone(cleared)
  const event = activeEvent(latest.book)
  event.matches[0].note = '另一窗口修改'
  const undo = () => combineStudio(cleared, original, latest)
  expect(activeEvent(undo().book).matches[0]).toMatchObject({ note: '另一窗口修改', bp: activeEvent(original.book).matches[0].bp })
  event.matches[0].bestOf = 'BO5'
  expect(undo).toThrow(/重新导入/)
  event.matches[0].bestOf = activeEvent(original.book).matches[0].bestOf
  event.mapIds.reverse()
  expect(undo).toThrow(/重新导入/)
  event.mapIds.reverse()
  event.matches[0].teamB.name = '替补队'
  expect(undo).toThrow(/重新导入/)
  expect(() => combineStudio(cleared, latest, original)).toThrow(/重新导入/)
})
it('赛事与单场音乐可分开使用，切换画面不顶掉提示音', () => {
  const data = createReadyState()
  const studio = migrate(data)
  const event = activeEvent(studio.book)
  const media = structuredClone(matchProfile(studio).media)
  media.playlists.pause = [{ name: '暂停', id: 'a', url: '/assets/a.wav' }]
  event.matches[0].customMedia = media
  const before = forMixer(emptyPlayback(), matchProfile(studio).media, 'pause')
  event.currentId = event.matches[1].id
  const config = matchProfile(studio).media
  expect(config.playlists.pause).toEqual([])
  expect(forTemplate(before, config, 'holding').playlists.pause).toEqual(media.playlists.pause)
})
it('赛事阶段影响片头去重，播出名称和备用标识进入输出，内部备注不进入', () => {
  const data = createReadyState()
  const studio = migrate(data)
  const first = activeEvent(studio.book).matches[0]
  first.note = 'private-note'
  first.teamA.libraryId = 'A'
  studio.library.teams.push({
    id: 'A',
    name: '队伍',
    displayName: '播出名',
    shortName: '简称',
    logo: '',
    alternate: '/assets/a.png',
  })
  const before = scene(studio, data.draft, 'opening')
  expect(before.match.teamA).toMatchObject({ name: '播出名', shortName: '简称', logo: '/assets/a.png' })
  expect(JSON.stringify(before)).not.toContain('private-note')
  first.stage = '决赛'
  expect(contentFingerprint(before)).not.toBe(contentFingerprint(scene(studio, data.draft, 'opening')))
})

it('准备另一赛事时播放暂停音乐，保持在播视频的静音与音量', () => {
  const playing = emptyPlayback()
  playing.holdingSource = 'silent'
  playing.channels.video.volume = 15
  const upcoming = emptyPlayback()
  upcoming.holdingSource = 'video'
  upcoming.playlists.pause = [{ name: '第二赛季', id: '2', url: '/assets/second.wav' }]
  const next = forMixer(playing, upcoming, 'pause')
  expect(next.holdingSource).toBe('silent')
  expect(next.channels.video.volume).toBe(15)
  expect(next.playlists.pause[0].name).toBe('第二赛季')
})
it('没有中场配置的新版资料不可启用', () => {
  const data = createReadyState()
  const studio = migrate(data)
  const saved = { ...data, studio, studioRevision: 1, history: {}, schema: 1 }
  expect(readState(JSON.stringify(saved)).schema).toBe(1)
  const invalid = JSON.parse(JSON.stringify(saved))
  delete invalid.studio.book.events[0].profile.holding
  expect(() => readState(JSON.stringify(invalid))).toThrow()
})

it('跨赛事调整暂停音量只动一个参数，不改在播视频、暂停静音和其他音轨', () => {
  const live = emptyPlayback()
  live.channels.pause.muted = true
  live.channels.video.volume = 15
  live.holdingSource = 'silent'
  const upcoming = emptyPlayback()
  upcoming.holdingSource = 'video'
  upcoming.channels.pause.volume = 31
  upcoming.fadeInMs = 0
  const expected = structuredClone(live)
  expected.channels.pause.volume = 31
  expect(forMixer(live, upcoming, 'configure', 'pause.volume')).toEqual(expected)
  expect(forMixer(live, upcoming, 'configure', 'holdingSource')).toEqual({ ...live, holdingSource: 'video' })
  expect(forMixer(live, upcoming, 'configure', 'pause.muted')).toEqual({
    ...live,
    channels: { ...live.channels, pause: { ...live.channels.pause, muted: false } },
  })
  expect(forMixer(live, upcoming, 'configure')).toEqual(live)
  expect(forMixer(live, upcoming, 'play:video', 'test').channels.pause).toEqual(live.channels.pause)
  expect(forMixer(live, upcoming, 'play:video', 'test').holdingSource).toBe('silent')
})
it.each([
  'announcements',
  'sponsors',
  'matches',
  'videos',
  'media',
  'channels',
  'customSponsors',
  'sponsorSlots',
  'timeLabel',
  'emptyOverride',
  'badLogo',
  'customTime',
  'brand',
  'published',
])('拒绝切换到含损坏子项的资料库 %s', async (field) => {
  const { source, dest, file } = await setup()
  const data = createReadyState()
  const studio = migrate(data)
  const saved = JSON.parse(JSON.stringify({ ...data, studio, studioRevision: 1, history: {}, schema: 1 }))
  const event = saved.studio.book.events[0]
  const { holding, media } = event.profile
  if (field === 'media') media.playlists.pause = [null]
  else if (field === 'channels') delete media.channels.video
  else if (field === 'customSponsors') event.matches[0].customSponsors = [null]
  else if (field === 'sponsorSlots') holding.sponsors = []
  else if (field === 'timeLabel') holding.matches[0].timeLabel = {}
  else if (field === 'emptyOverride') event.matches[0].customSponsors = []
  else if (field === 'badLogo') holding.matches[0].teamA.logo = null
  else if (field === 'customTime') event.matches[0].time = {}
  else if (field === 'brand') event.profile.brand.zero = {}
  else if (field === 'published') saved.live.holding.sponsors[0].logo = null
  else holding[field][0] = null
  await writeFile(file, JSON.stringify(saved))
  await expect(copyLibrary(source, dest)).rejects.toThrow()
  await expect(readFile(path.join(dest, 'data/state.json'))).rejects.toThrow()
})

it('上传跨越换场时写回原单场，保留另一窗口更新，原场删除后素材仍可复用', () => {
  const initial = migrate(createReadyState())
  const event = activeEvent(initial.book)
  event.currentId = event.matches[0].id
  event.matches[0].customMedia = structuredClone(matchProfile(initial).media)
  const latest = structuredClone(initial)
  const target = activeEvent(latest.book)
  target.currentId = target.matches[1].id
  target.matches[0].stage = '新阶段'
  const added = [{ id: 'new', url: '/assets/new.mp3', name: '新歌' }]
  const next = appendUploads(initial, latest, 'pause', added)
  expect(activeEvent(next.book).matches[0]).toMatchObject({
    stage: '新阶段',
    customMedia: { playlists: { pause: added } },
  })
  expect(matchProfile(next).media.playlists.pause).toEqual([])
  target.matches.shift()
  const missing = appendUploads(initial, latest, 'pause', added)
  expect(missing.catalog).toContainEqual(added[0])
  expect(matchProfile(missing).media.playlists.pause).toEqual([])
})

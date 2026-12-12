import { afterEach, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { copyLibrary, separate } from '../desktop/storage'
import { createReadyState } from './fixtures'
import { combine } from '../src/shared/reconcile.mjs'
import { contentFingerprint } from '../src/shared/draft-content.mjs'
import { activeEvent, nextMatchId, schedulePage } from '../src/season/model'
import { matchProfile, migrate, scene } from '../src/director/model'
import { readState } from '../server/state-format.mjs'
import { emptyPlayback, forMixer, forTemplate } from '../server/director/air.mjs'

const scratch: string[] = []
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

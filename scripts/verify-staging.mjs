import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fixture, seed, launch, until } from './desktop-harness.mjs'

export async function verifyStaging(port, exe) {
  const root = await fixture()
  await seed(root)
  const file = path.join(root, 'data/state.json')
  const old = JSON.parse(await readFile(file, 'utf8'))
  old.previousLive = { ...old.live, revision: 4, template: 'matchup', card: 'opening' }
  delete old.previousLive.brand
  await writeFile(file, JSON.stringify(old))
  const a = await launch(root, port, exe)
  const { w, action, call, raw, monitor, log } = a
  const click = (name) => w.getByRole('button', { name, exact: true }).click()
  try {
    const initial = await call('studio')
    assert.equal(initial.previous, undefined)
    assert.equal((await raw('action', { action: 'restore', payload: { expected: 4 } })).status, 422)
    assert.deepEqual((await monitor()).live, initial.live)
    const event = initial.studio.book.events[0]
    event.profile.actions.push({
      id: 'opening', label: '开场', steps: ['opening', 'show'].map((action) => ({ kind: 'local', action, delayMs: 0 })),
    })
    for (const item of event.matches.slice(0, 2)) {
      item.customMedia = structuredClone(event.profile.media)
      item.customMedia.playlists.pause[0].id = 'music-' + item.id
    }
    await call('studio', { revision: initial.revision, studio: initial.studio }, 'PUT')
    await action('opening', { hidden: true })
    const hidden = await monitor()
    assert.equal(hidden.live.card, 'opening')
    assert(!hidden.live.visible)
    await action('opening')
    assert((await monitor()).live.visible)
    await w.locator('.panic').click()
    await until(async () => !(await monitor()).live.visible, '急停隐藏开场')
    await click('赛事管理')
    await click('清除 BP')
    await click('确认清除')
    const first = (s) => s.studio.book.events[0].matches[0]
    await until(async () => !first(await call('studio')).bp, '保存清除 BP')
    const edited = await call('studio')
    first(edited).teamB = { name: 'Charlie', id: 'temporary-charlie' }
    await call('studio', { revision: edited.revision, studio: edited.studio }, 'PUT')
    await w.locator('.panic').click()
    await w.locator('.ss-editor h2').filter({ hasText: 'Charlie' }).waitFor()
    await click('撤销编辑')
    await w.getByText(/无法撤销。请重新核对 BP/).waitFor()
    assert(!first(await call('studio')).bp)
    const allowed = Promise.withResolvers()
    let held
    const pauseSave = (route) => {
      if (held || route.request().method() !== 'PUT') return route.continue()
      held = allowed.promise.then(() => route.continue())
      return held
    }
    await w.route('**/api/studio', pauseSave)
    try {
      await w.getByLabel('内部备注', { exact: true }).fill('准备期间的本机备注')
      await click('直播台')
      await click('混音器')
      await click('暂停播放')
      await until(() => !!held, '混音器等待草稿保存')
      const next = await call('studio')
      const other = next.studio.book.events[0]
      other.currentId = other.matches[1].id
      await call('studio', { revision: next.revision, studio: next.studio }, 'PUT')
    } finally {
      allowed.resolve()
      await held
      await w.unroute('**/api/studio', pauseSave)
    }
    await w.locator('.inline-message').filter({ hasText: '准备内容已改变' }).waitFor()
    assert.equal(first(await call('studio')).note, '准备期间的本机备注')
    assert(!(await monitor()).live.visible)
    assert(!a.errors.length)
    await log('staging', { hiddenSync: true, noStaleMixer: true, bpGuard: true, cardGuard: true })
  } finally {
    await a.close()
  }
}

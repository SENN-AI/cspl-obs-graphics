import assert from 'node:assert/strict'
import { fixture, seed, launch, until } from './desktop-harness.mjs'

export async function verifyRecovery(port, exe) {
  const root = await fixture()
  await seed(root)
  const a = await launch(root, port, exe)
  const { w, action, call, raw, monitor, log } = a
  const click = (name) => w.getByRole('button', { name, exact: true }).click()
  const save = ({ revision, studio }) => call('studio', { revision, studio }, 'PUT')
  const switchEvent = async (id) => {
    const next = await call('studio')
    next.studio.book.activeId = id
    await save(next)
    await w.locator('.inline-message').filter({ hasText: '另一个窗口切换了赛事' }).waitFor()
  }
  try {
    const output = await a.openOutput()
    const initial = await call('studio')
    const event = initial.studio.book.events[0]
    const other = { ...structuredClone(event), id: 'alternate', name: '另一赛事', matches: [], currentId: '' }
    initial.studio.book.events.push(other)
    event.profile.actions = [{ id: 'game', label: '进入比赛', steps: [{ kind: 'local', action: 'victory', delayMs: 0 }] }]
    await save(initial)
    await action('bp', { hidden: true })
    await action('opening')
    const previous = await monitor()
    assert.match(previous.previousLabel, /静态显示七张地图，不播放 BP 音乐/)
    await action('restore', { expected: previous.previous })
    const restored = await a.ack('恢复隐藏的 BP')
    assert(restored.live.visible && restored.live.bpPlayback.audioSuppressed && !restored.live.bpPlayback.playing)
    await until(async () => (await output.locator('.bp-card.is-revealed').count()) === 7, '恢复完整七图')
    const mapped = await raw('action', { action: 'game' })
    assert.equal(mapped.status, 409)
    assert(mapped.data.warnings.some((line) => /进入比赛.*播放胜利曲/.test(line)))
    await w.locator('.pinned').getByRole('button', { name: '进入比赛' }).click()
    const prompt = w.getByRole('alertdialog')
    await prompt.getByText(/进入比赛.*播放胜利曲/).waitFor()
    await prompt.getByRole('button', { name: '取消' }).click()
    await prompt.waitFor({ state: 'hidden' })
    assert.deepEqual((await monitor()).live, restored.live)
    assert(!(await monitor()).media?.channels.victory)
    await click('设置')
    await w.getByLabel('全局快捷键', { exact: true }).click()
    await switchEvent(other.id)
    const epoch = (await monitor()).epoch
    await w.locator('.transport .panic').click()
    await until(async () => (await monitor()).epoch > epoch, '保留编辑器时仍可急停')
    assert(!(await monitor()).live.visible)
    const linked = w.getByLabel('启用联动')
    await linked.check()
    await until(async () => (await call('studio')).studio.obs.enabled, '已保存联动设置')
    const settled = w.locator('.save-label[data-saving=false]')
    await settled.waitFor()
    await click('撤销编辑')
    await until(async () => !(await call('studio')).studio.obs.enabled, '已撤销服务端联动设置')
    await settled.waitFor()
    assert(!(await linked.isChecked()))
    const changed = await call('studio')
    assert.equal(changed.studio.book.activeId, other.id)
    await click('放弃更改')
    changed.studio.book.activeId = event.id
    await save(changed)
    await click('赛事管理')
    await w.locator('.transport .panic').click()
    const selected = w.getByLabel('赛事与赛季')
    await until(async () => (await selected.inputValue()) === event.id, '回到原赛事')
    const note = async () => (await call('studio')).studio.book.events[0].matches[0].note
    await w.getByLabel('内部备注', { exact: true }).fill('撤销后继续合并')
    await until(async () => (await note()) === '撤销后继续合并', '已保存备注')
    await click('导入赛程')
    const text = '2026-12-12 19:00 星火 vs 北辰 BO3'
    const field = w.locator('.ss-split textarea')
    await field.fill(text)
    await switchEvent(other.id)
    await click('撤销编辑')
    await until(async () => (await note()) === event.matches[0].note, '仅撤销原赛事备注')
    await w.locator('.save-label[data-saving=false] .schedule-pending').waitFor()
    assert.equal(await field.inputValue(), text)
    await click('重新核对')
    await click('合并 1 场')
    await field.waitFor({ state: 'detached' })
    const merged = await call('studio')
    assert.equal(merged.studio.book.activeId, other.id)
    assert.equal(merged.studio.book.events[1].matches.length, 0)
    assert.equal(merged.studio.book.events[0].matches.length, event.matches.length + 1)
    assert.equal(merged.studio.book.events[0].matches[0].note, event.matches[0].note)
    delete merged.studio.book.events[0].matches[0].bp
    merged.studio.book.activeId = event.id
    await save(merged)
    await w.locator('.transport .panic').click()
    const first = w.getByRole('tab', { name: /Alpha 0 vs Bravo 0/ })
    await first.click()
    const pending = '尚未处理的 BP'
    await w.getByLabel('本场 BP 文本').fill(pending)
    const removed = await call('studio')
    removed.studio.book.events[0].matches.shift()
    removed.studio.book.events[0].currentId = ''
    await save(removed)
    await w.locator('.transport .panic').click()
    await first.waitFor({ state: 'detached' })
    const retained = w.getByLabel('保留的 BP 文本')
    assert.equal(await retained.inputValue(), pending)
    assert(await retained.evaluate((field) => field.readOnly))
    await click('放弃输入')
    await click('取消')
    assert.equal(await retained.inputValue(), pending)
    await click('放弃输入')
    await click('确认放弃')
    await retained.waitFor({ state: 'detached' })
    assert(!(await monitor()).live.visible)
    await log('recovery', { staticBp: true, remappedAudio: true, undo: true, continuedMerge: true, inlineBp: true })
  } catch (error) {
    console.error('恢复流程验收失败', error)
    throw error
  } finally {
    await a.close()
  }
}

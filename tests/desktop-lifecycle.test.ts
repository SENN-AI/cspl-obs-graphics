import { expect, it } from 'vitest'
import { cleanupOnFailure, withCleanup } from '../scripts/desktop-lifecycle.mjs'

it('验收成功后等待清理，清理失败仍上报', async () => {
  const order: string[] = []
  await withCleanup(async () => order.push('完成'), async () => order.push('清理'))
  expect(order).toEqual(['完成', '清理'])
  await expect(withCleanup(() => Promise.resolve(), () => Promise.reject(false))).rejects.toBe(false)
})

it.each([undefined, null, false, 0, '', new Error('首错')])('保留原始拒绝值 %s 和后续退出异常', async (first) => {
  let cleaned = false
  const reject = () => Promise.reject(first)
  await expect(withCleanup(reject, async () => { cleaned = true })).rejects.toBe(first)
  expect(cleaned).toBe(true)
  const last = new Error('退出失败')
  const result = withCleanup(reject, () => Promise.reject(last))
  await expect(result).rejects.toBeInstanceOf(AggregateError)
  await expect(result).rejects.toMatchObject({ cause: first, errors: [first, last] })
})

it('首窗失败且应用退出失败时保留两个原始异常', async () => {
  const first = new Error('首个窗口未就绪')
  const closing = new Error('正常退出超时')
  await expect(cleanupOnFailure(() => Promise.reject(first), () => Promise.reject(closing)))
    .rejects.toMatchObject({ cause: first, errors: [first, closing] })
})

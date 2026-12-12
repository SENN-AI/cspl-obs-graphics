const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
export const keyed = (items) =>
  Array.isArray(items) &&
  items.every((i) => typeof i?.id === 'string') &&
  new Set(items.map((i) => i.id)).size === items.length
const map = (items) => Object.fromEntries(items.map((i) => [i.id, i]))
const conflict = (field) => Object.assign(Error('同一字段已被其他窗口修改 ' + field), { code: 'CONFLICT' })
export function combine(base, edit, latest, field = '', preferEdit = false) {
  if (same(base, edit) || same(edit, latest)) return latest
  if (same(base, latest)) return edit
  if ([base, edit, latest].every(keyed)) {
    const merged = combine(map(base), map(edit), map(latest), field, preferEdit)
    const ids = (items) => items.map((i) => i.id)
    const sets = [base, edit, latest].map((items) => new Set(ids(items)))
    const [initial, local, remote] = [base, edit, latest].map((items) =>
      ids(items).filter((id) => sets.every((set) => set.has(id))),
    )
    const moved = !same(initial, local)
    if (!preferEdit && moved && !same(initial, remote) && !same(local, remote)) throw conflict(field)
    const order = moved ? [...ids(edit), ...ids(latest)] : [...ids(latest), ...ids(edit)]
    return [...new Set(order)].filter((id) => Object.hasOwn(merged, id)).map((id) => merged[id])
  }
  if ([base, edit, latest].every((o) => o && typeof o === 'object' && !Array.isArray(o))) {
    const result = {}
    for (const k of new Set([...Object.keys(base), ...Object.keys(edit), ...Object.keys(latest)])) {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) throw Error('无效字段')
      const value = combine(base[k], edit[k], latest[k], field + '/' + k, preferEdit)
      if (value !== undefined) result[k] = value
    }
    return result
  }
  if (preferEdit) return edit
  throw conflict(field)
}

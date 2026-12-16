import { useState, useRef, useLayoutEffect } from 'react'
import { combine } from '../shared/reconcile.mjs'
import { Upload, Trash2 } from 'lucide-react'
import { activeEvent, updateEvent, setMatch } from '../season/model'
import { MediaPanel, type MediaPanelProps } from '../media'
import { type LibraryTeam, type LibraryMap } from '../shared/state'
import { type Snapshot, matchProfile, type Profile } from './model'
import { upload, type Control } from './control'
import { ThemeColor } from './Dialogs'

type Props = { s: Snapshot; c: Control; patch: (p: Partial<Profile>) => void }
function ImageField({
  label,
  value,
  onChange,
  c,
}: {
  label: string
  value: string
  onChange: (url: string) => void
  c: Control
}) {
  const [busy, setBusy] = useState(false)
  const current = useRef<typeof onChange | null>(onChange)
  const latestValue = useRef(value)
  useLayoutEffect(() => {
    latestValue.current = value
    current.current = onChange
    return () => {
      current.current = null
    }
  }, [onChange, value])
  return (
    <label className="asset-pick">
      {value ? <img alt="" src={value} /> : <Upload />}
      {busy ? '正在上传' + label + '…' : label}
      <input
        disabled={busy}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          e.currentTarget.value = ''
          setBusy(true)
          try {
            const url = await upload(file)
            if (!current.current || value !== latestValue.current) {
              c.notify(label + '已上传，但目标已变更，未替换图片')
              return
            }
            current.current(url)
          } catch (error) {
            c.notify(String(error))
          } finally {
            setBusy(false)
          }
        }}
      />
    </label>
  )
}
type Asset = (LibraryTeam | LibraryMap) & {
  aliases?: string[]
  shortName?: string
  displayName?: string
  alternate?: string
}
export function Library({ s, c, mixer }: Props & { mixer: MediaPanelProps }) {
  const [type, choose] = useState<'teams' | 'maps' | 'tracks'>('teams')
  const [q, filter] = useState('')
  const [draft, edit] = useState<Asset>()
  const [creating, setCreating] = useState(false)
  const opened = useRef<Asset | undefined>(undefined)
  const unsaved = !!draft && JSON.stringify(draft) !== JSON.stringify(opened.current)
  const { studio } = s
  const list: Asset[] = type === 'tracks' ? [] : studio.library[type]
  const query = q.trim().toLocaleLowerCase()
  const matches = list.filter((item) =>
    [item.name, ...(item.aliases ?? []), item.shortName, item.displayName].some((v) =>
      v?.toLocaleLowerCase().includes(query),
    ),
  )
  const save = async (item: Asset, remove = false) => {
    if (remove && draft) return c.notify('请先保存或取消正在编辑的资料')
    if (document.querySelector('.editor input[type=file]:disabled'))
      return c.notify('图片仍在上传，完成后再保存')
    const original = opened.current
    if (!remove && !creating && original?.id === item.id) {
      const latest = list.find((t) => t.id === item.id)
      if (!latest) return c.notify('这项资料已被移除，请重新选择')
      try {
        item = combine(original, item, latest)
      } catch {
        return c.notify('同一项资料已被修改，请核对后重新编辑')
      }
    }
    const name = item.name.trim()
    if (!name) return c.notify('请先填写名称')
    const normalize = (v: string) => v.trim().toLocaleLowerCase()
    const names = (t: Asset) => [t.name, ...(t.aliases ?? [])].map(normalize)
    if (!remove && list.some((a) => a.id !== item.id && names(a).some((n) => names(item).includes(n))))
      return c.notify('名称或别名与已有资料重复')
    if (remove && studio.book.events.some((e) => e.mapIds.includes(item.id) || e.teamIds.includes(item.id)))
      return c.notify('仍在赛事名单或七图池内，请先在赛事设置调整')
    if (
      remove &&
      !(await c.confirmEdit({
        title: '移出资料库？',
        message: '将移出「' + name + '」。已上传的文件和播出快照都会保留。',
        action: '移出资料库',
        danger: true,
      }))
    )
      return
    const next = list.filter((t) => t.id !== item.id)
    if (!remove) next.push({ ...item, name })
    c.change({ ...studio, library: { ...studio.library, [type]: next } })
    edit(undefined)
    c.notify(remove ? '已移出资料库，可撤销' : '已更新资料库草稿')
  }
  return (
    <section className="subpage">
      <div className="inline">
        {(['teams', 'maps', 'tracks'] as const).map((t, i) => (
          <button
            key={t}
            aria-pressed={type === t}
            className={type === t ? 'selected' : ''}
            onClick={async () => {
              if (type === t || !(await c.leaveEditor())) return
              choose(t)
              edit(undefined)
              filter('')
            }}
          >
            {['战队', '地图', '音乐与视频'][i]}
          </button>
        ))}
        {type !== 'tracks' && (
          <>
            <input
              type="search"
              aria-label="搜索名称或别名"
              value={q}
              onChange={(e) => filter(e.target.value)}
              placeholder="搜索名称或别名"
            />
            <button
              className="primary"
              onClick={async () => {
                if (!(await c.leaveEditor())) return
                const fresh = {
                  id: crypto.randomUUID(),
                  name: '',
                  ...(type === 'teams' ? { logo: '' } : { image: '' }),
                }
                setCreating(true)
                opened.current = fresh
                edit(fresh)
              }}
            >
              添加{type === 'teams' ? '战队' : '地图'}
            </button>
          </>
        )}
      </div>
      {type === 'tracks' ? (
        <MediaPanel {...mixer} />
      ) : (
        <>
          {draft && (
            <div key={draft.id} className="fields editor" data-unsaved={unsaved}>
              <label>
                名称
                <input
                  autoFocus
                  value={draft.name}
                  onChange={(e) => edit({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                别名（逗号分隔）
                <input
                  value={draft.aliases?.join(',') || ''}
                  onChange={(e) => edit({ ...draft, aliases: e.target.value.split(/[,，]/) })}
                />
              </label>
              {'logo' in draft && (
                <>
                  <label>
                    播出名称
                    <input
                      value={draft.displayName || ''}
                      onChange={(e) => edit({ ...draft, displayName: e.target.value })}
                    />
                  </label>
                  <label>
                    简称
                    <input
                      value={draft.shortName || ''}
                      onChange={(e) => edit({ ...draft, shortName: e.target.value })}
                    />
                  </label>
                  <ImageField
                    c={c}
                    label="备用标识"
                    value={draft.alternate || ''}
                    onChange={(alternate) => edit({ ...draft, alternate })}
                  />
                </>
              )}
              <ImageField
                c={c}
                label={type === 'teams' ? '战队标识' : '地图图片'}
                value={'logo' in draft ? draft.logo : draft.image}
                onChange={(url) => edit({ ...draft, [type === 'teams' ? 'logo' : 'image']: url })}
              />
              <div className="inline">
                <button
                  className="primary"
                  onClick={() =>
                    save({ ...draft, aliases: draft.aliases?.map((a) => a.trim()).filter(Boolean) })
                  }
                >
                  保存
                </button>
                <button onClick={() => edit(undefined)}>取消</button>
              </div>
            </div>
          )}
          <div className="asset-list">
            {matches.map((item) => {
              const src = 'logo' in item ? item.logo : item.image
              return (
                <div key={item.id}>
                  <button
                    onClick={async () => {
                      if (draft?.id === item.id || !(await c.leaveEditor())) return
                      setCreating(false)
                      opened.current = item
                      edit(item)
                    }}
                  >
                    {src ? <img src={src} loading="lazy" alt="" /> : <Upload />}
                    <b>{item.name}</b>
                    <small>{item.aliases?.join(' / ')}</small>
                  </button>
                  <button aria-label={'移出' + item.name} onClick={() => save(item, true)}>
                    <Trash2 />
                  </button>
                </div>
              )
            })}
          </div>
          {!list.length && (
            <p>
              {type === 'teams'
                ? '还没有战队。可先粘贴赛程，未入库队伍也能参赛。'
                : '还没有地图。先添加地图，再到赛事设置中选择七图池。'}
            </p>
          )}
          {!!list.length && !matches.length && (
            <p role="status">
              没有匹配的{type === 'teams' ? '战队' : '地图'}。
              <button onClick={() => filter('')}>清除搜索</button>
            </p>
          )}
        </>
      )}
    </section>
  )
}
export function BrandPanel({ s, c, patch }: Props) {
  const event = activeEvent(s.studio.book)
  const current = event.matches.find((m) => m.id === event.currentId)
  const { brand, holding, manual, media } = matchProfile(s.studio)
  const override = async (key: 'customMedia' | 'customSponsors', enabled: boolean) => {
    if (!current) return
    if (
      !enabled &&
      !(await c.confirmEdit({
        title: '恢复赛事默认配置？',
        message:
          '本场将使用赛事的' +
          (key === 'customMedia' ? '音乐与视频列表' : '赞助商') +
          '。可用撤销找回本场设置。',
        action: '恢复默认',
      }))
    )
      return
    const value = key === 'customMedia' ? media : holding.sponsors
    const updated = setMatch(event, { ...current, [key]: enabled ? structuredClone(value) : undefined })
    c.change({ ...s.studio, book: updateEvent(s.studio.book, updated) })
  }
  const set = (update: Partial<typeof holding>) => patch({ holding: { ...holding, ...update } })
  return (
    <div className="subpage">
      <h2>赛事包装</h2>
      <div className="inline">
        <button
          aria-pressed={!brand.custom}
          className={!brand.custom ? 'selected' : ''}
          onClick={async () => {
            if (!brand.custom) return
            if (
              (brand.background || brand.logo || brand.accent !== '#ff5a00') &&
              !(await c.confirmEdit({
                title: '切回 CSPL S15 包装？',
                message: '草稿会移除自定义标识、背景和主题色。已上传文件保留，播出不变，可撤销。',
                action: '切回 CSPL S15',
              }))
            )
              return
            patch({ brand: { ...brand, custom: false, accent: '#ff5a00', background: '', logo: '' } })
          }}
        >
          CSPL S15
        </button>
        <button
          aria-pressed={brand.custom}
          className={brand.custom ? 'selected' : ''}
          onClick={() => {
            if (brand.custom) return
            patch({
              brand: { ...brand, custom: true },
              holding: {
                ...holding,
                announcements: holding.announcements.filter((t) => t !== '感谢观看 CSPL S15'),
              },
            })
          }}
        >
          通用赛事
        </button>
        {brand.custom && (
          <>
            <ThemeColor
              key={brand.accent}
              value={brand.accent}
              apply={(accent) => patch({ brand: { ...brand, accent } })}
              stop={() => c.act('emergency')}
            />
            <ImageField
              value={brand.logo}
              label="赛事标识"
              c={c}
              onChange={(logo) => patch({ brand: { ...brand, logo } })}
            />
            <ImageField
              value={brand.background}
              label="赛事背景"
              c={c}
              onChange={(background) => patch({ brand: { ...brand, background } })}
            />
          </>
        )}
      </div>
      <div className="fields">
        {(['opening', 'ending', 'announcement', 'zero'] as const).map((key, i) => (
          <label key={key}>
            {['开场文案', '结束文案', '临时公告', '倒计时归零提示'][i]}
            <input
              maxLength={key === 'zero' ? 14 : 60}
              value={brand[key]}
              onChange={(e) => patch({ brand: { ...brand, [key]: e.target.value } })}
            />
          </label>
        ))}
      </div>
      {current && (
        <details key={current.id} open>
          <summary>
            本场单独设置 · {current.teamA.name} vs {current.teamB.name}
          </summary>
          <div className="inline">
            <label>
              <input
                type="checkbox"
                checked={!!current.customSponsors}
                onChange={(e) => override('customSponsors', e.target.checked)}
              />
              仅本场使用下方赞助商
            </label>
            <label>
              <input
                type="checkbox"
                checked={!!current.customMedia}
                onChange={(e) => override('customMedia', e.target.checked)}
              />
              仅本场使用独立音乐与视频列表
            </label>
          </div>
        </details>
      )}
      <h2>中场休息</h2>
      <div className="fields">
        <label>
          标题
          <input value={holding.headline} onChange={(e) => set({ headline: e.target.value })} />
        </label>
        <label>
          计时说明
          <input value={holding.countdownLabel} onChange={(e) => set({ countdownLabel: e.target.value })} />
        </label>
        <label>
          滚动公告（每行一条）
          <textarea
            value={holding.announcements.join('\n')}
            onChange={(e) => set({ announcements: e.target.value.split('\n').slice(0, 5) })}
          />
        </label>
        <label>
          赞助商标题
          <input value={holding.sponsorTitle} onChange={(e) => set({ sponsorTitle: e.target.value })} />
        </label>
        {holding.sponsors.map((s, i) => (
          <ImageField
            key={(current?.id ?? '') + ':' + s.id}
            label={'赞助商 ' + (i + 1)}
            c={c}
            value={s.logo}
            onChange={(logo) =>
              set({ sponsors: holding.sponsors.map((x) => (x.id === s.id ? { ...x, logo } : x)) })
            }
          />
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          checked={manual}
          onChange={(e) =>
            patch({
              manual: e.target.checked,
              holding: e.target.checked
                ? { ...holding, matches: s.draft.holding.matches, matchCount: s.draft.holding.matchCount }
                : holding,
            })
          }
        />
        手动指定中场场次
      </label>
      {manual && (
        <div className="fields">
          <label>
            显示场数
            <select
              value={holding.matchCount}
              onChange={(e) => set({ matchCount: Number(e.target.value) as 1 | 2 | 3 | 4 })}
            >
              {[1, 2, 3, 4].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </label>
          {holding.matches.slice(0, holding.matchCount).map((m, i) => (
            <div key={i} className="inline">
              <select
                aria-label={'中场场次' + i}
                value={m.id}
                onChange={(e) => {
                  const match = activeEvent(s.studio.book).matches.find((x) => x.id === e.target.value)
                  if (match)
                    set({
                      matches: holding.matches.map((old, n) =>
                        n === i
                          ? {
                              ...m,
                              id: match.id,
                              teamA: match.teamA,
                              teamB: match.teamB,
                              timeLabel: match.time || '待定',
                            }
                          : old,
                      ),
                    })
                }}
              >
                {activeEvent(s.studio.book).matches.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.time} {x.teamA.name} vs {x.teamB.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function History({ s, c }: Props) {
  const e = activeEvent(s.studio.book)
  if (!s.versions.length) return null
  return (
    <details open className="subpage">
      <summary>当前比赛的历史版本 · {s.versions.length}</summary>
      {s.versions.map((v) => (
        <div className="inline" key={v.at}>
          <span>
            {new Date(v.at).toLocaleString()}　{v.match.teamA.name} vs {v.match.teamB.name}　{v.match.bestOf}
          </span>
          <button
            onClick={async () => {
              if (
                await c.confirmEdit({
                  title: '恢复这份草稿？',
                  message: '将恢复到 ' + new Date(v.at).toLocaleString() + ' 的草稿。播出画面保持不变。',
                  action: '恢复草稿',
                })
              )
                c.change({ ...s.studio, book: updateEvent(s.studio.book, setMatch(e, v.match)) })
            }}
          >
            恢复草稿
          </button>
        </div>
      ))}
    </details>
  )
}

import { useState } from 'react'
import { Copy, ChevronUp, FolderOpen } from 'lucide-react'
import { activeEvent, updateEvent } from '../season/model'
import { BroadcastPanel, listActions } from '../broadcast'
import { mergeSettings, sameShortcuts, type LocalSettings } from '../shared/desktop'
import { profile, type Profile, type Snapshot } from './model'
import { desktop, type Machine, type Control } from './control'
import { RemoteSettings } from './RemoteSettings'

type Props = { s: Snapshot; c: Control; patch: (p: Partial<Profile>) => void }
export function Settings({ s, c, patch, info, reload }: Props & { info: Machine; reload: (saved?: Machine) => void }) {
  const [draft, setDraft] = useState<{ base: LocalSettings; edit: LocalSettings }>()
  const { value: local, conflict } = draft
    ? mergeSettings(draft.base, draft.edit, info)
    : { value: info, conflict: false }
  function set(edit: LocalSettings) {
    const base = conflict && draft ? { ...info, enabled: draft.base.enabled, keys: draft.base.keys } : info
    setDraft({ base, edit })
  }
  const [update, setUpdate] = useState<{ tag: string; notes: string }>()
  const [pending, lock] = useState('')
  const busy = !!pending
  const modified =
    !sameShortcuts(info, local) ||
    local.external !== info.external ||
    local.startAtLogin !== info.startAtLogin
  if (draft && !modified) setDraft(undefined)
  const p = profile(s.studio)
  const config = { ...s.studio.obs, actions: p.actions }
  const actions = listActions(config)
  const m = c.monitor
  async function command(key: string, value?: unknown) {
    if (busy) return
    lock(key)
    if (key === 'update') setUpdate(undefined)
    try {
      if (['relocate', 'backup', 'migrate'].includes(key)) await c.flush()
      const result = await desktop.command(key, value)
      if (key === 'update') setUpdate(result as typeof update)
      else if (key === 'showKey') {
        await navigator.clipboard.writeText(String(result))
        c.notify('控制密钥已复制，请勿分享')
      } else if (typeof result === 'string' && result) c.notify(result)
      if (key === 'settings') {
        setDraft(undefined)
        c.notify('本机设置已保存，请在开播检查核对快捷键')
      }
      reload(key === 'settings' ? result as Machine : undefined)
    } catch (e) {
      if (key === 'settings') reload()
      c.notify(key === 'update' ? '无法检查正式版，请确认网络后重试。' : String(e))
    } finally {
      lock('')
    }
  }
  return (
    <div className="subpage settings">
      <nav aria-label="设置分区">
        {['开播检查', 'OBS 连接', '常用操作', '快捷键与启动', '资料与备份', '版本与更新', '手机遥控'].map((title, i) => (
          <button
            key={title}
            onClick={() => {
              const section = document.getElementById('setting-' + i)
              if (section instanceof HTMLDetailsElement) section.open = true
              section?.scrollIntoView({ block: 'start' })
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      <div>
        <h2 id="setting-0">设置与检查</h2>
        <div className="inline">
          <span>{m?.outputUrl}</span>
          <button disabled={!m?.outputUrl} onClick={c.copyOutput}>
            <Copy />
            复制地址
          </button>
          <small>浏览器来源　1920 × 1080　60 FPS　通过 OBS 控制音频</small>
        </div>
        <details open>
          <summary>开播检查</summary>
          <div className="checks">
            <span>{c.online ? '服务正常' : '服务断线'}</span>
            <span>{m?.connected ? '输出页已接入' : '请添加 OBS 浏览器来源'}</span>
            <span>
              {m?.receipt
                ? '输出版本 ' +
                  m.receipt.revision +
                  ' · ' +
                  m.receipt.fps +
                  ' FPS · ' +
                  (m.receipt.delay ?? '—') +
                  ' ms'
                : '尚无画面回执'}
            </span>
            <span>可用空间 {info.freeGB} GB</span>
          </div>
          {[
            ...new Set([...(m?.errors ?? []), ...(m?.warnings ?? [])]),
            info.warning,
            m?.receipt?.error,
            m?.media?.warning,
            info.conflicts.length ? '快捷键未注册 ' + info.conflicts.join('、') : '',
            info.freeGB < 2 ? '资料磁盘空间不足' : '',
          ]
            .filter(Boolean)
            .map((item) => (
              <p key={item}>{item}</p>
            ))}
        </details>
        <RemoteSettings c={c} />
        <details id="setting-1" open>
          <summary>OBS 连接与自动动作</summary>
          <BroadcastPanel
            eventId={s.studio.book.activeId}
            config={config}
            status={m?.obs ?? null}
            onChange={({ actions, ...obs }) => {
              const e = activeEvent(s.studio.book)
              c.change({
                ...s.studio,
                obs: { ...obs, actions: [] },
                book: updateEvent(s.studio.book, { ...e, profile: { ...p, actions } }),
              })
            }}
            savePassword={async (value) => {
              await desktop.command('password', value)
              reload()
            }}
            run={c.run}
            outputUrl={m?.outputUrl || ''}
            notify={c.notify}
          />
        </details>
        <details id="setting-2" open>
          <summary>常用操作与排列</summary>
          <div className="inline">
            {p.pins.map((key, i) => (
              <div className="inline" key={key}>
                <button
                  title="向前移"
                  disabled={!i}
                  onClick={() => {
                    const a = [...p.pins]
                    a.splice(i, 1)
                    a.splice(i - 1, 0, key)
                    patch({ pins: a })
                  }}
                >
                  <ChevronUp />
                  {actions.find((a) => a.id === key)?.label}
                </button>
                <button onClick={() => patch({ pins: p.pins.filter((k) => k !== key) })}>移除</button>
              </div>
            ))}
          </div>
          <div className="inline">
            {actions
              .filter((a) => a.id !== 'emergency' && !p.pins.includes(a.id))
              .map((a) => (
                <button key={a.id} onClick={() => patch({ pins: [...p.pins, a.id] })}>
                  + {a.label}
                </button>
              ))}
          </div>
        </details>
        <details id="setting-3" open data-entry="settings" data-unsaved={modified}>
          <summary>全局快捷键、开机启动与本机控制</summary>
          <div className="inline">
            {(['enabled', 'startAtLogin', 'external'] as const).map((key, i) => (
              <label key={key}>
                <input
                  type="checkbox"
                  disabled={pending === 'settings'}
                  checked={local[key]}
                  onChange={(e) => set({ ...local, [key]: e.target.checked })}
                />
                {['全局快捷键', '登录时启动', 'Stream Deck / Companion'][i]}
              </label>
            ))}
          </div>
          {local.enabled && (
            <div className="fields">
              {actions.map((a) => (
                <label key={a.id}>
                  {a.label}
                  <input
                    disabled={pending === 'settings'}
                    value={local.keys[a.id] ?? ''}
                    placeholder="例如 Ctrl+Alt+1"
                    onChange={(e) => set({ ...local, keys: { ...local.keys, [a.id]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          )}
          {conflict && (
            <div role="alert">
              另一窗口已更改快捷键。已保存的紧急停止键为
              {info.enabled && info.keys.emergency ? info.keys.emergency : '未设置或未启用'}。
              载入会放弃本窗口的快捷键修改，保留其他设置。
              <button disabled={busy} onClick={() => setDraft({
                base: info, edit: { ...local, enabled: info.enabled, keys: info.keys },
              })}>
                载入最新快捷键
              </button>
            </div>
          )}
          <button
            onClick={() => command('settings', { base: info, edit: local })}
            disabled={busy || !modified || conflict}
            aria-busy={pending === 'settings'}
          >
            {pending === 'settings' ? '正在保存…' : '保存本机设置'}
          </button>
          {modified && (
            <button disabled={busy} onClick={() => setDraft(undefined)}>
              放弃更改
            </button>
          )}
          {info.external && (
            <div className="inline">
              <code>POST /api/trigger　Authorization Bearer　</code>
              <button disabled={busy} onClick={() => command('showKey')}>
                复制密钥
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  if (
                    await c.ask({
                      title: '更换本机控制密钥？',
                      message: '旧密钥会立即失效。使用外部控制的设备需要重新配置密钥。',
                      action: '更换密钥',
                      danger: true,
                    })
                  )
                    void command('rotateKey')
                }}
              >
                更换密钥
              </button>
            </div>
          )}
        </details>
        <details id="setting-4" open>
          <summary>资料、备份与恢复</summary>
          <p>{info.root}</p>
          <fieldset className="inline" disabled={busy}>
            {[
              ['folder', '打开资料目录'],
              ['backup', '完整备份'],
              ['relocate', '复制到新位置'],
              ['migrate', '从旧版或备份恢复'],
              ['diagnostics', '导出脱敏日志'],
            ].map(([id, label]) => (
              <button key={id} aria-busy={pending === id} onClick={() => command(id)}>
                <FolderOpen />
                {pending === id ? '正在处理…' : label}
              </button>
            ))}
          </fieldset>
          {info.nextRoot && info.root !== info.nextRoot && <p>重启后使用 {info.nextRoot}</p>}
        </details>
        <details id="setting-5" open>
          <summary>版本 {info.version} 与更新</summary>
          <button
            disabled={busy && pending !== 'update'}
            aria-disabled={pending === 'update'}
            aria-busy={pending === 'update'}
            onClick={() => command('update')}
          >
            {pending === 'update' ? '正在检查…' : '检查新版本'}
          </button>
          {update && (
            <>
              <h3 role="status">最新正式版 {update.tag}</h3>
              <p>
                {info.version.includes('-')
                  ? '你正在使用候选版。这里只检查正式版，请在 GitHub 查看其他候选版。'
                  : update.tag === 'v' + info.version
                    ? '当前已是最新正式版。'
                    : '安装前请结束导播，完整备份并退出软件。'}
              </p>
              {update.notes && (
                <details>
                  <summary>正式版说明</summary>
                  <pre>{update.notes}</pre>
                </details>
              )}
              <button disabled={busy} onClick={() => command('releases')}>
                在 GitHub 查看版本
              </button>
            </>
          )}
        </details>
        <p>空闲时关闭最后一个窗口会保存并退出。播出、计时、OBS 接入、遥控或全局快捷键启用时会留在托盘。</p>
        <div className="inline">
          {!new URLSearchParams(location.search).has('editor') && (
            <button onClick={() => desktop.command('background')}>留在后台</button>
          )}
          <button onClick={() => desktop.command('quit')}>退出导播台</button>
        </div>
      </div>
    </div>
  )
}

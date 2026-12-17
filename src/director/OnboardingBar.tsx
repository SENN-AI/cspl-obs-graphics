import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { activeEvent } from '../season/model'
import type { Control } from './control'
import type { Snapshot } from './model'

const DISMISS_KEY = 'senn.onboarding.dismissed'
const AIRED_KEY = 'senn.onboarding.aired'
type CopyState = 'idle' | 'copied' | 'failed'

type Props = {
  s: Snapshot
  c: Control
  onAddMatch: () => void
  onImportSchedule: () => void
}

function readFlag(area: 'local' | 'session', key: string) {
  try {
    const store = area === 'local' ? window.localStorage : window.sessionStorage
    return store.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(area: 'local' | 'session', key: string, value: boolean) {
  try {
    const store = area === 'local' ? window.localStorage : window.sessionStorage
    if (value) store.setItem(key, '1')
    else store.removeItem(key)
  } catch {
    // Storage can be unavailable in restricted windows; the guide still works for this render.
  }
}

export function OnboardingBar({ s, c, onAddMatch, onImportSchedule }: Props) {
  const [dismissed, setDismissed] = useState(() => readFlag('local', DISMISS_KEY))
  const [airedOnce, setAiredOnce] = useState(() => readFlag('session', AIRED_KEY))
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const copyTimer = useRef<number | undefined>(undefined)
  const event = activeEvent(s.studio.book)
  const hasMatch = event.matches.length > 0
  const obsConnected = Boolean(c.monitor?.connected)
  const outputUrl = c.monitor?.outputUrl ?? ''
  const onair = c.monitor?.live ?? s.live
  const liveAired = onair.revision > 0 && onair.visible
  const aired = airedOnce || liveAired

  useEffect(() => {
    if (!liveAired || airedOnce) return
    setAiredOnce(true)
    writeFlag('session', AIRED_KEY, true)
  }, [liveAired, airedOnce])

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const allDone = hasMatch && obsConnected && aired
  if (allDone) return null

  function dismiss() {
    setDismissed(true)
    writeFlag('local', DISMISS_KEY, true)
  }

  function reopen() {
    setDismissed(false)
    writeFlag('local', DISMISS_KEY, false)
  }

  async function copyOutputAddress() {
    if (!outputUrl) {
      c.notify('等待本机服务提供 OBS 画面地址')
      return
    }
    try {
      await navigator.clipboard.writeText(outputUrl)
      setCopyState('copied')
      c.notify('已复制 OBS 画面地址')
    } catch {
      setCopyState('failed')
      c.notify('无法访问剪贴板，请到「设置 → 开播连接」复制地址')
    }
    window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 2600)
  }

  if (dismissed) {
    return (
      <div className="onboarding-reopen">
        <button type="button" onClick={reopen}>
          新手 3 步引导
        </button>
      </div>
    )
  }

  const doneCount = Number(hasMatch) + Number(obsConnected) + Number(aired)
  const current = !hasMatch ? 1 : !obsConnected ? 2 : 3
  const stateOf = (step: 1 | 2 | 3, done: boolean) =>
    done ? 'done' : current === step ? 'current' : 'todo'
  const copyLabel =
    copyState === 'copied'
      ? '已复制 OBS 地址 ✓'
      : copyState === 'failed'
        ? '复制失败，请手动复制'
        : '复制 OBS 画面地址'

  return (
    <section className="onboarding-bar" aria-label="新手 3 步开播引导">
      <header className="onboarding-head">
        <strong className="onboarding-kicker">新手 3 步开播</strong>
        <span className="onboarding-progress">已完成 {doneCount} / 3</span>
        <button type="button" className="onboarding-dismiss" aria-label="收起引导" onClick={dismiss}>
          收起引导
        </button>
      </header>
      <ol className="onboarding-steps">
        <li
          className="onboarding-step"
          data-step="1"
          data-state={stateOf(1, hasMatch)}
          aria-current={current === 1 ? 'step' : undefined}
        >
          <span className="onboarding-mark" aria-hidden="true">
            {hasMatch ? <Check /> : '1'}
          </span>
          <div className="onboarding-copy">
            <div className="onboarding-title">
              <b>建一场比赛</b>
              {!hasMatch && (
                <span className="onboarding-actions">
                  <button
                    type="button"
                    className={current === 1 ? 'primary' : undefined}
                    onClick={onImportSchedule}
                  >
                    导入赛程
                  </button>
                  <button type="button" onClick={onAddMatch}>
                    ＋ 临时场
                  </button>
                </span>
              )}
            </div>
            <p>{hasMatch ? `已准备好 ${event.matches.length} 场比赛` : '导入赛程，或先加一场临时比赛'}</p>
          </div>
        </li>
        <li
          className="onboarding-step"
          data-step="2"
          data-state={stateOf(2, obsConnected)}
          aria-current={current === 2 ? 'step' : undefined}
        >
          <span className="onboarding-mark" aria-hidden="true">
            {obsConnected ? <Check /> : '2'}
          </span>
          <div className="onboarding-copy">
            <div className="onboarding-title">
              <b>接进 OBS</b>
              {!obsConnected && (
                <button
                  type="button"
                  className={current === 2 ? 'primary' : undefined}
                  disabled={!outputUrl}
                  title={outputUrl || '等待本机服务提供 OBS 画面地址'}
                  aria-live="polite"
                  onClick={() => void copyOutputAddress()}
                >
                  {copyLabel}
                </button>
              )}
            </div>
            <p>
              {obsConnected
                ? 'OBS 已接入，右侧预览画面会显示在 OBS 里'
                : 'OBS 添加「浏览器」源 → 粘贴地址 → 1920×1080 → 勾选「通过 OBS 控制音频」'}
            </p>
          </div>
        </li>
        <li
          className="onboarding-step"
          data-step="3"
          data-state={stateOf(3, aired)}
          aria-current={current === 3 ? 'step' : undefined}
        >
          <span className="onboarding-mark" aria-hidden="true">
            {aired ? <Check /> : '3'}
          </span>
          <div className="onboarding-copy">
            <div className="onboarding-title">
              <b>点一次「上屏」</b>
            </div>
            <p>{aired ? '画面已上屏，可以开始直播' : '点右侧「上屏」测试画面'}</p>
          </div>
        </li>
      </ol>
    </section>
  )
}

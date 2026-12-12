import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Palette, Square, X } from 'lucide-react'
import type { Question } from '../shared/desktop'

export function useQuestion() {
  const [question, display] = useState<Question>()
  const pending = useRef<((accepted: boolean) => void) | undefined>(undefined)

  function answer(accepted: boolean) {
    const complete = pending.current
    pending.current = undefined
    display(undefined)
    complete?.(accepted)
  }

  function ask(next: Question) {
    if (pending.current) return Promise.resolve(false)
    return new Promise<boolean>((complete) => {
      pending.current = complete
      display(next)
    })
  }

  useLayoutEffect(() => () => pending.current?.(false), [])
  return { question, ask, answer }
}

type FrameProps = { title: string; cancel: () => void; stop: () => void }

export function StudioDialog({
  title,
  cancel,
  stop,
  children,
  mode,
}: FrameProps & { children: ReactNode; mode: 'import' | 'decision' | 'color' }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const initial = { import: 'textarea', decision: '.dismiss', color: 'input' }
    dialog.querySelector<HTMLElement>(initial[mode])?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [mode])

  return (
    <dialog
      ref={ref}
      className="shade"
      aria-label={title}
      aria-modal="true"
      aria-describedby={mode === 'decision' ? 'question-body' : undefined}
      role={mode === 'decision' ? 'alertdialog' : 'dialog'}
      onCancel={(event) => {
        event.preventDefault()
        cancel()
      }}
    >
      <div className={mode === 'import' ? 'dialog ss-panel' : 'dialog decision'}>{children}</div>
      <button className="panic safety" onClick={stop}>
        <Square />
        紧急停止
      </button>
    </dialog>
  )
}

export function Decision({
  question,
  answer,
  stop,
}: {
  question: Question
  answer: (accepted: boolean) => void
  stop: () => void
}) {
  const { title, message, action, danger } = question
  const lines = Array.isArray(message) ? message : [message]
  const cancel = () => answer(false)
  return (
    <StudioDialog title={title} cancel={cancel} stop={stop} mode="decision">
      <header>
        <AlertTriangle />
        <h2>{title}</h2>
        <button aria-label="关闭对话框" onClick={cancel}>
          <X />
        </button>
      </header>
      <div id="question-body">
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
      <footer>
        <button className="dismiss" onClick={cancel}>
          {action ? '取消' : '知道了'}
        </button>
        {action && (
          <button className={danger ? 'destructive' : 'primary'} onClick={() => answer(true)}>
            {action}
          </button>
        )}
      </footer>
    </StudioDialog>
  )
}

export function ThemeColor({
  value,
  apply,
  stop,
}: {
  value: string
  apply: (color: string) => void
  stop: () => void
}) {
  const [draft, edit] = useState<string>()
  const cancel = () => edit(undefined)
  const valid = draft !== undefined && /^#?[\da-f]{6}$/i.test(draft)
  const color = valid ? '#' + draft.slice(-6).toLowerCase() : value
  return (
    <>
      <button aria-label="主题色" onClick={() => edit(value)}>
        <span className="swatch" style={{ background: value }} /> 主题色
      </button>
      {draft !== undefined && (
        <StudioDialog mode="color" title="主题色" cancel={cancel} stop={stop}>
          <header>
            <Palette />
            <h2>主题色</h2>
            <button aria-label="关闭对话框" onClick={cancel}>
              <X />
            </button>
          </header>
          <label className="inline">
            <span className="swatch" style={{ background: color }} />
            色值
            <input
              value={draft}
              aria-invalid={!valid}
              aria-describedby={!valid ? 'color-hint' : undefined}
              maxLength={7}
              placeholder="#ff5a00"
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {!valid && <small id="color-hint">请填写六位十六进制色值，例如 #ff5a00。</small>}
          {['红', '绿', '蓝'].map((channel, i) => {
            const start = 1 + i * 2
            const amount = parseInt(color.slice(start, start + 2), 16)
            return (
              <label className="color-channel" key={channel}>
                {channel}
                <input
                  type="range"
                  aria-label={channel}
                  min={0}
                  max={255}
                  value={amount}
                  onChange={(e) => {
                    const hex = e.target.valueAsNumber.toString(16).padStart(2, '0')
                    edit(color.slice(0, start) + hex + color.slice(start + 2))
                  }}
                />
                <span>{amount}</span>
              </label>
            )
          })}
          <footer>
            <button onClick={cancel}>取消</button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => {
                apply(color)
                cancel()
              }}
            >
              应用主题色
            </button>
          </footer>
        </StudioDialog>
      )}
    </>
  )
}

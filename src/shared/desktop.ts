export type Question = {
  title: string
  message: string | string[]
  action?: string
  danger?: boolean
}

export type DesktopRequest = string | Question
export const appearances = ['dark', 'light'] as const
export type Appearance = (typeof appearances)[number]
export const defaultAppearance: Appearance = 'dark'
export function isAppearance(value: unknown): value is Appearance {
  return appearances.some((id) => id === value)
}

export function normalizeAppearance(value: unknown): Appearance {
  if (value === 'light' || value === 'swiss') return 'light'
  if (value === 'dark' || value === 'titanium' || value === 'jade') return 'dark'
  return defaultAppearance
}

export type LocalSettings = {
  enabled: boolean
  keys: Record<string, string>
  startAtLogin: boolean
  external: boolean
}

// The whole shortcut map is one binding, including whether it is enabled.
export function sameShortcuts(a: LocalSettings, b: LocalSettings) {
  return a.enabled === b.enabled && JSON.stringify(a.keys) === JSON.stringify(b.keys)
}

export function mergeSettings(base: LocalSettings, edit: LocalSettings, current: LocalSettings) {
  const edited = !sameShortcuts(base, edit)
  const conflict = edited && !sameShortcuts(base, current) && !sameShortcuts(edit, current)
  const { enabled, keys } = edited ? edit : current
  return {
    conflict,
    value: {
      enabled,
      keys,
      startAtLogin: edit.startAtLogin === base.startAtLogin ? current.startAtLogin : edit.startAtLogin,
      external: edit.external === base.external ? current.external : edit.external,
    },
  }
}

export type DesktopBridge = {
  initialAppearance: Appearance
  resume: boolean
  command: (key: string, value?: unknown) => Promise<unknown>
  onAppearance: (fn: (appearance: Appearance) => void) => () => void
  onSettings: (fn: () => void) => () => void
  onRequest: (fn: (request: DesktopRequest) => Promise<void | boolean | string>) => () => void
}

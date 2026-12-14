export type Question = {
  title: string
  message: string | string[]
  action?: string
  danger?: boolean
}

export type DesktopRequest = string | Question
export const appearances = ['titanium', 'jade', 'swiss'] as const
export type Appearance = (typeof appearances)[number]
export const defaultAppearance: Appearance = 'swiss'
export function isAppearance(value: unknown): value is Appearance {
  return appearances.some((id) => id === value)
}

export type DesktopBridge = {
  command: (key: string, value?: unknown) => Promise<unknown>
  onAppearance: (fn: (appearance: Appearance) => void) => () => void
  onRequest: (fn: (request: DesktopRequest) => Promise<void | boolean>) => () => void
}

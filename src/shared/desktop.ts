export type Question = {
  title: string
  message: string | string[]
  action?: string
  danger?: boolean
}

export type DesktopRequest = string | Question
export type DesktopBridge = {
  command: (key: string, value?: unknown) => Promise<unknown>
  onRequest: (fn: (request: DesktopRequest) => Promise<void | boolean>) => () => void
}

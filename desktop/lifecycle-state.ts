export type Lifecycle = Readonly<{
  phase: 'running' | 'checking' | 'stop-sent' | 'quitting'
  service: 'cold' | 'ready' | 'disconnected'
  intent: 'none' | 'idle-close' | 'reopen'
  onReady: 'activate' | 'quit'
  busyTasks: number
}>

export const initialLifecycle: Lifecycle = {
  phase: 'running',
  service: 'cold',
  intent: 'none',
  onReady: 'activate',
  busyTasks: 0,
}

export type LifecycleEvent =
  | 'service-ready' | 'service-lost' | 'service-stopped'
  | 'activate' | 'background' | 'main-closed'
  | 'request-exit' | 'checks-finished' | 'stop-sent' | 'send-failed' | 'stop-rejected' | 'quit'
  | 'task-started' | 'task-finished'

export function isQuitting(state: Lifecycle) {
  return state.phase === 'quitting'
}

export function exitPending(state: Lifecycle) {
  return state.phase === 'checking' || state.phase === 'stop-sent'
}

// 睡眠计时器只在退出检查或最终退出时暂停，等待子进程回执时仍可休眠。
export function sleepBlocked(state: Lifecycle) {
  return state.phase === 'checking' || state.phase === 'quitting'
}

export function shouldQuitIdle(state: Lifecycle, auxiliaryOpen: boolean, mainVisible: boolean) {
  return state.intent === 'idle-close' && !auxiliaryOpen && !mainVisible
}

export function transition(state: Lifecycle, event: LifecycleEvent): Lifecycle {
  switch (event) {
    case 'service-ready':
      return { ...state, service: 'ready' }
    case 'service-stopped':
      return { ...state, service: 'disconnected' }
    case 'service-lost':
      return {
        ...state,
        service: state.service === 'cold' ? 'cold' : 'disconnected',
        phase: state.phase === 'stop-sent' ? 'running' : state.phase,
        intent: state.intent === 'reopen' ? 'none' : state.intent,
      }
    case 'activate':
      return { ...state, intent: state.phase === 'stop-sent' ? 'reopen' : 'none' }
    case 'background':
      return { ...state, intent: 'none' }
    case 'main-closed':
      return { ...state, intent: 'idle-close' }
    case 'request-exit':
      if (state.phase !== 'running') return state
      // 冷启动期间排队的退出在每次服务就绪时都会触发，包括断线重连。
      if (state.service === 'cold') return { ...state, onReady: 'quit' }
      return { ...state, phase: 'checking' }
    case 'checks-finished':
      return state.phase === 'checking' ? { ...state, phase: 'running' } : state
    case 'stop-sent':
      return state.phase === 'checking' ? { ...state, phase: 'stop-sent' } : state
    case 'send-failed':
      return state.phase === 'stop-sent' ? { ...state, phase: 'checking' } : state
    case 'stop-rejected':
      return state.phase === 'stop-sent' ? { ...state, phase: 'running' } : state
    case 'quit':
      return { ...state, phase: 'quitting' }
    case 'task-started':
      return { ...state, busyTasks: state.busyTasks + 1 }
    case 'task-finished':
      return { ...state, busyTasks: state.busyTasks - 1 }
  }
}

import { useEffect, useState } from 'react'
import { getHoldingRemainingSeconds, type HoldingCountdown } from './state'

export function useHoldingSeconds(clock?: HoldingCountdown) {
  const [, tick] = useState(0)
  const deadline = clock?.status === 'running' ? clock.endsAt : 0
  useEffect(() => {
    if (!deadline) return
    let timer: number
    function schedule() {
      const left = deadline - Date.now()
      if (left > 0) timer = window.setTimeout(update, left % 1000 || 1000)
    }
    function update() {
      window.clearTimeout(timer)
      tick((n) => n + 1)
      schedule()
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [deadline])
  return clock ? getHoldingRemainingSeconds(clock) : 0
}

import { createRoot } from 'react-dom/client'
import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { io } from 'socket.io-client'
import { GraphicRenderer } from '../main'
import { MediaPlayer } from '../media/MediaPlayer'
import type { MediaConfig, MediaCommand } from '../media/model'
import type { Live } from './model'
import type { HoldingCountdown } from '../shared/state'
import './output.css'

type Air = { live: Live; config: MediaConfig; clock: HoldingCountdown; signal: number }
const socket = io({ autoConnect: false, transports: ['websocket'], auth: { role: 'output' } })
let fps = 0,
  frames = 0,
  start = performance.now(),
  error = ''
function tick(now: number) {
  ++frames
  if (now - start >= 1000) {
    fps = Math.round((frames * 1000) / (now - start))
    frames = 0
    start = now
  }
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
window.addEventListener(
  'error',
  (e) => {
    error = e.target instanceof HTMLImageElement ? '有图片加载失败' : '画面加载异常'
  },
  true,
)
function Program() {
  const [air, setAir] = useState<Air>()
  const [command, send] = useState<MediaCommand | null>(null)
  useLayoutEffect(() => {
    let revision = -1
    socket.on('disconnect', () =>
      flushSync(() => {
        setAir(undefined)
        send(null)
      }),
    )
    socket.on('air', (next: Air) => {
      if (next.live.revision !== revision) error = ''
      revision = next.live.revision
      flushSync(() => setAir(next))
    })
    socket.on('media:command', (next) => flushSync(() => send(next)))
    socket.connect()
    return () => {
      socket.disconnect()
      socket.removeAllListeners()
    }
  }, [])
  useLayoutEffect(() => {
    if (!air) return
    const confirm = () => {
      if (socket.connected) socket.emit('acknowledged', { signal: air.signal, command: command?.id ?? null, fps, error })
    }
    const frame = requestAnimationFrame(confirm)
    const timer = setInterval(confirm, 750)
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(timer)
    }
  }, [air, command])
  if (!air) return null
  const { live, clock, config } = air
  return (
    <>
      <GraphicRenderer data={{ ...live, holdingCountdown: clock }} visible={live.visible} />
      <MediaPlayer
        config={config}
        command={command}
        visible={live.visible}
        template={live.template}
        report={(status) => {
          if (socket.connected) socket.emit('media:status', status)
        }}
      />
    </>
  )
}
document.body.className = 'program'
createRoot(document.getElementById('root')!).render(<Program />)

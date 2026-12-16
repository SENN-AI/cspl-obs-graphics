import { randomBytes, randomInt } from 'node:crypto'
import { listenRemote } from './listener.mjs'
import { automatic } from './automatic.mjs'

const secret = () => randomBytes(24).toString('base64url')
const newTicket = () => ({ key: secret(), until: Date.now() + 60000 })
const send = (socket, data) => {
  if (socket?.readyState === 1 && socket.bufferedAmount < 16384) socket.send(JSON.stringify(data))
}

export function installPairing(app, desk) {
  let listener,
    ticket,
    phone,
    timer,
    stopAuto,
    notice,
    expiredUnused = false,
    ready = false,
    starting = false,
    version = 0
  function reset() {
    version++
    const socket = phone?.socket
    phone = ticket = undefined
    expiredUnused = false
    desk.clear()
    socket?.close(4001, 'revoked')
  }
  function disable() {
    reset()
    clearInterval(timer)
    if (stopAuto) stopAuto()
    else listener?.close()
    stopAuto = notice = undefined
    ready = false
    listener = undefined
  }
  function change(service, message, available = false) {
    notice = message || undefined
    if (listener !== service) {
      reset()
      listener = service
      if (available) ticket = newTicket()
    }
    ready = available
    if (!ready) {
      ticket = undefined
      expiredUnused = false
    }
  }
  function canRotate() {
    return !!stopAuto && ready && !phone && expiredUnused
  }
  function expire() {
    const now = Date.now()
    if (listener && listener.expires <= now) {
      if (!stopAuto) {
        disable()
        notice = '证书已过期，请更换证书后重新开启'
      } else change(undefined, '证书已过期，正在重新申请…')
    }
    if (ticket && ticket.until <= now) {
      ticket = undefined
      expiredUnused = true
    }
    if (phone && now >= phone.until) reset()
    if (phone?.socket && now - phone.seen > 2000) phone.socket.terminate()
  }
  function update() {
    if (!phone?.approved || !phone.socket) return
    const now = Date.now()
    if (now >= phone.until) return reset()
    if (!phone.pulse || now - phone.pulse.at >= 350) {
      phone.previous = phone.pulse
      phone.pulse = { at: now, id: secret() }
    }
    send(phone.socket, { type: 'state', pulse: phone.pulse.id, now, ...desk.state() })
  }
  function connect(socket) {
    socket.on('error', () => socket.terminate())
    const timeout = setTimeout(() => socket.terminate(), 3000)
    let joined = false,
      seq = 0,
      budget = 24,
      since = Date.now()
    socket.on('close', () => {
      clearTimeout(timeout)
      if (phone?.socket === socket) {
        phone.socket = null
        desk.disconnect()
      }
    })
    socket.on('message', (bytes, binary) => {
      const now = Date.now()
      expire()
      if (now - since >= 1000) {
        since = now
        budget = 24
      }
      if (binary || --budget < 0) return socket.terminate()
      let msg
      try {
        msg = JSON.parse(bytes.toString())
      } catch {
        return socket.terminate()
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return socket.terminate()
      if (!joined) {
        if (ready && ticket && msg.claim === ticket.key) {
          phone = {
            id: secret(),
            key: secret(),
            code: String(randomInt(100000, 1000000)),
            until: now + 60000,
          }
          ticket = undefined
        } else if (!phone || phone.key !== msg.resume) return socket.close(4001, 'expired')
        joined = true
        clearTimeout(timeout)
        phone.socket?.terminate()
        desk.disconnect()
        Object.assign(phone, { socket, seen: now, pulse: null, previous: null })
        send(socket, { type: 'joined', key: phone.key, code: phone.approved ? undefined : phone.code })
        update()
        return
      }
      if (phone?.socket !== socket) return socket.terminate()
      phone.seen = now
      if (msg.type === 'ping') return send(socket, { type: 'pong' })
      if (msg.type === 'cancel') return reset()
      if (!phone.approved) return socket.close(4003)
      if (!Number.isSafeInteger(msg.seq) || msg.seq <= seq)
        return send(socket, { type: 'reject', seq: msg.seq })
      seq = msg.seq
      const fresh = [phone.pulse, phone.previous].some((p) => p && msg.pulse === p.id && now - p.at < 1500)
      const result = fresh && desk.perform(msg)
      send(socket, { type: result ? 'received' : 'reject', seq, ...result })
      update()
    })
  }
  function status() {
    expire()
    if (!listener) return { enabled: false, starting: starting || !!stopAuto, notice }
    return {
      enabled: true,
      notice,
      ready,
      origin: listener.origin,
      version,
      canRotate: canRotate(),
      qr: ticket && listener.origin + '/#' + ticket.key,
      seconds: Math.max(0, Math.ceil(((ticket?.until ?? phone?.until ?? 0) - Date.now()) / 1000)),
      phone: phone && {
        id: phone.id,
        online: !!phone.socket,
        code: phone.approved ? undefined : phone.code,
        approved: !!phone.approved,
      },
      ...desk.preview(),
    }
  }
  app.get('/api/remote', (_req, res) => res.json(status()))
  app.post('/api/remote', async (req, res) => {
    const { action, id, revision, scope } = req.body ?? {}
    expire()
    try {
      if (action === 'disable') disable()
      else if (action === 'enable' && !listener && !starting && !stopAuto) {
        starting = true
        const attempt = ++version
        try {
          if (process.env.CSPL_REMOTE_DIR) {
            const service = await listenRemote(connect)
            if (attempt !== version) service.close()
            else change(service, '', true)
          } else stopAuto = automatic(connect, change)
          if (listener || stopAuto) {
            timer = setInterval(() => {
              expire()
              update()
            }, 400)
          }
        } finally {
          starting = false
        }
      } else if (!listener || req.body.version !== version) throw Error('遥控状态已改变，请重新核对')
      else if ((action === 'rotate' && canRotate()) || (action === 'refresh' && !phone && ready)) {
        version++
        expiredUnused = false
        ticket = newTicket()
      } else if (!phone || id !== phone.id) throw Error('配对已失效，请刷新二维码')
      else if (action === 'revoke') reset()
      else if (action === 'approve' && phone.socket && !phone.approved) {
        desk.grant(revision, scope)
        phone.approved = true
        phone.until = Date.now() + 12 * 3600000
        version++
        update()
      } else if (phone.approved && ['next', 'withdraw'].includes(action)) {
        desk.next(action === 'next', revision, scope)
        version++
        update()
      } else throw Error('操作已失效，请重新核对连接')
      res.json(status())
    } catch (e) {
      res.status(409).json({ error: e.code ? '请检查 HTTPS 配置与文件权限' : e.message })
    }
  })
  return { disable, update, active: () => !!listener || !!stopAuto || starting }
}

import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { lookup } from 'node:dns/promises'
import { createServer } from 'node:https'
import { connect } from 'node:tls'
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'

const html =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>SENN Remote</title><link rel="stylesheet" href="/remote.css"><script defer src="/remote.js"></script></head><body><main id="root"></main></body></html>'
/** @type {(ip: string) => boolean} */
export const privateIP = (ip) => isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)

/**
 * @typedef {{ address: string, netmask?: string }} NetworkBinding
 * @typedef {{ host: string, address: string, netmask?: string }} ListenerEndpoint
 * @typedef {(socket: import('ws').WebSocket) => void} PhoneHandler
 * @typedef {{
 *   origin: string
 *   close: () => void
 *   cert: string | Buffer
 *   expires: number
 *   renew: (checked: { cert: string | Buffer, expires: number }) => void
 * }} RemoteListener
 */

/**
 * @param {NetworkBinding} binding
 * @param {string | undefined} peer
 * @returns {boolean}
 */
export function sameNetwork({ address, netmask }, peer) {
  if (address === '127.0.0.1') return peer === address
  if (!peer || !netmask || !privateIP(peer)) return false
  /** @type {(ip: string) => number} */
  const bits = (ip) => ip.split('.').reduce((n, v) => (n << 8) | Number(v), 0)
  return ((bits(address) ^ bits(peer)) & bits(netmask)) === 0
}

/**
 * @param {string} dir
 * @param {boolean} isolated
 * @returns {Promise<ListenerEndpoint>}
 */
async function endpoint(dir, isolated) {
  const host = readFileSync(resolve(dir, 'host.txt'), 'utf8').trim().toLowerCase()
  if (isolated) {
    if (host !== '127.0.0.1') throw Error('隔离验收只允许回环地址')
    return { host, address: host }
  }
  const interfaces = /** @type {import('node:os').NetworkInterfaceInfo[]} */ (Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && !i.internal && privateIP(i.address)))
  if (!interfaces.length) throw Error('没有可用的局域网 IPv4，请连接现场专网')
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw Error('请检查 host.txt 中的证书主机名')
  const answers = await lookup(host, { all: true }).catch(() => [])
  const nic = answers.length === 1 && interfaces.find((i) => i.address === answers[0].address)
  if (!nic) throw Error('证书主机名须只解析到本机一个局域网 IPv4，请检查现场 DNS')
  return { host, address: nic.address, netmask: nic.netmask }
}

/**
 * @param {PhoneHandler} onPhone
 * @returns {Promise<RemoteListener>}
 */
export async function listenRemote(onPhone) {
  const dir = process.env.CSPL_REMOTE_DIR
  if (!dir || !['host.txt', 'fullchain.pem', 'key.pem'].every((name) => existsSync(resolve(dir, name))))
    throw Error(
      '未配置可信 HTTPS。请在启动前设置 CSPL_REMOTE_DIR，目录内需有 host.txt、fullchain.pem 和 key.pem。',
    )
  const nic = await endpoint(dir, process.env.CSPL_ACCEPTANCE === '1')
  const ca = resolve(dir, 'ca.pem')
  return openListener(nic, {
    cert: readFileSync(resolve(dir, 'fullchain.pem')),
    key: readFileSync(resolve(dir, 'key.pem')),
    ca: existsSync(ca) ? readFileSync(ca) : undefined,
  }, onPhone)
}

/**
 * @param {ListenerEndpoint} nic
 * @param {{ cert: string | Buffer, key: string | Buffer, ca?: string | Buffer }} credentials
 * @param {PhoneHandler} onPhone
 * @returns {Promise<RemoteListener>}
 */
export async function openListener(nic, { cert, key, ca }, onPhone) {
  /** @type {Map<string, [string, string | Buffer]>} */
  const files = new Map([
    ['/', ['text/html', html]],
    ...['js', 'css'].map((ext) => {
      const name = 'remote.' + ext
      return /** @type {[string, [string, string | Buffer]]} */ ([
        '/' + name,
        [ext === 'js' ? 'text/javascript' : 'text/css', readFileSync(new URL(name, import.meta.url))],
      ])
    }),
  ])
  let server
  try {
    server = createServer({
      cert, key,
      minVersion: 'TLSv1.2',
      handshakeTimeout: 5000,
    })
  } catch {
    throw Error('HTTPS 证书或私钥无法读取、不匹配或格式错误')
  }
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false })
  /** @type {Set<import('node:net').Socket>} */
  const clients = new Set()
  const close = () => {
    server.close()
    for (const socket of clients) socket.destroy()
    ws.close()
  }
  server.maxConnections = 24
  server.headersTimeout = 5000
  server.setTimeout(6000, (socket) => socket.destroy())
  server.on('connection', (socket) => {
    const peer = /** @type {import('node:net').Socket} */ (socket)
    if (!sameNetwork(nic, peer.remoteAddress)) return peer.destroy()
    clients.add(peer)
    peer.once('close', () => clients.delete(peer))
  })
  try {
    server.listen(0, nic.address)
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('HTTPS 监听地址无效')
    const port = address.port
    const authority = nic.host + ':' + port
    const origin = 'https://' + authority
    /** @type {(req: import('node:http').IncomingMessage) => boolean} */
    const permitted = (req) => req.headers.host === authority && sameNetwork(nic, req.socket.remoteAddress)
    server.on('request', (req, res) => {
      const file = files.get(req.url ?? '')
      if (!permitted(req) || req.method !== 'GET' || !file) return res.writeHead(404).end()
      res.writeHead(200, {
        'Content-Type': file[0] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src wss://" +
          authority +
          "; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      })
      res.end(file[1])
    })
    server.on('upgrade', (req, socket, head) => {
      if (!permitted(req) || req.url !== '/control' || req.headers.origin !== origin || ws.clients.size >= 6)
        return socket.destroy()
      ws.handleUpgrade(req, socket, head, onPhone)
    })
    // Verify the served chain and hostname before creating a pairing capability.
    const probe = connect({
      host: nic.address,
      port,
      ...(!isIPv4(nic.host) ? { servername: nic.host } : {}),
      ca, rejectUnauthorized: true,
    })
    probe.setTimeout(4000, () => probe.destroy(Error('timeout')))
    try {
      await once(probe, 'secureConnect')
    } finally {
      probe.destroy()
    }
    return {
      origin, close, cert, expires: Date.parse(new X509Certificate(cert).validTo),
      /** @param {{ cert: string | Buffer, expires: number }} checked */
      renew(checked) {
        server.setSecureContext({ cert: checked.cert, key, minVersion: 'TLSv1.2' })
        const self = /** @type {RemoteListener} */ (this)
        self.cert = checked.cert
        self.expires = checked.expires
      },
    }
  } catch (e) {
    close()
    const failure = /** @type {{ code?: string }} */ (e)
    throw Error(
      failure.code === 'EADDRNOTAVAIL'
        ? '局域网已变化，请重试'
        : 'HTTPS 自检失败，请检查证书信任链、有效期、主机名和本机网络',
    )
  }
}

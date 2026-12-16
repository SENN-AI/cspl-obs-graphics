import { randomUUID, sign, X509Certificate } from 'node:crypto'
import { Resolver, lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { openListener, privateIP } from './listener.mjs'
import { networkProfiles } from './network-profile.mjs'

const storageFailure = '无法读取或保护本机密钥，请检查 Windows 账户和配置目录权限'
const dnsFailure = '域名还未指向这台电脑。请检查专网 DNS 是否允许局域网地址，正在自动重试'
const connectFailure = '暂时连不上证书服务，请检查互联网和电脑时间，正在自动重试'
const noNetwork = '未找到可用的局域网，请连接现场 Wi-Fi 或有线专网，正在自动重试'
const trustFailure = '证书过期或未通过信任检查，请核对时间和网络，正在自动重试'

export function chooseNetwork(interfaces, profiles = null) {
  const choices = []
  for (const [name, entries] of Object.entries(interfaces)) {
    if (profiles && !profiles.has(name)) continue
    if (
      /virtual|vmware|vpn|tailscale|tunnel|tap-|wsl|docker|vethernet|wireguard|zerotier|hyper-v|bluetooth/i.test(
        name,
      )
    )
      continue
    for (const nic of entries ?? []) {
      if (nic.internal || !privateIP(nic.address) || !nic.cidr || Number(nic.cidr.split('/')[1]) > 30)
        continue
      choices.push({
        name,
        profile: profiles?.get(name),
        address: nic.address,
        netmask: nic.netmask,
        mac: nic.mac,
        wifi: /wi-?fi|无线|wlan/i.test(name),
      })
    }
  }
  return choices.sort((a, b) => Number(b.wifi) - Number(a.wifi))[0]
}

export const remoteDeployment = import.meta.env.remoteConfig

function config() {
  if (process.env.CSPL_ACCEPTANCE !== '1') return remoteDeployment
  const lab = process.env.CSPL_REMOTE_LAB
  if (!lab || !process.env.CSPL_INSTALL_ROOT) return null
  const { port, dns } = JSON.parse(readFileSync(resolve(lab, 'ports.json'), 'utf8'))
  return {
    lab,
    broker: '127.0.0.1',
    port,
    dns,
    suffix: 'senn.test',
    ca: readFileSync(resolve(lab, 'ca.pem')),
  }
}

function network(settings, profiles) {
  if (!profiles) return
  if (!settings.lab) return chooseNetwork(networkInterfaces(), profiles)
  const address = readFileSync(resolve(settings.lab, 'address'), 'utf8').trim()
  const profile = profiles.get('lab')
  if (profile && privateIP(address)) return { address, profile }
}

function identity(suffix, cert) {
  return new Promise((resolve, reject) => {
    const id = randomUUID()
    const port = process.parentPort
    const timeout = setTimeout(() => finish(null), 8000)
    function finish(data) {
      clearTimeout(timeout)
      port?.off('message', receive)
      if (data) resolve(data)
      else reject(Error(storageFailure))
    }
    function receive({ data }) {
      if (data?.id === id && data.type === 'remote-identity') finish(data.result)
    }
    port?.on('message', receive)
    port?.postMessage({ type: 'remote-identity', id, suffix, cert })
  })
}

function lease(settings, { key, csr }, address, signal) {
  const stamp = Date.now()
  const signed = Buffer.from('SENN-lease-v1\n' + stamp + '\n' + address + '\n' + csr)
  const signature = sign('sha256', signed, key).toString('base64')
  const body = JSON.stringify({ csr, address, stamp, signature })
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: settings.broker,
        port: settings.port ?? 443,
        path: '/v1/lease',
        method: 'POST',
        ca: settings.ca,
        rejectUnauthorized: true,
        signal,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        let content = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          content += chunk
          if (content.length > 32768) res.destroy(Error('size'))
        })
        res.on('error', reject)
        res.on('end', () => {
          if (res.statusCode === 429) return reject(Error('quota'))
          if (res.statusCode !== 200) return reject(Error('service'))
          try {
            resolve(JSON.parse(content))
          } catch {
            reject(Error('response'))
          }
        })
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

async function resolves(settings, host, address) {
  let timer
  try {
    if (settings.lab) {
      const resolver = new Resolver({ timeout: 1000, tries: 1 })
      resolver.setServers(['127.0.0.1:' + settings.dns])
      const values = await resolver.resolve4(host)
      return values.length === 1 && values[0] === address
    }
    const answers = await Promise.race([
      lookup(host, { all: true }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve([]), 4000)
      }),
    ])
    return answers.length === 1 && answers[0].address === address
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export function automatic(connect, change) {
  const settings = config()
  if (!settings) throw Error('此版本未接入自动证书服务，请使用已配置的版本或联系管理员设置高级 HTTPS')
  if (process.platform !== 'win32') throw Error('自动证书服务需要 Windows 网络配置，请使用高级 HTTPS')
  const monitor = networkProfiles(() => tick(false), settings.lab)
  let candidate,
    unsaved = false
  let device,
    nic,
    active,
    stopped = false,
    running = false,
    generation = 0
  let nextLease = 0,
    nextCheck = 0,
    warning = '',
    failures = 0,
    controller
  function drop() {
    generation++
    controller?.abort()
    active?.close()
    active = undefined
    nextLease = nextCheck = failures = 0
    warning = ''
  }
  function release() {
    if (device)
      void lease(settings, device, '', AbortSignal.timeout(5000)).catch(() => {
        // The broker also expires leases independently if the desktop is offline or has exited.
        console.warn('remote.lease.cleanup-pending')
      })
  }
  async function prepare(epoch) {
    const current = () => !stopped && epoch === generation
    device ??= await identity(settings.suffix)
    if (!current()) return
    const { host, key } = device
    const now = Date.now()
    if (now >= nextLease) {
      controller = new AbortController()
      try {
        const result = await lease(
          settings,
          device,
          nic.address,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        )
        if (!current()) return
        failures = 0
        nextLease = Date.now() + (result.pending ? 3000 : settings.lab ? 5000 : 180000)
        warning = result.due ? (result.pending ? '正在自动签发或续期…' : '续期暂未成功，将自动重试') : ''
        if (result.chain) candidate = result.chain
      } catch (error) {
        if (!current()) return
        warning = error.message === 'quota' ? '证书服务繁忙或已达限额，请稍后重试' : connectFailure
        nextLease = Date.now() + Math.min(180000, 3000 * 2 ** failures++)
      }
    }
    const cert = candidate || device.cert
    if (!cert) return change(active, warning || connectFailure)
    const ready = await resolves(settings, host, nic.address)
    if (!current()) return
    if (!ready) return change(active, dnsFailure, false)
    if (active?.cert !== cert) {
      const endpoint = { ...nic, host, ...(settings.lab && { address: '127.0.0.1' }) }
      try {
        const leaf = new X509Certificate(cert)
        if (leaf.subjectAltName !== 'DNS:' + host || (active && Date.parse(leaf.validTo) <= active.expires))
          throw Error('scope or rollback')
        const checked = await openListener(endpoint, { cert, key, ca: settings.ca }, connect)
        if (!current()) return checked.close()
        if (!active) active = checked
        else {
          try {
            active.renew(checked)
          } finally {
            checked.close()
          }
        }
      } catch {
        if (current()) {
          candidate = undefined
          change(active, trustFailure, !!active)
        }
        return
      }
      unsaved ||= device.cert !== cert
      device.cert = cert
    }
    candidate = undefined
    if (unsaved) {
      try {
        await identity(settings.suffix, cert)
        unsaved = false
      } catch {
        if (current()) change(active, '本机证书缓存写入失败，当前连接仍有效，请检查目录权限', true)
        return
      }
    }
    if (current()) change(active, warning, true)
  }
  function tick(poll = true) {
    if (stopped) return
    let selected
    try {
      selected = network(settings, monitor.read(poll))
    } catch {
      selected = undefined
    }
    if (JSON.stringify(nic) !== JSON.stringify(selected)) {
      drop()
      if (!selected) release()
      nic = selected
      change(undefined, nic ? '正在准备专网地址与证书…' : noNetwork)
    }
    if (active && active.expires <= Date.now()) {
      drop()
      change(undefined, trustFailure)
    }
    if (!nic) return change(undefined, monitor.pending() ? '正在识别 Windows 网络…' : noNetwork)
    if (running || Date.now() < Math.min(nextCheck, nextLease)) return
    running = true
    const epoch = generation
    prepare(epoch)
      .catch(() => {
        if (!stopped && generation === epoch) {
          change(active, storageFailure, !!active)
          nextLease = Date.now() + 15000
        }
      })
      .finally(() => {
        running = false
        nextCheck = Date.now() + (active && !settings.lab ? 10000 : 2500)
      })
  }
  tick()
  const timer = setInterval(tick, 1000)
  return () => {
    stopped = true
    clearInterval(timer)
    monitor.stop()
    drop()
    release()
  }
}

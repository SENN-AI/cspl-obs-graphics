import { expect, it } from 'vitest'
import { sameNetwork } from '../server/remote/listener.mjs'
import { programFingerprint } from '../server/director/air.mjs'
import { createReadyState } from './fixtures'
import { createMediaConfig } from '../src/media/model'

it('中场放行版本包括实际视频分组和曲目，不混入独立提示音', () => {
  const { draft, audioCues } = createReadyState()
  draft.template = 'holding'
  const media = createMediaConfig(draft, audioCues)
  media.videoGroup = 'A'
  const before = programFingerprint(draft, media)
  media.channels.pause.volume = 24
  expect(programFingerprint(draft, media)).toBe(before)
  media.videoGroup = 'B'
  expect(programFingerprint(draft, media)).not.toBe(before)
  media.videoGroup = 'A'
  media.holdingSource = 'music'
  const silence = programFingerprint(draft, media)
  media.playlists.holding.push({ id: 'h', name: '中场', url: '/assets/h.wav' })
  expect(programFingerprint(draft, media)).not.toBe(silence)
})

it('手机入口只接受所绑定的私有子网，不能跨网段、跨协议或放行公网', () => {
  const nic = { address: '192.168.0.145', netmask: '255.255.255.128' }
  expect(sameNetwork(nic, '192.168.0.156')).toBe(true)
  for (const address of ['192.168.0.1', '192.168.1.145', '::ffff:192.168.0.145', '127.0.0.1', 'example.com'])
    expect(sameNetwork(nic, address)).toBe(false)
  const broad = { address: '172.31.0.1', netmask: '255.0.0.0' }
  expect(sameNetwork(broad, '172.16.255.1')).toBe(true)
  expect(sameNetwork(broad, '172.32.0.1')).toBe(false)
})

it('隔离服务只接受独立回环端点，拒绝私网手机', () => {
  const nic = { address: '127.0.0.1', netmask: '255.0.0.0' }
  expect(sameNetwork(nic, '127.0.0.1')).toBe(true)
  expect(sameNetwork(nic, '127.0.0.2')).toBe(false)
  expect(sameNetwork(nic, '10.1.1.1')).toBe(false)
})

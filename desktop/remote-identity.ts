import { safeStorage } from 'electron'
import path from 'node:path'
import { accessSync, constants } from 'node:fs'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { readJson, writeJson } from './storage'

type Identity = { encrypted: string; cert?: string }

export async function remoteIdentity(profile: string, suffix: string, cert?: string) {
  const file = path.join(profile, 'remote-identity.json')
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error('storage')
  let stored = readJson<Identity | null>(file, null)
  if (cert) {
    if (!stored) throw Error('identity missing')
    accessSync(file, constants.W_OK)
    writeJson(file, { encrypted: stored.encrypted, cert })
    return {}
  }
  if (!stored) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    stored = { encrypted: (await safeStorage.encryptStringAsync(key)).toString('base64') }
    writeJson(file, stored)
  }
  const key = (await safeStorage.decryptStringAsync(Buffer.from(stored.encrypted, 'base64'))).result
  const privateKey = createPrivateKey(key)
  const publicKey = createPublicKey(privateKey)
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const host = createHash('sha256').update(spki).digest('hex').slice(0, 32) + '.' + suffix
  await import('reflect-metadata')
  const { Pkcs10CertificateRequestGenerator, SubjectAlternativeNameExtension } =
    await import('@peculiar/x509')
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' }
  const request = await Pkcs10CertificateRequestGenerator.create({
    name: 'CN=' + host,
    extensions: [new SubjectAlternativeNameExtension([{ type: 'dns', value: host }])],
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    keys: {
      privateKey: privateKey.toCryptoKey(algorithm, false, ['sign']) as CryptoKey,
      publicKey: publicKey.toCryptoKey(algorithm, true, ['verify']) as CryptoKey,
    },
  })
  return { host, csr: Buffer.from(request.rawData).toString('base64'), key, cert: stored.cert }
}

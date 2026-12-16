import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { firefox } from 'playwright'

export async function lab(auto) {
  const temp = await mkdtemp(path.join(tmpdir(), 'senn-remote-'))
  const cert = path.join(temp, 'tls')
  const executablePath = process.env.CSPL_TEST_FIREFOX || firefox.executablePath()
  const python = process.env.CSPL_TEST_PYTHON || 'py'
  const file = (name) => path.join(cert, name)
  let service
  async function close() {
    if (service?.pid && service.exitCode === null) {
      service.stdin.end()
      await once(service, 'close')
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    execFileSync(python, ['scripts/remote-test-ca.py', cert, executablePath], { stdio: 'inherit' })
    delete process.env.CSPL_REMOTE_LAB
    delete process.env.CSPL_REMOTE_DIR
    if (!auto) process.env.CSPL_REMOTE_DIR = cert
    else {
      service = spawn(python, ['-B', 'scripts/remote-lab.py', cert], {
        stdio: ['pipe', 'pipe', 'inherit'],
        windowsHide: true,
      })
      await Promise.race([
        once(service.stdout, 'data'),
        once(service, 'exit').then(() => {
          throw Error('lab exited before ready')
        }),
      ])
      process.env.CSPL_REMOTE_LAB = cert
    }
    const ca = await readFile(file('ca.pem'))
    const loopback = auto
      ? {
          lookup: (_name, opts, done) =>
            opts.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4),
        }
      : {}
    return {
      cert,
      ca,
      executablePath,
      loopback,
      close,
      stats: async () => JSON.parse(await readFile(file('stats.json'), 'utf8')),
      set: async (name, value) => (value === null ? rm(file(name)) : writeFile(file(name), value)),
    }
  } catch (error) {
    await close()
    throw error
  }
}

import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'
const broker = process.env.SENN_REMOTE_BROKER || ''
const suffix = process.env.SENN_REMOTE_SUFFIX || ''
const domain = /^(?=.{1,210}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
if (broker || suffix) {
  if (!domain.test(suffix) || !domain.test(broker) || broker === suffix || broker.endsWith('.' + suffix))
    throw Error('请同时指定独立的服务主机名 SENN_REMOTE_BROKER 与遥控域 SENN_REMOTE_SUFFIX')
}
await mkdir('build', { recursive: true })
const options = {
  platform: 'node',
  bundle: true,
  target: 'node22',
  external: ['electron'],
  logLevel: 'info',
  loader: { '.css': 'empty' },
}
await build({
  ...options,
  entryPoints: ['desktop/main.ts', 'desktop/preload.ts'],
  format: 'cjs',
  outdir: 'build',
  outExtension: { '.js': '.cjs' },
})
await build({
  ...options,
  entryPoints: ['server/director/index.mjs'],
  format: 'esm',
  outfile: 'build/director.mjs',
  packages: 'external',
  define: {
    'import.meta.env.MODE': '"production"',
    'import.meta.env.remoteConfig': JSON.stringify(broker ? { broker, suffix } : null),
  },
})
await copyFile('desktop/icon.ico', 'build/icon.ico')
await build({
  entryPoints: ['src/remote/Phone.tsx'], bundle: true, minify: true,
  target: ['safari16', 'chrome108'], outfile: 'build/remote.js',
})

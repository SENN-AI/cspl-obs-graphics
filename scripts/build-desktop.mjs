import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'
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
  define: { 'import.meta.env.MODE': '"production"' },
})
await copyFile('desktop/icon.ico', 'build/icon.ico')
await build({
  entryPoints: ['src/remote/Phone.tsx'], bundle: true, minify: true,
  target: ['safari16', 'chrome108'], outfile: 'build/remote.js',
})

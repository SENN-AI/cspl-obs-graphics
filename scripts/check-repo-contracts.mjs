import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path, { join, posix, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

const PRIVATE_DIRECTORIES = new Set(['data', 'exports', 'backups', 'logs', 'qa', 'work'])
const PRIVATE_EXTENSIONS = /\.(pem|key|p12|pfx|mp4|mkv)$/i
const SKIPPED_MARKDOWN_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'work', '.git', 'releases'])

function normalizeRepoPath(value) {
  return value.replace(/\\/g, '/')
}

/**
 * @typedef {{ ok: boolean, errors: string[] }} AuditResult
 * @typedef {{ path: string, content: string }} MarkdownDocument
 */

/**
 * 契约 1：私有资料与密钥不得进入 Git。
 * @param {string[]} trackedFiles
 * @returns {AuditResult}
 */
export function auditPrivateTrackedFiles(trackedFiles) {
  const errors = []
  for (const raw of trackedFiles) {
    const file = normalizeRepoPath(String(raw)).replace(/^\.\//, '')
    const reason = matchPrivateReason(file)
    if (!reason) continue
    errors.push(
      `禁止追踪私有资料或密钥：${file}（命中 ${reason}）；请从 Git 移除并仅保留在本地隔离目录。`,
    )
  }
  return { ok: errors.length === 0, errors }
}

/**
 * 契约 2：Markdown 内部相对路径链接必须指向仓库内真实存在的路径。
 * @param {MarkdownDocument[]} documents
 * @param {(repoPath: string) => boolean} pathExists
 * @returns {AuditResult}
 */
export function auditMarkdownLinks(documents, pathExists) {
  const errors = []
  for (const document of documents) {
    const lines = stripFencedCode(String(document.content ?? '').split(/\r?\n/))
    lines.forEach((line, index) => {
      const visible = stripInlineCode(line)
      for (const rawTarget of extractLinkTargets(visible)) {
        const target = cleanLinkTarget(rawTarget)
        if (!target || isIgnoredLink(target)) continue
        const resolved = resolveRepoPath(document.path, target)
        if (resolved === null) {
          errors.push(`${document.path}:${index + 1} 相对链接越出仓库：${target}`)
          continue
        }
        if (!pathExists(resolved)) {
          errors.push(
            `${document.path}:${index + 1} 相对链接目标不存在：${target}（解析为 ${resolved}）`,
          )
        }
      }
    })
  }
  return { ok: errors.length === 0, errors }
}

/**
 * 契约 3：Markdown 中提及的 `npm run <script>` 必须在 package.json 的 scripts 中存在。
 * @param {MarkdownDocument[]} documents
 * @param {Record<string, string>} scripts
 * @returns {AuditResult}
 */
export function auditMarkdownNpmScripts(documents, scripts) {
  const errors = []
  const known = new Set(Object.keys(scripts ?? {}))
  for (const document of documents) {
    const lines = String(document.content ?? '').split(/\r?\n/)
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/\bnpm\s+run\s+([A-Za-z0-9][A-Za-z0-9_.:-]*)/g)) {
        const name = match[1].replace(/[.:-]+$/, '')
        if (!name || known.has(name)) continue
        errors.push(
          `${document.path}:${index + 1} 提及不存在的 npm 脚本：npm run ${name}`,
        )
      }
    })
  }
  return { ok: errors.length === 0, errors }
}

/**
 * 契约 4：README.md 中出现的发布版本号必须与 package.json 的 version 一致。
 * 明确标注为正式版/历史/旧版的链接视为已发布历史版本，不参与当前版本比对。
 * @param {string} readmeContent
 * @param {string} version
 * @returns {AuditResult}
 */
export function auditReadmeVersion(readmeContent, version) {
  const current = String(version ?? '').trim().replace(/^v/i, '')
  if (!current) {
    return { ok: false, errors: ['package.json 缺少 version，无法校验 README.md 版本。'] }
  }
  const content = String(readmeContent ?? '')
  const withoutHistorical = content.replace(
    /\[[^\]\n]*(?:正式版|历史版本?|旧版本?)[^\]\n]*\]\([^)\n]*\)/g,
    ' ',
  )
  const found = new Map()
  const record = (value, source) => {
    if (!value || found.has(value)) return
    found.set(value, source)
  }
  for (const match of withoutHistorical.matchAll(/\bv(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/g)) {
    record(match[1], `v${match[1]}`)
  }
  for (const match of withoutHistorical.matchAll(
    /\/releases\/(?:download|tag)\/v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/g,
  )) {
    record(match[1], `releases 链接 ${match[0]}`)
  }
  for (const match of withoutHistorical.matchAll(
    /CSPL-Director-([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)-x64(?:\.exe)?/gi,
  )) {
    record(match[1], `安装包文件名 ${match[0]}`)
  }

  const errors = []
  for (const [value, source] of found) {
    if (value === current) continue
    errors.push(
      `README.md 发布版本 v${value}（${source}）与 package.json version ${current} 不一致。`,
    )
  }
  if (!found.has(current)) {
    errors.push(`README.md 未标注当前发布版本 v${current}（package.json version 为 ${current}）。`)
  }
  return { ok: errors.length === 0, errors }
}

function matchPrivateReason(file) {
  const segments = file.split('/').filter(Boolean)
  if (segments.length === 0) return null
  const base = segments[segments.length - 1].toLowerCase()
  const directories = segments.slice(0, -1).map((segment) => segment.toLowerCase())
  const privateDir = directories.find((segment) => PRIVATE_DIRECTORIES.has(segment))
  if (privateDir) return `${privateDir}/`
  if (base === '.env.example') return null
  if (base === '.env' || base.startsWith('.env.')) return '.env'
  if (PRIVATE_EXTENSIONS.test(base)) return base.slice(base.lastIndexOf('.'))
  return null
}

function stripFencedCode(lines) {
  const result = []
  let fence = null
  for (const line of lines) {
    if (fence) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null
      result.push('')
      continue
    }
    const open = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/)
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = { char: open[1][0], length: open[1].length }
      result.push('')
      continue
    }
    result.push(line)
  }
  return result
}

function stripInlineCode(line) {
  return line.replace(/(`+)([\s\S]*?)\1/g, '')
}

function extractLinkTargets(line) {
  const targets = []
  const pattern = /!?\[(?:[^\[\]]|\[[^\[\]]*\])*\]\(((?:[^()]|\([^()]*\))*)\)/g
  for (const match of line.matchAll(pattern)) {
    const raw = match[1].trim()
    if (!raw) continue
    if (raw.startsWith('<')) {
      const end = raw.indexOf('>')
      targets.push(end === -1 ? raw.slice(1) : raw.slice(1, end))
    } else {
      targets.push(raw.split(/\s+/)[0])
    }
  }
  return targets
}

function cleanLinkTarget(raw) {
  let target = raw.trim()
  if (!target || target.startsWith('#')) return ''
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim()
  if (!target) return ''
  target = target.replace(/[?#].*$/, '')
  try {
    target = decodeURIComponent(target)
  } catch {
    // Keep the raw target when it is not valid percent-encoding.
  }
  return target.trim()
}

function isIgnoredLink(target) {
  if (target.startsWith('//')) return true
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)
}

function resolveRepoPath(fromFile, target) {
  const normalizedTarget = normalizeRepoPath(target)
  const absolute = normalizedTarget.startsWith('/')
  const base = absolute ? '.' : posix.dirname(normalizeRepoPath(fromFile))
  const joined = posix.normalize(posix.join(base, normalizedTarget.replace(/^\/+/, '')))
  if (joined === '..' || joined.startsWith('../')) return null
  return joined
}

function repoPathExists(repoRoot, file) {
  const absolute = path.resolve(repoRoot, file)
  const local = normalizeRepoPath(relative(repoRoot, absolute))
  if (local === '..' || local.startsWith('../') || path.isAbsolute(local)) return false
  return existsSync(absolute)
}

function gitTrackedFiles(repoRoot) {
  const result = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error((result.stderr || '').trim() || `git ls-files 退出码 ${result.status}`)
  }
  return result.stdout.split('\0').filter(Boolean)
}

function collectMarkdownFiles(repoRoot, trackedFiles) {
  const files = new Set()
  for (const file of trackedFiles) {
    if (/\.md$/i.test(file)) files.add(normalizeRepoPath(file))
  }
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (SKIPPED_MARKDOWN_DIRECTORIES.has(entry.name)) continue
      const fullPath = join(directory, entry.name)
      if (entry.isDirectory()) {
        walk(fullPath)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        files.add(normalizeRepoPath(relative(repoRoot, fullPath)))
      }
    }
  }
  walk(repoRoot)
  return [...files].sort()
}

function main() {
  let trackedFiles
  try {
    trackedFiles = gitTrackedFiles(REPO_ROOT)
  } catch (error) {
    console.error(`无法读取 git ls-files：${error.message}`)
    process.exitCode = 1
    return
  }

  const packageJson = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const markdownPaths = collectMarkdownFiles(REPO_ROOT, trackedFiles)
  const documents = markdownPaths.map((path) => ({
    path,
    content: readFileSync(join(REPO_ROOT, path), 'utf8'),
  }))
  const readmePath = join(REPO_ROOT, 'README.md')
  const readmeContent = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : ''

  const checks = [
    {
      name: '契约 1：私有资料与密钥不入 Git',
      result: auditPrivateTrackedFiles(trackedFiles),
    },
    {
      name: '契约 2：Markdown 内部相对链接有效',
      result: auditMarkdownLinks(documents, (repoPath) => repoPathExists(REPO_ROOT, repoPath)),
    },
    {
      name: '契约 3：Markdown 中 npm run 脚本存在',
      result: auditMarkdownNpmScripts(documents, packageJson.scripts),
    },
    {
      name: '契约 4：README.md 版本号与 package.json 一致',
      result: auditReadmeVersion(readmeContent, packageJson.version),
    },
  ]

  let failed = false
  for (const { name, result } of checks) {
    if (result.ok) {
      console.log(`通过  ${name}`)
      continue
    }
    failed = true
    console.error(`失败  ${name}`)
    for (const error of result.errors) console.error(`  - ${error}`)
  }
  if (failed) {
    console.error(`仓库契约检查未通过（共 ${checks.length} 项契约）。`)
    process.exitCode = 1
    return
  }
  console.log(`仓库契约检查全部通过（扫描 ${markdownPaths.length} 个 Markdown 文件）。`)
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main()

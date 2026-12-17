import { describe, expect, it } from 'vitest'
import {
  auditMarkdownLinks,
  auditMarkdownNpmScripts,
  auditPrivateTrackedFiles,
  auditReadmeVersion,
} from '../scripts/check-repo-contracts.mjs'

function existsIn(files: string[]) {
  const known = new Set(files)
  return (repoPath: string) => known.has(repoPath) || known.has(repoPath.replace(/\/$/, ''))
}

describe('契约 1：私有资料与密钥不入 Git', () => {
  it.each([
    ['data/state.json', 'data/'],
    ['exports/result.png', 'exports/'],
    ['backups/2026.json', 'backups/'],
    ['logs/server.log', 'logs/'],
    ['qa/report.md', 'qa/'],
    ['work/tmp.txt', 'work/'],
    ['config/.env', '.env'],
    ['.env.local', '.env'],
    ['remote/key.pem', '.pem'],
    ['certs/server.key', '.key'],
    ['certs/client.p12', '.p12'],
    ['certs/client.pfx', '.pfx'],
    ['recordings/final.mp4', '.mp4'],
    ['recordings/final.mkv', '.mkv'],
  ])('拦截被追踪的 %s', (file, hint) => {
    const result = auditPrivateTrackedFiles(['src/main.ts', file])
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain(file)
    expect(result.errors[0]).toContain(hint)
  })

  it('报错信息指明从 Git 移除并仅保留在本地隔离目录', () => {
    const result = auditPrivateTrackedFiles(['data/state.json', 'remote/key.pem'])
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(2)
    for (const error of result.errors) {
      expect(error).toContain('请从 Git 移除并仅保留在本地隔离目录')
    }
  })

  it('Windows 目录分隔符不能绕过私有目录检查', () => {
    const result = auditPrivateTrackedFiles(['.\\data\\state.json'])
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toContain('data/state.json')
  })

  it('合法源码与示例配置全部通过', () => {
    const result = auditPrivateTrackedFiles([
      'src/main.ts',
      'docs/operator/QUICK_START.md',
      'provision/README.md',
      '.env.example',
      'config/.env.example',
      'package.json',
    ])
    expect(result).toEqual({ ok: true, errors: [] })
  })
})

describe('契约 2：Markdown 内部相对链接有效', () => {
  const files = [
    'README.md',
    'docs/operator/QUICK_START.md',
    'docs/operator/REMOTE.md',
    'docs/design/CSPL_VISUAL_SYSTEM.md',
    'LICENSE',
    'src/director/appearance.css',
  ]

  it('断链返回失败并给出文件、行号与目标路径', () => {
    const result = auditMarkdownLinks(
      [{ path: 'README.md', content: '说明\n\n见 [x](docs/missing.md)。\n' }],
      existsIn(files),
    )
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('README.md:3')
    expect(result.errors[0]).toContain('docs/missing.md')
    expect(result.errors[0]).toContain('不存在')
  })

  it('合法相对链接、锚点、查询串与外部链接全部通过', () => {
    const content = [
      '# 标题',
      '[快速开始](docs/operator/QUICK_START.md)',
      '[带锚点](docs/design/CSPL_VISUAL_SYSTEM.md#颜色)',
      '[带查询](docs/operator/QUICK_START.md?plain=1#步骤)',
      '[外部](https://example.com/repo)',
      '[邮件](mailto:hello@example.com)',
      '[本地文件](file:///tmp/demo)',
      '[锚点](#标题)',
      '![许可](LICENSE)',
      '[`代码`](src/director/appearance.css)',
    ].join('\n')
    const result = auditMarkdownLinks([{ path: 'README.md', content }], existsIn(files))
    expect(result).toEqual({ ok: true, errors: [] })
  })

  it('相对路径按所在目录解析，并忽略围栏代码块中的示例', () => {
    const documents = [
      {
        path: 'README.md',
        content: [
          '```md',
          '[示例断链](does/not/exist.md)',
          '```',
          '[现场手册](docs/operator/REMOTE.md)',
        ].join('\n'),
      },
      {
        path: 'provision/README.md',
        content: '[现场手册](../docs/operator/REMOTE.md)\n```\n[x](../nope.md)\n```',
      },
    ]
    const result = auditMarkdownLinks(documents, existsIn(['docs/operator/REMOTE.md']))
    expect(result).toEqual({ ok: true, errors: [] })
  })

  it('拒绝越出仓库的相对链接', () => {
    const result = auditMarkdownLinks(
      [{ path: 'docs/operator/REMOTE.md', content: '[越界](../../../outside.md)' }],
      existsIn(files),
    )
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toContain('越出仓库')
  })

  it('按 POSIX 路径检查 Windows 文档的链接，并保留 CRLF 行号', () => {
    const result = auditMarkdownLinks(
      [{ path: 'docs\\operator\\REMOTE.md', content: '[快速开始](.\\QUICK_START.md)\r\n[越界](..\\..\\..\\outside.md)' }],
      existsIn(files),
    )
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('REMOTE.md:2 相对链接越出仓库')
  })
})

describe('契约 3：Markdown 中的 npm run 脚本存在', () => {
  const scripts = {
    check: 'npm run typecheck && npm run lint',
    'test:e2e': 'tsx scripts/verify-desktop.mjs',
    'export:check': 'node scripts/check-export-runtime.mjs',
  }

  it('拦截不存在的脚本并带文件名、行号与脚本名', () => {
    const result = auditMarkdownNpmScripts(
      [{ path: 'docs/guide.md', content: '运行 `npm run ghost-script` 即可。' }],
      scripts,
    )
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('docs/guide.md:1')
    expect(result.errors[0]).toContain('npm run ghost-script')
    expect(result.errors[0]).toContain('不存在')
  })

  it('合法脚本、中文标点与代码块引用全部通过', () => {
    const documents = [
      {
        path: 'docs/guide.md',
        content: [
          '```sh',
          'npm run check',
          'npm run test:e2e -- --auto',
          '```',
          '依次运行 npm run check、npm run export:check 和 `npm run test:e2e`。',
        ].join('\n'),
      },
    ]
    expect(auditMarkdownNpmScripts(documents, scripts)).toEqual({ ok: true, errors: [] })
  })

  it('忽略 <script> 等占位写法', () => {
    const result = auditMarkdownNpmScripts(
      [{ path: 'docs/guide.md', content: '把 <script> 换掉：npm run <script> 或 npm run <name>' }],
      scripts,
    )
    expect(result).toEqual({ ok: true, errors: [] })
  })

  it('同一文档中的多个缺失脚本逐一报告行号', () => {
    const result = auditMarkdownNpmScripts(
      [{ path: 'README.md', content: 'npm run missing-one\n\nnpm run missing-two' }],
      scripts,
    )
    expect(result.ok).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[0]).toContain('README.md:1')
    expect(result.errors[1]).toContain('README.md:3')
  })
})

describe('契约 4：README 版本号与 package.json 一致', () => {
  const current = '1.0.0-rc.5'
  const validReadme = [
    '# SENN Studio',
    '**[下载 Windows x64 候选版 v1.0.0-rc.5](https://github.com/SENN-AI/senn-studio/releases/download/v1.0.0-rc.5/CSPL-Director-1.0.0-rc.5-x64.exe)** · [预发布说明](https://github.com/SENN-AI/senn-studio/releases/tag/v1.0.0-rc.5) · [查看正式版 v0.3.0](https://github.com/SENN-AI/senn-studio/releases/tag/v0.3.0)',
  ].join('\n')

  it('版本一致的 README 通过，并忽略标注为正式版的历史链接', () => {
    expect(auditReadmeVersion(validReadme, current)).toEqual({ ok: true, errors: [] })
  })

  it('版本不匹配的 README 返回清晰错误', () => {
    const mismatch = validReadme.replaceAll('1.0.0-rc.5', '1.0.0-rc.4')
    const result = auditReadmeVersion(mismatch, current)
    expect(result.ok).toBe(false)
    const output = result.errors.join('\n')
    expect(output).toContain('v1.0.0-rc.4')
    expect(output).toContain(current)
    expect(result.errors[0]).toContain('不一致')
  })

  it('安装包文件名与当前版本不一致时失败', () => {
    const readme = validReadme.replace(
      'CSPL-Director-1.0.0-rc.5-x64.exe',
      'CSPL-Director-1.0.0-rc.3-x64.exe',
    )
    const result = auditReadmeVersion(readme, current)
    expect(result.ok).toBe(false)
    expect(result.errors.join('\n')).toContain('CSPL-Director-1.0.0-rc.3-x64.exe')
  })

  it('README 缺少当前发布版本时失败', () => {
    const result = auditReadmeVersion('# SENN Studio\n\n暂无发布说明。', current)
    expect(result.ok).toBe(false)
    expect(result.errors[0]).toContain(`v${current}`)
    expect(result.errors[0]).toContain('未标注')
  })
})

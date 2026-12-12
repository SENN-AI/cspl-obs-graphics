# 参与贡献

请先阅读 [README](README.md) 和[维护入口](SOURCE_OF_TRUTH.md)。涉及 UI、OBS 画面、动效或视觉素材时，请先完整阅读[视觉规范](docs/design/CSPL_VISUAL_SYSTEM.md)。

## 隔离开发

安装 Node.js 24 和 Git 后，在仓库根目录执行 `npm ci` 和 `npm run export:install`。以下 PowerShell 示例将开发数据放在一个新目录中。请先确认端口空闲。

```powershell
$env:CSPL_INSTALL_ROOT = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$env:PORT = '3292'
npm run dev
```

使用自动打开的桌面窗口，OBS 输出地址为 http://127.0.0.1:3292/render/live 。请勿让多个服务同时写入同一资料目录。

## 提交前检查

```sh
npm run check
npm run test:legacy
npm run test:e2e
```

桌面验收会创建独立资料目录并自动分配端口。涉及真实播出时，用单独的 OBS 场景检查输出尺寸、动画和音频录制轨道。

请勿提交比赛资料、上传素材、导出文件、个人配置、访问令牌、构建产物或本地验收记录。新增素材请说明来源与许可。

## Issue 与 Pull Request

报告问题时提供复现步骤、预期结果、实际结果、系统和 Node.js 版本。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。每个 PR 尽量聚焦一个主题，说明对控制台、播出画面和已有资料的影响，并补充对应测试和使用说明。

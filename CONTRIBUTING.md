# 参与贡献

请先阅读 [README](README.md) 和[维护入口](SOURCE_OF_TRUTH.md)。涉及 UI、OBS 画面、动效或视觉素材时，请先完整阅读[视觉规范](docs/design/CSPL_VISUAL_SYSTEM.md)。

## 隔离开发

在 Windows x64 或 Mac 安装 Git、Node.js 24 与 npm。两台机器各自克隆同一开发分支，在仓库根目录执行以下命令。Apple 芯片使用 arm64 Node，Intel 使用 x64。用 `node -p "process.platform + ' ' + process.arch"` 核对。

```sh
node senn setup
node senn dev
```

`setup` 使用 `npm ci`，含开发依赖和本机可选依赖，安装 Electron、Playwright Chromium，检查导出环境并构建。新克隆、更换架构或锁文件变更后重新执行。请勿跨设备复制 node_modules、构建目录、个人配置或工作库。

`dev` 重新构建并启动本机 Electron，终端显示新建的临时库和回环输出地址。开发数据保存在系统临时目录，不作为长期资料。要保留开发库，可按原流程同时指定独立的绝对路径 `CSPL_INSTALL_ROOT` 与空闲的非 3190 端口 `PORT` 后运行 `npm run dev`。勿让多个服务写入同一目录。

## Orca

在本机 Orca 中打开克隆目录。仓库跟踪 `orca.yaml` 和 `senn.js`，新工作区允许执行 setup 时会运行 `node senn setup`，完成后在「开发」执行 `node senn dev`。「预览与验收」显示 `node senn` 帮助。直接打开已有目录或跳过初始化时，手动执行上面的两条命令。确认 Orca 终端能找到 Node 和 npm。

无需 `.worktreeinclude`、远程主机或盘符配置。旧工作区如有同名本地脚本，切换分支前先在仓库外保留自己的版本，避免用旧复制规则覆盖仓库入口。

## 提交前检查

```sh
node senn check
```

在登录图形桌面的用户会话执行。该命令依次运行 `npm run check`（类型、Lint、测试和构建）、`npm run export:check`、`npm run test:legacy`、`npm run test:e2e`。桌面验收自动分配端口并在临时目录或指定的 `CSPL_E2E_ROOT` 下创建独立资料库，终端输出 evidence 路径。

Mac 首次验收时，确认导播台能粘贴赛程、⌘Z 撤销，打开终端给出的输出地址并核对画面。用菜单栏或 Dock 重新打开收起的主台，用「设置 → 退出导播台」退出，确认端口释放，再跑上述检查。涉及密钥的验收需要可用的登录钥匙串。手机遥控默认关闭，[自动证书和专项演练](docs/operator/REMOTE.md)使用 Windows 网络配置与测试工具，不是 Mac 本地开发的前提。

Windows x64 的 `node senn pack` 在 `releases/` 下独立打包，不发布。`npm run dist:win` 保留原输出路径。`npm run test:soak` 运行八小时稳定性测试。涉及真实播出时，用单独的 OBS 场景检查输出尺寸、动画和音频录制轨道。

请勿提交比赛资料、上传素材、导出文件、个人配置、访问令牌、构建产物或本地验收记录。新增素材请说明来源与许可。

## Issue 与 Pull Request

报告问题时提供复现步骤、预期结果、实际结果、系统和 Node.js 版本。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。每个 PR 尽量聚焦一个主题，说明对控制台、播出画面和已有资料的影响，并补充对应测试和使用说明。

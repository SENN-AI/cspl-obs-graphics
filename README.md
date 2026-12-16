# SENN Studio

[![CI](https://github.com/SENN-AI/senn-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/SENN-AI/senn-studio/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

SENN Studio 是一款面向电竞赛事的 Windows 导播台。一次粘贴全天赛程，按场次导入地图 BP，通过一个 OBS 浏览器来源播出画面和声音。比赛开始时点「进入比赛」即可交还游戏画面，无需逐回合填比分。导播台预览始终静音，编辑草稿不会改变正在播出的版本。

**[下载 Windows x64 候选版 v1.0.0-rc.5](https://github.com/SENN-AI/senn-studio/releases/download/v1.0.0-rc.5/CSPL-Director-1.0.0-rc.5-x64.exe)** · [预发布说明](https://github.com/SENN-AI/senn-studio/releases/tag/v1.0.0-rc.5) · [查看正式版 v0.3.0](https://github.com/SENN-AI/senn-studio/releases/tag/v0.3.0)

当前候选版安装后仍显示为「CSPL 导播台」。0.3.0 用户请按原版本的说明启动，升级前完整保留旧库。

## 第一次使用

1. 在 Windows x64 上运行对应版本的安装程序，安装到独立的程序目录。安装后从开始菜单或桌面打开「CSPL 导播台」。日常工作可离线进行。
2. 点「导入赛程」，粘贴当天的对阵与时间，检查差异后合并。仅临时播一场时可在「赛事管理」选「临时场」。
3. 在设置中复制输出地址。在 OBS 添加浏览器来源，关闭「本地文件」，填入 `http://127.0.0.1:3190/render/live`，设置 1920 × 1080、60 FPS，启用「通过 OBS 控制音频」，关闭「不可见时关闭来源」。
4. 点「本场对阵」核对 OBS 画面，用一段短录制检查声音和录制轨道。结束后从托盘退出软件。

[导播快速开始](docs/operator/QUICK_START.md)提供赛程示例、BP 导入、紧急操作及更新回退步骤。

## 日常操作

| 入口 | 用法 |
| --- | --- |
| 顶栏外观 | 默认 C「瑞士印记」。点 A「钛黑控制台」或 B「翡翠光幕」即可切换。本机会记住选择，OBS 播出画面保持不变 |
| 直播台 | 左侧选场、一键播出，也可切换到中场计时或混音器。右侧切换预览，点播出按钮上屏。预览下方可恢复上一版和导出 PNG |
| 赛事管理 | 选择赛季、七图池和战队。在主窗口或独立编辑窗口用标签页切换场次、粘贴 BP。点「设为本场」才会换场 |
| 赛事包装 | 设置赛事标识、画面文案、赞助商和中场内容 |
| 素材库 | 维护战队、别名、地图和播放列表。已上传的音乐和视频可跨赛事复用 |
| 迷你台 | 置顶控制暂停、胜利音乐、进入比赛和紧急停止 |
| 设置 | 开播检查、OBS 联动、动作、快捷键、资料库、脱敏日志和手动检查版本 |

## 资料与安全

默认工作库位于 `%LOCALAPPDATA%\CSPL-Director\Library`，设置页会显示实际目录。`data/` 保存本机 JSON、媒体和按日备份，`exports/` 保存 PNG。完整备份需另选独立目录。更新、迁移和回退前先退出正在使用该库的程序并保留原件。禁止让两个服务同时写同一资料库。

控制窗口由桌面应用打开。桌面接口和 OBS 输出只监听本机回环地址。OBS 联动、全局快捷键和外部控制默认关闭。本机触发接口需单独启用并携带密钥，请勿将控制接口、地址或凭据转发到公网。软件不会启动推流或录制。

RC5 的[手机遥控](docs/operator/REMOTE.md)默认关闭。此安装包未接入[项目证书服务](provision/README.md)，需由管理员按「高级方式」配置现场域名、手机信任的 HTTPS 证书和 `CSPL_REMOTE_DIR`。手机与电脑须在同一受信专网，扫码后还需电脑授权。仅遥控入口监听一张局域网网卡，退出即关闭。

## 源码与验证

Windows x64 和 macOS（Apple 芯片或 Intel）可分别在本机开发。各自安装 Git 和对应架构的 Node.js 24（含 npm），克隆含 `senn.js` 的分支，在仓库根目录执行。首次安装需联网下载依赖、Electron 和 Chromium，之后可独立开发，无需另一台电脑在线。

```sh
node senn setup
node senn dev
```

`setup` 按锁文件重装本机依赖并构建。每次 `dev` 使用新临时库和独立端口，输出地址看终端。请用「设置 → 退出导播台」退出，再运行 `node senn check`。Orca 新工作区可运行仓库的 setup，成功后直接执行 `node senn dev`。详见[隔离开发与验收](CONTRIBUTING.md)。

Windows 仍可使用「首次安装.bat」和「启动 CSPL OBS.bat」或 `npm start` 启动常规资料库。安装包只支持 Windows x64，Mac 仅提供源码开发流程。

详见[维护入口](SOURCE_OF_TRUTH.md)、[贡献指南](CONTRIBUTING.md)、[执行计划](docs/v1-execution.md)、[安全政策](SECURITY.md)及[素材说明](NOTICE.md)。项目代码采用 [MIT 许可](LICENSE)。

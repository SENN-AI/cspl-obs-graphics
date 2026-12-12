# CSPL OBS Graphics

[![CI](https://github.com/SENN-AI/cspl-obs-graphics/actions/workflows/ci.yml/badge.svg)](https://github.com/SENN-AI/cspl-obs-graphics/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

给电竞赛事导播用的本机控制台。在浏览器里准备下一场比赛，通过一个 OBS 浏览器来源播出赛程、对阵、地图 BP 和中场画面。编辑草稿时，观众看到的画面保持不变。

| 画面 | 导播可以做什么 |
| --- | --- |
| 赛程预告 | 安排 1–4 场，选择一场作为当前比赛 |
| 本场对阵 | 核对时间、赛制、战队和 Logo |
| 地图 BP | 导入 BO1、BO3、BO5 文本，配置地图、阵营和流程音频，按需重播 |
| 中场挂机 | 播放视频、控制倒计时，显示赛程、公告和赞助商 |

控制台预览静音。暂停和胜利提示音从 OBS 输出，可以独立于模板播放。编辑预览和播出版本都能导出 1920 × 1080 PNG。

## 第一次运行

准备 [Node.js](https://nodejs.org/) 和 Git，推荐 Node.js 24 LTS。首次安装需要联网下载依赖和 Chromium。日常使用在本机完成，无需登录。

```sh
git clone https://github.com/SENN-AI/cspl-obs-graphics.git
cd cspl-obs-graphics
npm ci
npm run setup
npm start
```

Windows 用户也可以在取得源码后双击 **首次安装.bat**，完成后双击 **启动 CSPL OBS.bat**。如果从 GitHub 下载源码，请先完整解压。

1. 打开 [导播控制台](http://127.0.0.1:3190/control)，在「开播准备」录入双方，填写第一场赛程并设为本场。
2. 在 OBS 添加浏览器来源，取消「本地文件」，填入 `http://127.0.0.1:3190/render/live`，设置 1920 × 1080、60 FPS。关闭「不可见时关闭来源」。
3. 检查直播台预览，点击「同步并显示」。需要声音时启用「通过 OBS 控制音频」，用一段短录制检查画面和录制轨道。
4. 结束时，进入「设置与帮助」停止服务。仅关闭浏览器标签页会让服务继续运行。

详见[导播快速开始](docs/operator/QUICK_START.md)。服务只监听本机回环地址，请勿将控制接口转发到公网。

## 数据与更新

默认资料目录是项目根目录。`data/` 保存状态和上传的素材，`exports/` 保存导出图片。设置 `CSPL_INSTALL_ROOT` 可以指定独立的资料根目录。`PORT` 只改变监听端口，无法隔离资料。

**更新前先停止服务，将 data 和 exports 完整备份到项目以外。** 如果使用 Git 克隆了公开仓库并跟踪 master，在项目目录按顺序执行以下命令。某一步失败就先停止，保留原有备份。

```sh
git pull --ff-only
npm ci
npm run setup
npm start
```

从旧版或下载的源码迁移时，请在另一个空目录安装新源码。首次启动前，将备份的 `data/` 和 `exports/` 复制到新资料根目录。目标已有资料时不要覆盖或合并。确认资料库和画面正常再停用旧目录。旧版缺少赛程场数字段时按四场读取。

每次更新后刷新控制台，在 OBS 浏览器来源属性中点击「刷新当前页面缓存」。如需恢复旧版，请使用对应的旧程序和更新前的资料备份。

## 开发与检查

项目使用 React、TypeScript、Vite、Express、Socket.IO 和 Playwright。开发环境要求 Node.js `^20.19.0 || >=22.12.0`。安装依赖后，使用 `npm run dev` 开发。建议指定独立的 `CSPL_INSTALL_ROOT` 和端口。

| 命令 | 用途 |
| --- | --- |
| `npm run setup` | 重新构建前端，安装并检查 Chromium |
| `npm run check` | 类型检查、测试、生产构建 |
| `npm run test:e2e` | 用隔离资料目录和浏览器验收生产构建 |
| `npm run export:install` | 补装 Playwright 匹配的 Chromium |
| `npm run export:check` | 检查 PNG 导出依赖 |

[贡献指南](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [安全报告](SECURITY.md) · [视觉规范](docs/design/CSPL_VISUAL_SYSTEM.md)

## 许可

项目采用 [MIT 许可证](LICENSE)。标识、素材和第三方依赖的说明见 [NOTICE.md](NOTICE.md)。

# CSPL 项目维护入口

## 验证当前状态

优先核对桌面设置中的程序版本、实际资料目录、导播台保存状态和输出回执，再检查 OBS 画面与录制音轨。工作库中的 data/state.json、data/assets 和 exports 以本机实际内容为准。历史交接与旧验收记录不能用于证明当前状态。

## 代码入口

- desktop/main.ts、settings.ts、storage.ts 和 capture.ts 管理窗口、托盘、密钥、迁移与 PNG 导出。
- src/director 连接直播台、独立编辑窗口、迷你台和输出页。src/season 处理赛季与导入。src/media 管理输出播放器与混音器。
- src/shared 中的 state.ts、draft-content.mjs、control-workflow.ts、draft-validation.mjs、bp-import.ts 和 reconcile.mjs 负责共享数据、内容比较、上屏校验、BP 和编辑合并。
- server/index.mjs 管理本机回环服务、持久化和计时。server/director 执行草稿保存、动作、输出投影和回执处理。server/broadcast 只处理显式开启的 OBS 联动及步骤调度。
- 可选的[手机遥控](docs/operator/REMOTE.md)由 server/remote 提供独立 HTTPS 和 WSS 服务。src/director/RemoteSettings.tsx 管理电脑授权，src/remote 是独立构建的手机操作页。
- src/main.tsx 保留共用画面渲染器与旧版回归入口。旧版浏览器控制页仅用于隔离兼容测试。
- [视觉规范](docs/design/CSPL_VISUAL_SYSTEM.md)约束控制台、模板、素材与动效。

源码版本和启动命令以 package.json、package-lock.json 与 scripts 为准，已发布版本按 Git 标签和 GitHub Releases 核对。开发时同时隔离 CSPL_INSTALL_ROOT 和 PORT。操作见[使用说明](README.md)及[导播快速开始](docs/operator/QUICK_START.md)。

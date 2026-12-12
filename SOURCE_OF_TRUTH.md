# CSPL 项目维护入口

## 功能与数据

按以下顺序核对现状。

1. 运行中的 `/api/runtime`、`/api/state`、OBS 浏览器来源画面和录制轨道。连接数只表示输出页已接入。
2. 资料根目录中的 `data/state.json`、`data/assets/` 和 `exports/`。默认使用源码根目录，可设置 `CSPL_INSTALL_ROOT`。服务运行中不要手工改写。
3. 当前分支源码、测试和依赖锁文件。
4. [使用说明](README.md)、[导播快速开始](docs/operator/QUICK_START.md)及控制台离线帮助。

## 代码入口

- `src/shared/state.ts` 维护状态结构、默认值和模板间的数据复用。
- `src/shared/draft-content.mjs`、`control-workflow.ts`、`draft-validation.mjs` 负责内容比较、操作语义与上屏校验。
- `src/shared/bp-import.ts` 负责 BO1、BO3、BO5 及旧格式的原子导入。
- `server/index.mjs`、`server/state-normalize.mjs`、`server/state-backup.mjs` 管理本地 API、持久化、旧状态、故障备份、播出调度与导出。
- `src/main.tsx`、`src/product-panels.tsx`、`src/use-remote-state.ts` 管理控制台、渲染、连接恢复和输入冲突。
- [视觉规范](docs/design/CSPL_VISUAL_SYSTEM.md)规定赛事画面与素材风格。

## 版本与验收

源码版本按 `package.json` 和 `package-lock.json` 核对。公开版本对应 Git 标签和提交。生产模式下 `/api/runtime` 的 buildId 来自前端入口文件的摘要，供排查页面缓存使用。开发模式显示 development。

命令以 `package.json` 和 `scripts/` 为准。构建、自动化检查、目标电脑更新及真实 OBS 录制分别核验。未检查的环节不能依据历史记录推定通过。

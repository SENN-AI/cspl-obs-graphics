# CSPL 约定

- 接手/版本/状态见 SOURCE_OF_TRUTH.md，操作见 README.md。
- OBS 播出模板/CSPL 赛事包装前完整读 docs/design/CSPL_VISUAL_SYSTEM.md 并在进度说明中确认；桌面控制台两套外观（暗黑默认、浅白）统一继承简洁圆角左轨排版，在「设置 → 外观与包装」切换，独立维护于 src/director/appearance.css。
- 单机 OBS Browser Source+本机 JSON 架构；仅公开源码和单一 Windows x64 安装程序，不生成双分享包。
- 历史交接/迁移/本地验收不作功能或状态依据；版本以 package.json、Git 标签、Releases 为准。
- data/、exports/、本机备份、私有配置、密钥、录制、验收资料留本地，不入 Git。
- 开发验收隔离：优先 node senn dev/node senn check；自定义库须设独立绝对路径 CSPL_INSTALL_ROOT 和非 3190 PORT。
- 已有资料电脑更新前停服备份；源码更新后完整构建、核对 data/、exports/ 不变；迁移先独立目录验证。
- 验收后清理临时环境并保留产物。

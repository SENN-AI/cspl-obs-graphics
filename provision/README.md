# 项目方的一次性部署

适合小规模单实例。导播现场只需要已注入两个公开主机名的构建。仓库不含实际域名、令牌、账户或已签发的证书。部署需要域名所有者确认、Cloudflare DNS、独立的 Linux 主机、HTTPS 入口、CA 条款许可与运维负责人。下列生产步骤涉及联网与真实变更，仅限获准的管理员。

1. 为遥控单独准备一个 Cloudflare 托管的注册域，避免与主站共享签发额度、Cookie 和 DNS 权限。指定其中一段专用后缀作为 SENN_REMOTE_SUFFIX，不放其他业务、通配记录或代理。另用后缀之外的服务主机名 SENN_REMOTE_BROKER 指向 Caddy，直连，禁止其他代理伪造来源。检查 CAA 允许 Let's Encrypt。创建只限该区 DNS 读写的 API Token，能限制出口 IP 时一起限制。保存 token 原文在服务机 /etc/senn-lease/cloudflare，仅 root 可读。不要交给桌面、仓库或 CI。
2. 将本目录部署到 /opt/senn-lease，使用 Python 3.13 执行 `python3 -m venv venv` 和 `venv/bin/python -m pip install -r requirements.txt`。安装 senn-lease.service 至 /etc/systemd/system，准备权限 0600 的 /etc/senn-lease/production.env，每行一个变量，分别填写 CF_ZONE_ID、SENN_SUFFIX（同 SENN_REMOTE_SUFFIX）、ACME_EMAIL、ACME_AGREE=yes（审核并同意条款后）及 CA_MODE=staging。用 `systemctl daemon-reload` 和 `systemctl enable --now senn-lease` 启动。不要映射 8741，机上只允许可信本地进程。单进程独享 /var/lib/senn-lease，持久化账户密钥与 SQLite。切换测试和正式环境必须分开状态目录、区域、后缀与凭据，不能共用数据库或账号。
3. 给 Caddy 进程设置 SENN_REMOTE_BROKER，采用本目录 Caddyfile，先验证配置再加载。仅公开 HTTPS 登记接口，不开管理页面、跨域、调试日志或请求体采集。Caddy 自身也须有受信证书，默认自动 HTTPS 会联系公众 CA。先在独立测试区验证 DNS 更新、清理与签发。预发布 CA 不受手机信任，不能借此跳过信任检查。正式环境使用单独配置 CA_MODE=live，先小范围验证手机实机。
4. 发布方在运行 `node senn pack` 的构建进程中设置 SENN_REMOTE_BROKER 和 SENN_REMOTE_SUFFIX，均为小写 ASCII 完整域名，不带协议、端口和路径。GitHub Windows 构建使用同名仓库变量。scripts/build-desktop.mjs 仅注入这两个非秘密值，缺一或不合法时构建失败，两项都空则禁止自动服务。使用成品实测现场 DNS、二维码、手机授权、撤权与 OBS。无需为用户电脑配置环境变量。
5. 回退时先停止分发、恢复先前受信构建或使用高级现场配置。关闭自动遥控，等待租约清理。服务异常时先关闭 Caddy 登记路由，保留单实例清理任务并检查日志。确认清理后停止服务，核查区内仅带 SENN remote v1 标记且属于专用后缀的残留 A、挑战 TXT，按变更授权清理。撤掉 Token，保留受限的状态备份，必要时按 CA 流程吊销。不要直接丢弃数据库或切换后缀。客户端密钥在 Windows 用户配置目录的 remote-identity.json 中受 safeStorage 保护，损坏时先退出、隔离保留旧文件，由管理员重置后重新登记，消耗新额度。

## 网络与成本

- 每机随机 P-256 密钥公钥摘要派生主机名，服务校验证书请求、唯一 SAN 和 CN、地址、签名与递增时间戳。仅登记 RFC1918 IPv4。A 记录 DNS only，TTL 60 秒。定时续租约 3 分钟，未续约 10 分钟后每分钟清理，正常关闭优先即时释放，仍受 DNS 缓存影响。证书剩余三分之一时，开启中的桌面触发自动续期。未开启不联网。失败时客户端退避至最长 3 分钟，签发失败每机至少等待一小时。检查日志中的签发、租约和清理失败，监测服务连通性、时间同步、磁盘、DNS 限额、CA 配额和域名到期。
- 公开发行无法把客户端内置秘密作为准入证明。每个 IPv4 /24 或 IPv6 /56 每分钟最多 60 次请求，每天最多登记 3 个新身份。滚动七天新身份最多 25 个，首次订单最多 28 次，全部订单最多 40 次，同一主机一天最多两次、七天最多四次。最多并行两个订单。保守预算含失败，遭遇分布式滥用仍会拒绝新机，扩大规模前先做入口限流、容量申请和告警。不得靠换域名绕过 CA 限制。
- 运营方能看到来源 IP、私网地址、公开证书申请和时间。数据库保存来源网段摘要、时间额度、主机、租约地址和公开证书，地址随清理移除，停用身份保留最多约 120 天。DNS 公开随机主机名和内网地址，公开证书可进入透明度日志。手机和电脑间的 HTTPS/WSS 直接在局域网传输，服务不代理控制或媒体。成本包括域名续费、DNS/API 配额、主机、备份、滥用处置和监控。
- 参考 [RFC 8555](https://www.rfc-editor.org/rfc/rfc8555.html)、[ACME Python 客户端](https://acme-python.readthedocs.io/en/stable/api/client.html)、[DNS-01 与传播](https://letsencrypt.org/docs/challenge-types/)、[签发限额](https://letsencrypt.org/docs/rate-limits/)、[Cloudflare DNS API](https://developers.cloudflare.com/api/dns/records/methods/create/)、[记录 TTL](https://developers.cloudflare.com/dns/manage-dns-records/reference/ttl/) 和 [Electron 安全存储](https://www.electronjs.org/docs/latest/api/safe-storage)。

## 隔离演练

沿用[现场手册](../docs/operator/REMOTE.md)的 Node 24、OpenSSL、Firefox 和 Chromium。另在独立临时目录用 Python 3.13 建 venv，安装本目录 requirements.txt 和仅测试用的 dnslib==0.9.26。CSPL_TEST_PYTHON 指向该解释器。运行以下命令，在打包后指向 CSPL_TEST_EXECUTABLE 重做终端验收。

```powershell
npm run build
& $env:CSPL_TEST_PYTHON -B provision/test_authorization.py
npm run test:remote
npm run test:remote -- --auto
node --import tsx scripts/verify-provision.mjs
```

验收模式仅允许回环，自动测试由 scripts/remote-lab.py 启动隔离 HTTPS ACME 测试 CA、Cloudflare 兼容离线端和 UDP DNS，桌面检查合成网卡的 A 记录，浏览器仅在临时配置内把测试名映射回环。测试 CA 通过 DNS-01 校验后真实签署 CSR。专项比对构建变量、构建输出与成品 ASAR，另验无配置时拒绝、DNS 不通无二维码、续期热换、缓存写失败再恢复、60 秒过期、待确认防抢占、断网保持、同地址切换网络配置、旧手机凭据失效、清理、重启复用和离线到期。演练会故意留下非托管 TXT，预期报一次 TXT cleanup pending 并仍删除过期地址。测试不代表正式供应商、公众链、路由器、手机、无线或 OBS 验收。

正式版只在开启自动遥控时运行隐藏的系统 Windows PowerShell，使用只读 CIM 查询本机连接配置。配置名、网卡标识和网络类别用于本机换网判断，不提交给项目服务。若企业策略禁用该查询，请使用高级配置。若两地被 Windows 识别为完全相同的连接配置且地址未变，切换前请主动关闭遥控。

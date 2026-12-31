# FedEx / UPS 轨迹同步与上线

## 已实现范围

- FedEx 按订单原供应商 profile 查询轨迹，支持 Ship-API Direct 和 FedEx 官方 Track API。UPS Official 用原 profile 的 OAuth 令牌逐箱查询 UPS Tracking。轨迹查询只读，不改变订单、余额或面单状态。
- Worker 每分钟检查待同步目标，首次为最近 90 天已生成面单的订单补建目标；面单待揽收每 2 小时、在途每 1 小时查询。已妥投、已退回和已取消订单停止自动查询。异常暂存上次成功轨迹，按 15 分钟起指数退避（最多 24 小时）。
- 管理员可在订单详情请求刷新，单票 5 分钟冷却；客户门户和 Open API 只读取持久化结果，不触发承运商请求。
- 同一订单可以有多条承运商运单号轨迹；UPS 关联箱号，FedEx 优先使用面单运单号，缺失时使用订单主单号。按扫描时间、状态码、描述及地点生成事件去重键。
- 统一状态：`LABEL_CREATED`、`IN_TRANSIT`、`OUT_FOR_DELIVERY`、`DELIVERED`、`EXCEPTION`、`RETURNING`、`RETURNED`、`UNKNOWN`；无面单时接口返回 `PENDING` 和空数组。同步状态独立表示 `PENDING`、`PROCESSING`、`READY`、`NO_EVENTS`、`ERROR`、`STOPPED`。

## 服务器首次升级（含数据库变更）

`update-production.sh` 发现 `apps/api/prisma/` 变化时会主动停止；**不能直接反复执行更新脚本**。数据库和生产凭据不得复制到本地仓库。应先在服务器审阅 `apps/api/prisma/migrate-shipment-tracking.sql`，确认 PostgreSQL 备份可恢复，再进入维护窗口。以下命令使用现有服务器 Compose：

```bash
cd ~/movixfreight
git status --short
git fetch origin main
git diff HEAD..origin/main -- apps/api/prisma/
git pull --ff-only origin main
dc() { docker compose --env-file .env.production -f docker-compose.server.yml "$@"; }
dc build api worker admin-web customer-web
```

先停止 API 阻止新单，等待现有面单任务完成，再停 Worker。**如果有 `GENERATING` 或 `PROCESSING`，先核查，不能中断正在调用承运商的请求。**

```bash
dc stop api
dc exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT count(*) AS dispatch_processing FROM "ShipmentDispatchJob" WHERE status = 'PROCESSING';
SELECT count(*) AS carrier_generating FROM "Order" WHERE "shipmentStatus" = 'GENERATING';
SQL
```

两个计数均为 0 后继续。备份脚本的输出应存在且非空；仍需遵守现有本机备份的灾备限制。

```bash
dc stop worker
BACKUP_DIR="$HOME/movix-backups" bash infra/scripts/backup-production.sh
dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < apps/api/prisma/migrate-shipment-tracking.sql
dc up -d --no-deps api worker admin-web customer-web
curl -fsS http://127.0.0.1:3340/api/health/ready
dc logs --tail=100 api worker
```

迁移仅添加轨迹目标和事件表，不修改历史订单、面单、账务流水。新 Worker 启动后会自动为最近 90 天符合条件的历史订单补建轨迹目标并实际访问承运商 Track API，**不会重新打单**。如同一批部署还包含别的未执行 Prisma 增量迁移，必须先逐一审阅并执行，不能只执行此 SQL。若迁移失败，保持旧服务停机并核查数据库；不要运行 `db push --accept-data-loss`、清库或 `down -v`。

## 验收与边界

### 启用 FedEx 官方查件

1. 在 FedEx Developer Portal 准备含 **Basic Integrated Visibility（Track API）** 的项目，获取与供应商环境对应的项目 Client ID 和 Client Secret。对外公开查件页可以凭单号查件，系统调用 Track API 时需要项目 OAuth 凭据。[FedEx Track 文档](https://developer.fedex.com/api/en-us/catalog/track/v1/docs.html)、[FedEx OAuth 文档](https://developer.fedex.com/api/en-us/catalog/authorization/v1/docs.html)
2. 在服务器的 `config/connectors.production.json` 中，在 `fedexRelay.profiles.<供应商连接编号>` 内添加以下字段。供应商连接编号以后台配置为准。本地测试可在被 Git 忽略的 `config/connectors.local.json` 中配置对应 Sandbox profile。

   ```json
   {
     "officialTracking": {
       "clientId": "FedEx 项目 Client ID",
       "clientSecret": "FedEx 项目 Client Secret"
     }
   }
   ```

3. 更新服务后，在后台选择一票已揽收且官网可查的既有 FedEx 运单，点击「刷新轨迹」。比对扫描时间、地点和状态，再调用 Open API 的轨迹接口确认事件可读。

设置 `officialTracking` 的 profile 会直接向对应环境的 FedEx 官方域名获取令牌和查询轨迹。省略该字段的 profile 继续使用 Ship-API Direct。后台技术信息会分别显示官方 OAuth、官方查件和中转站查件的 HTTP 错误。上述配置只用于查询轨迹，原 Ship-API Direct 配置仍用于打单、报价和取消运单。这次查件路径更新无需数据库迁移。

### 2026-12-09 FedEx Track 联调结果

- 生产环境两票已生成面单的运单通过中转站 Track 均返回 HTTP 403、`FORBIDDEN.ERROR`，因此 Worker 无法取得轨迹；返回码来自用户提供的服务器只读诊断结果。
- 本地 Sandbox 使用同一中转站令牌，Rate 只读请求返回 HTTP 200，Track 请求（包括补充 `Accept`、`x-locale` 请求头，以及空请求体对照）均返回 HTTP 403、`FORBIDDEN.ERROR`。本地令牌直连 FedEx Sandbox 返回 HTTP 401，不能用来验证 FedEx 官方 Track 权限。
- Ship-API Direct 公开的 [FedEx 接入指南](https://ship-api.com/direct/fedex) 确认：所有 FedEx 请求保留官方路径，使用 `https://direct.ship-api.com/fedex` 作为基础地址，另加 `ship-api-authorization: Bearer ...`；OAuth 令牌及标准 `Authorization` 头仍按指南发送。代码中的 Track 地址及认证头符合这份指南，FedEx 官方 Track 请求体也一致。指南没有给出 Track 单独开通条件或成功响应样本；现有 403 仍需由中转站确认是其账号权限、转发配置还是下游 FedEx Track 授权。
- 按该指南重新执行本地只读测试：Sandbox OAuth 返回 HTTP 200、取得令牌；`POST /fedex/track/v1/trackingnumbers` 查询示例号返回 HTTP 403、`FORBIDDEN.ERROR`，没有轨迹结果。

分别选一票既有 FedEx 和 UPS 生产面单，管理员详情点击“刷新轨迹”，等待 Worker 完成后比对承运商官方页面的扫描时间、地点及逐箱运单号。再用归属客户的 API Key 调用 `GET /api/open/v1/shipments/ORD-…/tracking`，确认只返回本客户数据；其他客户订单必须 `404`。Sandbox 结果不代替生产验收。

生产账号若尚未开通 Track API 权限，系统保留旧扫描记录并显示同步失败；不要因轨迹失败而重新创建或取消运单。当前实现不提供客户主动刷新、Webhook 或历史超过 90 天的自动补建。订单状态和财务状态不随轨迹自动修改。

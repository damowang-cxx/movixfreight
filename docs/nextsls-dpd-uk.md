# 新智慧 TMS DPD 英国国内接入

## 范围

一个 `NEXTSLS_DPD_UK` 供应商连接、一条 GB 默认路由、一个客户可见的中性名称服务。默认路由填写 `001`；报价和创建订单时根据收件邮编选择实际 `001` 或 `002`，两者保留为字符串。所选代码、邮编规则版本及命中项保存到订单路由快照。已有的偏远附加费模板与本规则独立。

## 邮编规则

代码内置的 DPD 两日／Highlands 候选区段见 `nextsls-dpd-routing.ts`。来源：[DPD Online Highlands and Islands FAQ](https://send.dpd.co.uk/FAQ)、[DPD Two Day postcode sheet](https://www.carparts4less.co.uk/staticfiles/DPD_2%20Day_postcodes.pdf)、[DPD 客户门户服务限制指南](https://help.dpd.co.uk/mydpd/user_guides/Customer%20Portal%20User%20Guide%201.0%20%281%29.pdf)。这三份公开资料并不完全一致，而且 `001/002` 是渠道商的服务代码；正式大批量启用前须用该供应商的实际接口结果验证边界邮编。

供应商业务参数 `postcodeOverrides` 可逐行或以逗号分隔覆盖：

```text
002 AB31-38
001 AB31
001 EXACT AB31 2CD
```

精确邮编优先于邮区区段；区段越窄优先级越高。其余有效英国邮编走 `001`。修改覆盖规则后，新订单使用新规则，旧订单继续使用原快照。

## 部署与配置

1. 在目标数据库执行 `pnpm db:migrate:nextsls-dpd`，然后运行 `pnpm db:generate` 并部署新 API。迁移语句可重复执行。
2. 复制 `config/connectors.local.example.json` 中的 `nextslsDpd` 结构到实际连接配置文件。配置真实 `token` 和英国发件地址；供应商连接编号须等于 `profiles` 的键。`baseUrl` 固定为 `https://dfscom.nextsls.com`。不要把真实 token 写入仓库。
3. 在 DPD 渠道下新建 `NEXTSLS_DPD_UK` 供应商连接，创建一个客户可见的“DPD 英国国内”服务及一条 GB 默认路由，路由代码填 `001`。
4. 分别建立 `carrierServiceCode=001` 和 `carrierServiceCode=002` 的有效供应商成本表，填入各自价格矩阵，并配置服务利润表。缺少任何一类成本时，对应邮编无法报价，也不会建单。
5. 用普通、苏格兰 Two Day、北爱 `BT` 邮编分别试算和小批量下单，核对供应商确认的服务、逐箱面单及账单成本。

## 利润版本与双成本矩阵

`001`、`002` 共用同一个服务利润版本。实际报价先按邮编选对应成本表，再应用服务的默认利润或 GB 国家例外利润；利润版本中原有的 `sourceCostVersionId` 只影响普通驱动的矩阵预览，不限制下单取成本。

新智慧 DPD 的利润版本不再要求单选映射成本表。展开利润版本时，系统同时展示同一供应商下、币种相同、有效期与利润版本重叠、状态为正常或计划的 `001/002` 成本矩阵，并标明各自适用重量和箱数。导出 Excel 按每个成本表生成独立工作表。缺少某个服务的成本表或价格矩阵时，页面提示补充。

例如 `001` 成本 5 GBP、`002` 成本 8 GBP，利润为每票固定加价 1 GBP，则对应基础报价为 6 GBP 和 9 GBP。当前两种服务使用同一套利润规则；不会因为选中不同成本表而自动设置不同的利润。

## 参考号与面单

新建系统订单号缩短为 `ORD-` 加 12 位随机十六进制字符，共 16 字符。新智慧的 `client_reference` 使用该订单号，逐箱 `number` 使用 `P0001`、`P0002` 等短编号，并将对应关系保存在订单路由快照。历史订单保持原订单号和参考号，不重建、不改号。

创建成功后先保存供应商 `shipment_id` 和已受理标记，后续面单、查单与取消使用保存的供应商编号；没有编号时按原参考号查询。创建请求超时或断连时只查询同一参考号，不自动再次创建。已受理但面单失败的订单，必须向供应商确认取消后才能退款，避免把面单失败当成未提交成功。

末端转单号和逐箱 PDF 由 `get_labels` 获取；`relabel=1` 的系统标签不当作最终 DPD 面单。正常响应但面单、转单号尚未齐全时继续轮询，超过 24 小时转人工核查。已取消状态或供应商明确拒绝不会继续轮询。

面单允许从 `https://dfscom.nextsls.com` 和 `https://mw.nextsls.com` 下载；实测返回的 `http://mw.nextsls.com` 地址自动升级为 HTTPS。其他可信 HTTPS 域名须显式加入连接配置 `labelHosts`。仅 `dfscom.nextsls.com` 的下载请求携带 API token，下载校验 PDF 标识和大小。

## DPD 面单账号方电话处理

新智慧 DPD 最终面单下载后、写入 `ShipmentLabel.content` 前，自动删除 Sender 区域 `Phone:02073790344` 中的 **11 位数字**，保留 `Phone:`、公司地址、`Account`、转单号、页面尺寸和条码。处理不改变发给新智慧的下单请求，也不修改供应商端订单。其他驱动不经过此处理。

实现为 Node Worker 调用离线 Python/pypdf 处理器，通过字体 ToUnicode 映射识别已验证 DPD 版式中的逐字 `Tj` 指令，只移除目标数字的文字绘制指令，再完整重写 PDF；不覆盖白块、不做 OCR、不将条码转图片。重新打开输出，检查页面数量/尺寸及提取文字仅减少目标号码。已处理面单可重复输入，其他电话号码保持不变。

仅处理已验证的文本版式；图片面单、未知字体/布局、目标号码出现在不支持的位置、PDF 无法解析或处理器超时等情况，会阻止面单入库和发布，订单记录本地处理失败原因。不会回退返回原件，不会自动重新下单；已保存的供应商受理回执保留，须按原运单号人工核查。多箱订单逐张处理以控制峰值内存，全部通过后才在同一事务中入库。客户网页和开放 API 均读取入库后的内容，每次下载不重新处理。

处理脚本为 `apps/api/scripts/nextsls_dpd_label.py`，依赖锁定在 `apps/api/scripts/nextsls-pdf-requirements.txt`。Dockerfile 在构建阶段安装 Python 和依赖、运行无网络/无数据库的合成 PDF 测试及编译后 Node→Python 测试，运行镜像包含所需 Python 环境。无需在宿主机手动安装 Python，也无需修改 `connectors.production.json`。非 Docker 部署需自行安装同一依赖，并可用 `NEXTSLS_DPD_PYTHON` 指向 Python 可执行文件。

### 本次服务器更新

本次不修改数据库结构，不需要 SQL 迁移。先将包含本次改动的代码提交并推送到服务器使用的发布分支，再在服务器执行项目现有更新脚本（默认 `origin/main`）：

```bash
cd /home/ubuntu/movixfreight
bash infra/scripts/update-production.sh --yes
```

该脚本会检查未提交改动、处理中任务及数据库变更，备份数据库，快进同步代码，重新构建并更新服务，最后检查就绪状态。处理中任务导致拦截时，等待其完成；卡住的旧测试任务按下文“暂停面单任务”流程处理，不直接改订单状态或重提供应商订单。

更新后验证两个容器内的实际 Python 环境和离线处理链路（仅使用合成 PDF，不创建订单、不调用供应商）：

```bash
dc() {
  docker compose --env-file .env.production -f docker-compose.server.yml "$@"
}

dc ps
for service in api worker; do
  dc exec -T "$service" /opt/nextsls-pdf/bin/python -c 'import pypdf; print(pypdf.__version__)'
  dc exec -T "$service" node apps/api/test/nextsls-dpd-label-built-smoke.cjs
done
curl --fail http://127.0.0.1:3340/api/health/ready
dc logs --tail=100 api worker
```

预期 Python 依赖版本为 `7.3.1`，处理链路打印 `PASS`。更新后收到的新面单会自动处理；已入库的历史面单不会被本次发布重写，客户之前已下载的副本也不会改变。不要为处理历史面单重新调用 `create`；若需历史数据处理，应另做按订单/驱动限定的离线回填与备份。

## 错误显示与接口日志

对卡住的旧测试单，可通过管理员订单列表或详情中的「暂停面单任务」停止自动处理并解除该任务的部署拦截。暂停保留预扣款、日志及供应商订单，具体行为与首次部署说明见[管理员暂停面单任务](shipment-dispatch-pause.md)。

创建或查询面单时，供应商明确返回 `status=0`（例如字段长度错误、`Create Label Login Fail.`），订单和面单任务显示“下单失败”，生成说明保留供应商报错原因。HTTP 200 本身不代表业务成功。供应商订单已取消但没有给出原因时，明确显示“供应商订单已取消，未返回取消原因”，不猜测原因。

超时、断连、非 JSON 或无法识别的响应归为“未知错误”，提示人工核查原单，不自动重新提单。本地面单地址配置或 PDF 校验错误另行记录处理失败原因。历史仅有 Worker 警告的错误无法追溯补录；升级后会保存新的调用记录。

新智慧创建、查单、查询面单、PDF 下载、轨迹和取消调用均记录请求与响应：发送前先写请求，随后补齐 HTTP 状态、供应商响应、业务错误或网络错误。账号凭证脱敏，PDF 二进制不写入诊断日志。管理员在订单详情“供应商接口调用日志”中分页查询、展开原始请求和响应。

接口诊断日志统一保留 30 天。启用派单 Worker 的进程启动时及之后每小时分批清理过期的 `ConnectorCallLog`；查询接口只展示最近 30 天。清理只删除诊断日志，不删除订单、余额流水和已保存面单。生产部署必须同时更新 API、Worker 和两个前端，并保持 Worker 运行。此次参考号、错误处理和日志改动不增加数据库字段，无需新增迁移；首次接入新智慧的成本字段迁移仍按前述部署步骤执行。`tmp/nextsls-dpd-local` 仅用于本地验证，不随镜像部署。

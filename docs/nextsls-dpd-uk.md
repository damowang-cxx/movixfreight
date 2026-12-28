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

面单 PDF 地址只允许 `https://dfscom.nextsls.com`；若供应商返回其他可信 HTTPS 域名，在连接配置中显式加入 `labelHosts` 数组。额外域名的下载请求不会携带 API token。

创建运单以系统订单号作为 `client_reference`，用于超时后按参考号查询，防止重复提交。接口创建成功先取得 `shipment_id`；末端转单号和 PDF 面单由 `get_labels` 异步轮询。`relabel=1` 的系统标签不当作最终 DPD 面单。超过 24 小时仍未生成时，订单进入人工核查状态。

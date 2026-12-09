# DPD 英国本土渠道商接口

驱动代码：`DPD_RELAY_UK`。该接口通过 AJ Worldwide 创建 DPD 英国国内运单，目的国固定为 GB，不走跨境清关。支持单件和一票多件。

## 配置

连接凭据和英国发件仓填写在被 Git 忽略的 `config/connectors.local.json`，格式参照 `config/connectors.local.example.json`。profile 键与供应商连接编号一致，环境也须一致。生产环境须设置 `ukDomesticConfirmed: true`。渠道商当前只提供 HTTP 时，profile 须显式设置 `allowInsecureHttp: true`；应优先索取 HTTPS 地址。

管理后台先创建 DPD 尾程渠道、DPD 供应商连接、服务和 GB 默认路由，再配置成本及利润。供应商连接的“服务可选件数模式”须包含“支持多件”。新服务选择“一票多件：支持多件”，最小件数通常设为 1。旧服务若仍显示“仅一件”，可在服务管理点击“启用多件”；若提示模式不允许，先修改供应商连接的业务参数。服务的“按票/按箱”计重方式仍由实际报价规则决定，启用多件不会自动修改价格算法。GB 路由的 `ProductCode` 与连接配置一致，已验证普通国内货物为 `NDOC`。

## 建单映射

- `CustomerRefNo` 为系统订单号；`OriginName` 为发件公司名；`DestinationName` 固定为 `UNITED KINGDOM`。
- `VendorName=AD11`、`ServiceName=DPD Next Day`、`ProductCode=NDOC` 已经用于直连成功测试；正式值仍以当前供应商账号配置为准。
- `Pieces` 为箱数，范围 1–999；`Weight` 为各箱实重之和；多件订单的 `Dimensions` 按箱顺序逐件发送实重和长宽高。文档中单件尺寸与重量的上限均为 100。
- `Content` 汇总各箱英文品名，`ShipmentValue` 汇总各箱商品申报值。所有商品须使用同一申报币种。单件订单继续使用已验证的精简请求，不发送可选的 `Dimensions`；商品明细 `Performa` 仍不发送。
- 收件人姓名、地址和电话映射到 `Consignee*` 字段；`Dox_Spx=SPX`。

## 面单、转单号与轨迹

成功响应位于 `Response` 对象内。`AWBNo` 是渠道商运单号，用于补打、作废及查询；`ForwardingNo` 是返回的 DPD 转单号。`Pdfdownload` 为 AJ Worldwide 运单，真正的 DPD 标签在 Base64 `Label` 中。

多件建单将 `Label` 解码后保存为**一份整票 PDF**，每件一页。系统要求 PDF 页数等于箱数；若页数不符，保留 `AWBNo` 并标记“结果待核查”，禁止自动重下，可按原 `AWBNo` 补打。订单详情与批量导出可以下载这份包含全部箱标的 PDF。接口响应仅给出一个 `ForwardingNo`，其余逐件追踪号可在各页 DPD 标签上查看；系统暂不把其他箱的追踪号写入结构化字段，箱明细页面不会将同一个渠道商 AWB 冒充逐箱 DPD 追踪号。

建单请求和响应摘要写入 `ConnectorCallLog`，账号密码及 PDF/Base64 内容不入库。若渠道返回 `AWBNo` 但面单不可用，订单保持待核查，不能直接重建。管理员可调用 `POST /api/admin/v1/orders/:orderId/dpd/print` 补打。

## 直连测试

测试脚本在 `apps/api/scripts/test-dpd-relay.ts`。修改顶部 `TEST_VALUES`，收件资料与箱货资料在被 Git 忽略的 `config/dpd-test-order.local.json`。执行 `pnpm dpd:test`。脚本默认 `send: true`，会实际创建渠道运单；只改参考号而请求内容相同的重发会被拦截。测试日志和 PDF 保存到被 Git 忽略的 `tmp/dpd-relay-tests`。

2026-12-09 两件实测：`Pieces=2`、`Weight=2.000`、`Dimensions` 两行；渠道返回 HTTP 200、`Response.Status=Success`、非空的 `AWBNo` 与 `ForwardingNo`。解码 `Label` 后得到两页 DPD PDF，页面分别标注 `1 of 2` 与 `2 of 2`，第二页有独立的包裹条码。记录见本地 `tmp/dpd-relay-tests/DPDTEST-MXFTONT5-6F7C6D.json`，PDF 与日志同目录。
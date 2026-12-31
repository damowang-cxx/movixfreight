# Movix Freight Open API v1

面向 ERP、TMS 与 WMS 的客户接入规范。

基础地址：`https://{host}/api/open/v1`。在线文档：同站点 `/api/open/v1/docs`。请使用业务支持提供的接入域名。

## 接入准备

请向业务支持获取贵司专属 API Key、服务代码、服务币种，以及收寄件资料、件数、重量尺寸和申报要求。各系统按本规范配置 HTTPS 请求、JSON 字段映射和面单状态查询。


| 方法 | 路径（相对于基础地址） | 用途 |
| --- | --- | --- |
| POST | `/shipments` | 创建运单 |
| GET | `/shipments/:shipmentId/label` | 查询受理结果、转单号和面单 |
| GET | `/shipments/:shipmentId/label/download` | 下载指定 PDF 面单 |
| GET | `/shipments/:shipmentId/tracking` | 查询物流轨迹 |

路径中的 `:shipmentId` 替换为创建响应中的 `data.shipment.shipment_id`。所有请求均使用同一客户身份的 API Key；创建请求使用 UTF-8 编码的 JSON，下载面单返回二进制文件。

创建运单会按服务约定预扣运费。请使用真实收件资料、箱重和尺寸；示例仅说明格式，提交前须替换服务代码、参考号和收件资料。HTTP 202 表示已受理，面单生成结果以查询接口为准。

## 认证与幂等

每次请求携带 `X-API-Key`。创建运单还需携带调用方生成的 `Idempotency-Key`。密钥应保存在服务端，避免出现在页面代码、URL、普通日志或工单中。

```text
X-API-Key: YOUR_API_KEY
Content-Type: application/json
Idempotency-Key: ERP-ORDER-000001-ATTEMPT-1
```

- `Idempotency-Key` 为 1–256 字符，每次有意创建的新运单使用唯一值。重试原请求时，保留原键和相同请求体。

- 同一客户使用相同键、相同请求体重试，返回原系统订单号，不会重复创建或重复预扣。重试响应仍为受理格式，请继续查询原订单的面单状态。

- 同一键配合不同请求体返回 HTTP 409。创建超时或断连不能视为失败，先按原键核查；不要直接换键重发。

- `client_reference` 是客户参考号，可以重复；它与幂等键用途不同，不能替代幂等键。

- 查询接口只需 API Key，无需幂等键。订单查询仅限当前客户名下的数据。

## ERP / TMS 字段映射

对接系统可将自身的产品、订单和包裹字段映射到下表。服务代码与各类标识均按字符串保存，保留前导零，不按日期或固定长度解析。

| 对接方字段 | 本接口字段 | 处理要求 |
| --- | --- | --- |
| 产品 / 渠道代码 | `shipment.service` | 填写为贵司开通的服务代码。 |
| 客户订单号 / 参考号 | `shipment.client_reference` | 用于双方核对订单，必填。 |
| 请求流水号 | `Idempotency-Key` 请求头 | 同一次创建及其重试使用相同值。 |
| 件数 / 箱列表 | `parcel_count` / `parcels[]` | 一箱对应一个元素，件数须与数组长度一致。 |
| 平台单号 | `data.shipment.shipment_id` | 保存原值，后续查询和下载均使用该值。 |
| 整票转单号 | `data.shipment.transfer_number` | 与系统订单号分别保存。 |
| 箱件转单号 | `labels[].tracking_number` | 结合 `box_no` 关联箱件，可与整票转单号不同。 |
| 面单文件 | `labels[].download_url` | 携带 API Key 获取 PDF 二进制，不按 Base64 或 JSON 文件解析。 |

创建响应和面单响应分两步处理：先保存系统订单号，再查询面单结果。不要将 HTTP 202 或外层 `status=1` 直接映射为“面单成功”。

## 创建运单

POST `/shipments`

请求根字段为 `shipment`。以下为单箱请求；一票多件时增加 `parcels` 元素并同步修改 `parcel_count`。

```json
{
"shipment": {
"client_reference": "ERP-ORDER-000001",
"service": "YOUR_SERVICE_CODE",
"parcel_count": 1,
"declaration_currency": "GBP",
"to_address": {
"name": "Recipient Example",
"mobile": "+447700900123",
"address_1": "10 Sample Road",
"city": "London",
"country": "GB",
"postcode": "SW1A 1AA"
},
"parcels": [{
"number": "BOX-001",
"reference": "PACKAGE-001",
"client_weight": 1.2,
"client_length": 20,
"client_width": 15,
"client_height": 10,
"declarations": [{
"name_cn": "手机壳",
"name_en": "Phone case",
"quantity": 1,
"unit_price": 5.5,
"origin_country": "CN",
"hs_code": "392690"
}]
}]
}
}
```

成功受理返回 HTTP `202`：

```json
{
"status": 1,
"info": null,
"time": 1800000000000,
"data": { "shipment": {
"shipment_id": "ORD-A1B2C3D4E5F6",
"client_reference": "ERP-ORDER-000001",
"label_status": "PENDING",
"label_status_message": "订单已受理，正在等待面单生成",
"dispatch": {
"status": "PENDING", "stage": "QUEUED",
"message": "订单已受理，正在等待面单生成",
"reasonCode": "QUEUED", "retryAllowed": false
},
"label_status_url": "/api/open/v1/shipments/ORD-A1B2C3D4E5F6/label",
"label_download_url": "/api/open/v1/shipments/ORD-A1B2C3D4E5F6/label/download"
}}
}
```

保存 `shipment_id` 后，查询返回的 `label_status_url`。响应中的相对地址应拼接本站域名，不要重复添加 `/api/open/v1`。

## 请求字段

必填项由通用规则与开通服务的申报要求共同确定。数值按 JSON number 提交；国家建议使用 ISO 两字代码，重量单位为 kg，尺寸单位为 cm。请只传入本表中的字段。

### Shipment

| 字段 | 类型 / 要求 | 说明 |
| --- | --- | --- |
| client_reference | string / 必填 | 1–100 字符，不得全为空白；客户参考号。 |
| service | string / 必填 | 开通的服务代码；请原样填写。 |
| parcel_count | integer / 必填 | 至少为 1，等于 parcels 长度，且满足服务件数限制。 |
| to_address | Address / 必填 | 收件资料，见下表。 |
| parcels | Parcel[] / 必填 | 每箱一个元素，每箱至少一条 declarations。 |
| declaration_currency | string / 按申报要求 | EUR 或 GBP；同票申报货品使用同一币种。运费币种按所选服务约定。 |
| from_address | Address / 可选 | 用于记录订单发件资料，可省略；面单发件资料以开通服务时的约定为准。 |
| taxwith / exportwith / importwith | integer / 可选 | 通用请求省略或填 0；其他值须符合开通服务的业务约定。 |
| tax_number | string / 可选 | 按税务业务约定填写；通用请求省略。taxwith 为 3 或 4 时须填写税号。 |
| deliverywith | string / 可选 | 通用请求省略或填空字符串；贸易条款按服务业务约定填写。 |
| attrs | string[] / 可选 | 通用请求省略或填 []。货物属性应先向业务支持确认，不能仅凭此字段申报特殊货物。 |

### Address（to_address / from_address）

| 字段 | 类型 / 收件要求 | 说明 |
| --- | --- | --- |
| name | string / 必填 | 收件人姓名，按服务字符限制填写。 |
| company | string / 可选 | 收件公司。 |
| tel / mobile | string / 至少一个非空 | 优先使用非空的 mobile。mobile 缺省、为空字符串或仅含空白时使用 tel。建议包含国家区号。 |
| address_1 / address_2 / address_3 | string / 至少一段非空 | 按顺序填写地址，不要省略门牌号。地址长度及可用行数须符合所选服务要求。 |
| city | string / 必填 | 城市。 |
| state / state_code | string / 按目的地要求 | 省州名称或代码；同时提供时优先使用 state_code。 |
| country | string / 必填 | 目的国 ISO 两字代码，例如 GB、NL、BE；也接受可识别的中文或英文国名。 |
| postcode | string / 必填 | 目的地邮编，按字符串保存。 |
| email | string / 可选 | 联系邮箱；通知方式以服务约定为准。 |
| ext | object / 可选 | 订单地址附加信息，不用于开通额外运输服务。 |

### Parcel（parcels[]）与 Declaration（declarations[]）

| 字段 | 类型 / 要求 | 说明 |
| --- | --- | --- |
| number | string / 可选 | 箱号；省略时自动生成，同一票非空箱号不得重复。 |
| reference | string / 可选 | 箱件参考号，与箱号分别保存。 |
| client_weight | number / 必填 | 箱子实重，必须大于 0。 |
| client_length / client_width / client_height | number / 必填 | 箱子长、宽、高，均须大于 0。 |
| declarations | Declaration[] / 必填 | 每箱至少一条货品申报。 |
| name_cn / name_en | string / 按申报要求 | 中、英文品名，建议完整填写，避免笼统描述。 |
| quantity | integer / 按申报要求 | 货品数量；填写时必须为正整数。 |
| unit_price | number / 按申报要求 | 单件申报货值；填写时须大于 0，币种取 declaration_currency。 |
| weight | number / 按申报要求 | 该条货品的申报净重；填写时大于 0，每箱申报净重合计不得超过箱重。 |
| length / width / height | number / 可选 | 该条货品尺寸，与箱体尺寸不同；填写时不得为负数。 |
| sku / material | string / 按申报要求 | SKU 与材质。 |
| origin_country / hs_code | string / 按申报要求 | 原产国与 HS 编码；原产国建议填 ISO 两字代码，HS 编码按字符串保存。 |

箱重、尺寸、地址和申报信息还须满足所选服务的运输要求。存在必填项缺失或不符合业务约定的选项时，请按返回提示修正，不要反复发送相同无效请求。

## 转单号与面单

GET `/shipments/:shipmentId/label`

使用系统订单号查询。外层 `status=1` 表示查询成功；订单的面单结果须读取 `data.shipment.label_status` 与 `dispatch.status`。

```json
{
"status": 1, "info": null, "time": 1800000000000,
"data": { "shipment": {
"shipment_id": "ORD-A1B2C3D4E5F6",
"client_reference": "ERP-ORDER-000001",
"label_status": "PENDING",
"label_status_message": "订单已受理，正在等待面单生成",
"dispatch": { "status": "CREATING", "stage": "CREATING",
"message": "正在生成面单", "retryAllowed": false },
"transfer_number": null, "label_count": 0, "labels": [],
"label_download_url": "/api/open/v1/shipments/ORD-A1B2C3D4E5F6/label/download",
"failure_reason": null
}}
}
```

面单就绪示例：

```json
{
"status": 1, "info": null, "time": 1800000000000,
"data": { "shipment": {
"shipment_id": "ORD-A1B2C3D4E5F6",
"client_reference": "ERP-ORDER-000001",
"label_status": "READY", "label_status_message": "面单已生成，可下载",
"dispatch": { "status": "READY", "stage": "READY",
"message": "面单已生成，可预览或下载 PDF", "reasonCode": "LABEL_READY",
"retryAllowed": false, "lastActivityAt": "2027-01-15T08:00:00.000Z" },
"transfer_number": "TRACKING-EXAMPLE-001", "label_count": 1,
"labels": [{ "label_id": "label_example_001", "box_no": "BOX-001",
"pdf_ready": true, "tracking_number": "TRACKING-EXAMPLE-001",
"download_url": "/api/open/v1/shipments/ORD-A1B2C3D4E5F6/label/download?label_id=label_example_001" }],
"label_download_url": "/api/open/v1/shipments/ORD-A1B2C3D4E5F6/label/download",
"failure_reason": null
}}
}
```

| 响应字段 | 含义 |
| --- | --- |
| shipment_id / client_reference | 系统订单号 / 客户参考号。 |
| label_status | PENDING 等待、READY 就绪、FAILED 失败、UNKNOWN 结果待核查。 |
| label_status_message / dispatch.message | 可展示的业务说明；请保存原文，便于排查。 |
| transfer_number | 整票转单号；生成前可以为 null。 |
| label_count / labels[] | 面单数量与标签列表。逐项保存 label_id、tracking_number、download_url；box_no 可以为 null。 |
| labels[].pdf_ready | 该张标签的 PDF 是否就绪。 |
| failure_reason | 失败或结果待核查时的说明；正常情况下为 null。 |

### 状态处理顺序

1. 优先检查 `dispatch.status`：`PAUSED`（已暂停）、`CANCELLED`（已取消）、`BLOCKED`（不可处理）、`STALLED`（处理待核查）均应停止轮询并联系业务支持。即使 label_status 仍为 PENDING，也按上述状态处理。
2. `label_status=READY` 时保存转单号，按 `labels[]` 下载面单。
3. `label_status=FAILED` 或 `UNKNOWN` 时停止轮询，展示 failure_reason 或 dispatch.message。UNKNOWN 不等于已取消，不应重新创建运单。
4. 其他等待状态包括 `PENDING`、`VALIDATING`、`CREATING`，建议约每 5 秒查询一次；持续未完成时联系业务支持，避免持续密集查询。

GET `/shipments/:shipmentId/label/download?label_id=...`

携带 `X-API-Key`。成功响应为 `Content-Type: application/pdf` 与 `Content-Disposition: attachment`，请按二进制保存。下载错误返回 JSON，处理前应检查 HTTP 状态和 Content-Type。

单标签订单可省略 label_id；有多张标签时必须使用 labels 列表中的指定 label_id，逐张下载，不要假设一票订单只返回一张标签，也不要用数组顺序代替箱号关联。

若 `dispatch.reasonCode=LABEL_PROCESSING_FAILED`，且响应已有转单号和标签 ID，可使用原 label_id 再次下载；仍失败时联系业务支持。此情况不应重新创建运单。

## 物流轨迹

GET `/shipments/:shipmentId/tracking`

使用同一系统订单号查询，携带 X-API-Key。建议每 10–15 分钟查询一次；轨迹时间使用 UTC ISO 8601。

```json
{
"status": 1, "info": null, "time": 1800000000000,
"data": { "shipment": {
"shipment_id": "ORD-A1B2C3D4E5F6",
"transfer_number": "TRACKING-EXAMPLE-001",
"status": "IN_TRANSIT", "sync_status": "READY",
"last_synced_at": "2027-01-15T08:00:00.000Z", "message": null,
"packages": [{
"box_no": "BOX-001", "tracking_number": "TRACKING-EXAMPLE-001",
"status": "IN_TRANSIT", "sync_status": "READY",
"last_synced_at": "2027-01-15T08:00:00.000Z", "message": null,
"events": [{ "occurred_at": "2027-01-15T07:30:00.000Z",
"status": "IN_TRANSIT", "description": "运输中",
"city": "London", "state": null, "country_code": "GB" }]
}]
}}
}
```

| status | 说明 |
| --- | --- |
| PENDING / LABEL_CREATED | 等待物流信息 / 已生成面单、待揽收。 |
| IN_TRANSIT / OUT_FOR_DELIVERY | 运输中 / 派送中。 |
| DELIVERED / EXCEPTION | 已妥投 / 运输异常。 |
| RETURNING / RETURNED | 退回中 / 已退回。 |
| UNKNOWN / CANCELLED | 状态待确认 / 已取消。 |

`sync_status` 可为 PENDING、PROCESSING、READY、NO_EVENTS、ERROR、STOPPED，表示轨迹数据的同步状态，与运输状态不同。ERROR 时请保留已有事件并按 message 提示处理；无扫描记录时 packages 或 events 可以为空。轨迹状态与面单状态、费用状态应分别保存。

## 错误处理

JSON 响应外层统一为 `{ status, info, time, data }`。status 为 1 表示本次接口调用成功，为 0 表示调用失败；time 为 Unix 毫秒时间戳。请同时检查 HTTP 状态、info.code 和业务状态。

```json
{
"status": 0,
"info": { "code": "ORDER_CREATION_FORBIDDEN", "message": "账户余额不足，无法创建订单" },
"time": 1800000000000,
"data": null
}
```

| HTTP / info.code | 调用方处理 |
| --- | --- |
| 400 / INVALID_REQUEST | 字段缺失、格式或服务参数不符合要求，按提示修正。 |
| 401 / API_KEY_INVALID | 核对 API Key 是否有效，必要时联系业务支持。 |
| 403 / ORDER_CREATION_FORBIDDEN | 核查账户状态、服务权限及余额。 |
| 404 / OPEN_API_ERROR | 核对服务代码或系统订单号；订单不存在或无访问权限使用相同提示。 |
| 409 / IDEMPOTENCY_CONFLICT | 同一幂等键对应不同请求内容；先核查原请求，不要换键盲目重发。 |
| 409 / BUSINESS_CONFLICT | 按提示检查服务参数、面单是否就绪，以及下载时是否指定正确 label_id。 |
| 422 / ORDER_CREATION_REJECTED | 订单未满足受理要求，按业务提示核查。 |
| 500、503 / OPEN_API_ERROR | 暂时无法处理请求。创建结果不明确时保留原幂等键，联系业务支持核查；不要直接重新创建。 |

异步面单失败不会修改已返回的 HTTP 202。请通过面单查询接口读取失败原因，不要仅以创建接口是否返回报错判断出单成功。程序应处理未知错误代码，并保留 HTTP 状态、请求时间及业务提示，避免无限重试。

## 接入核对

- 认证信息配置在请求头中，创建、查询和下载使用同一客户 API Key。

- 服务代码、系统订单号、客户参考号、箱号、整票转单号与箱件转单号分别映射并保存。

- 完整验证单箱及开通范围内的多箱订单，检查标签与箱件对应关系。

- 验证受理、等待、就绪、失败、未知、暂停及取消状态，确认不会因轮询或超时重复下单。

- 保存本文定义的字段；对响应中其他字段保持兼容，不依赖其展示文案、编号长度或字段顺序。

- 订单变更、取消及结果核查请联系业务支持。

技术支持请提供 `shipment_id`、`client_reference`、请求时间、HTTP 状态及 `info.code`。排查材料中请隐藏 API Key、个人地址、电话和面单内容。

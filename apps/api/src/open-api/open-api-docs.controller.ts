import { Controller, Get, Header, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/decorators';

const documentHtml = String.raw`<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="Movix Freight Open API v1 对接文档" />
    <title>Movix Freight · Open API v1</title>
    <style>
      :root { color-scheme: light; --ink:#17212b; --muted:#617180; --line:#dbe3e8; --paper:#f6f8f9; --panel:#fff; --blue:#126c91; --aqua:#d9f3f3; --orange:#d96b2b; --code:#10242e; --code-ink:#e7f0f3; }
      * { box-sizing:border-box; }
      html { scroll-behavior:smooth; }
      body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.65 Inter, "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }
      .masthead { background:linear-gradient(112deg,#10374d 0%,#176b88 60%,#168a91 100%); color:#fff; padding:36px max(24px,calc((100vw - 1180px)/2)); border-bottom:5px solid #f2a65a; }
      .eyebrow { letter-spacing:.12em; font-size:12px; font-weight:700; text-transform:uppercase; color:#b7e7e4; }
      h1 { font-size:clamp(30px,5vw,50px); line-height:1.08; margin:8px 0 12px; letter-spacing:-.045em; }
      .masthead p { max-width:680px; margin:0; color:#def0f2; font-size:16px; }
      .content { display:grid; grid-template-columns:220px minmax(0,880px); gap:48px; max-width:1180px; margin:0 auto; padding:42px 24px 70px; }
      aside { align-self:start; position:sticky; top:20px; padding-left:16px; border-left:2px solid #bfd8dd; }
      aside a { color:var(--muted); text-decoration:none; display:block; padding:5px 0; font-size:14px; }
      aside a:hover { color:var(--blue); font-weight:700; }
      main { min-width:0; }
      section { margin-bottom:50px; scroll-margin-top:20px; }
      h2 { font-size:26px; line-height:1.2; letter-spacing:-.025em; margin:0 0 16px; }
      h3 { font-size:17px; margin:28px 0 10px; }
      p { margin:0 0 14px; }
      .notice { padding:15px 18px; border-left:4px solid var(--orange); background:#fff5ea; color:#71411e; }
      .url { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:18px 0; border:1px solid #b8dce0; background:var(--aqua); padding:13px 15px; border-radius:4px; }
      code, pre { font-family:"Cascadia Code", "SFMono-Regular", Consolas, monospace; }
      .url code { color:#084a61; font-size:14px; word-break:break-all; }
      button { cursor:pointer; border:1px solid #7eb7c5; background:#fff; color:#07536d; border-radius:4px; padding:5px 9px; font:inherit; white-space:nowrap; }
      button:hover { background:#eaf7f7; }
      .endpoint { border:1px solid var(--line); background:var(--panel); border-radius:6px; margin:18px 0; overflow:hidden; }
      .endpoint-title { overflow-wrap:anywhere; display:flex; align-items:center; gap:10px; padding:14px 16px; border-bottom:1px solid var(--line); font-weight:700; }
      .method { color:#fff; background:#168a75; border-radius:3px; padding:2px 7px; font:700 12px/1.45 monospace; }
      .get { background:#2878ab; }
      .endpoint-body { padding:16px; }
      .endpoint-body p:last-child { margin-bottom:0; }
      pre { overflow:auto; background:var(--code); color:var(--code-ink); padding:17px; border-radius:5px; font-size:12.5px; line-height:1.6; margin:14px 0; }
      .code-wrap { position:relative; }
      .code-wrap button { position:absolute; right:9px; top:8px; color:#bbebf2; background:#183844; border-color:#4b7681; font-size:12px; }
      table { width:100%; border-collapse:collapse; font-size:14px; margin:12px 0; }
      th,td { text-align:left; vertical-align:top; padding:10px 8px; border-bottom:1px solid var(--line); }
      th { color:#426170; font-weight:700; background:#f4f8f9; }
      td { overflow-wrap:anywhere; }
      td:first-child { font-family:"Cascadia Code", Consolas, monospace; color:#07536d; font-size:13px; }
      ul { padding-left:22px; margin:10px 0; }
      .chips { display:flex; flex-wrap:wrap; gap:7px; }
      .chip { border:1px solid #b9d8df; border-radius:999px; padding:3px 9px; color:#25596a; background:#f8ffff; font:12px/1.4 monospace; }
      .footer { color:var(--muted); border-top:1px solid var(--line); padding-top:20px; font-size:13px; }
      @media (max-width:760px) { .content { display:block; padding-top:28px; } aside { display:flex; overflow:auto; gap:14px; position:static; border-left:0; border-bottom:1px solid var(--line); padding:0 0 12px; margin-bottom:30px; white-space:nowrap; } aside a { padding:0; } .masthead { padding-top:28px; padding-bottom:28px; } .url { align-items:flex-start; flex-direction:column; } }
    </style>
  </head>
  <body>
    <header class="masthead">
      <div class="eyebrow">Movix Freight · Integration reference</div>
      <h1>Open API v1</h1>
      <p>面向 ERP、TMS 与 WMS 的运单接入规范。通过统一接口创建运单、获取转单号与 PDF 面单、查询物流轨迹。</p>
    </header>
    <div class="content">
      <aside aria-label="文档目录">
        <a href="#start">接入准备</a><a href="#auth">认证与幂等</a><a href="#integration">系统字段映射</a><a href="#create">创建运单</a><a href="#fields">请求字段</a><a href="#label">转单号与面单</a><a href="#tracking">物流轨迹</a><a href="#errors">错误处理</a><a href="#support">接入核对</a>
      </aside>
      <main>
        <section id="start">
          <h2>接入准备</h2>
          <p>请向业务支持获取贵司专属 API Key、服务代码、服务币种，以及收寄件资料、件数、重量尺寸和申报要求。各系统按本规范配置 HTTPS 请求、JSON 字段映射和面单状态查询。</p>
          <div class="url"><code id="base-url">/api/open/v1</code><button type="button" data-copy="base-url">复制基础地址</button></div>
          <table><thead><tr><th>方法</th><th>路径（相对于基础地址）</th><th>用途</th></tr></thead><tbody>
            <tr><td>POST</td><td><code>/shipments</code></td><td>创建运单</td></tr>
            <tr><td>GET</td><td><code>/shipments/:shipmentId/label</code></td><td>查询受理结果、转单号和面单</td></tr>
            <tr><td>GET</td><td><code>/shipments/:shipmentId/label/download</code></td><td>下载指定 PDF 面单</td></tr>
            <tr><td>GET</td><td><code>/shipments/:shipmentId/tracking</code></td><td>查询物流轨迹</td></tr>
          </tbody></table>
          <p>路径中的 <code>:shipmentId</code> 替换为创建响应中的 <code>data.shipment.shipment_id</code>。所有请求均使用同一客户身份的 API Key；创建请求使用 UTF-8 编码的 JSON，下载面单返回二进制文件。</p>
          <div class="notice">创建运单会按服务约定预扣运费。请使用真实收件资料、箱重和尺寸；示例仅说明格式，提交前须替换服务代码、参考号和收件资料。HTTP 202 表示已受理，面单生成结果以查询接口为准。</div>
        </section>
        <section id="auth">
          <h2>认证与幂等</h2>
          <p>每次请求携带 <code>X-API-Key</code>。创建运单还需携带调用方生成的 <code>Idempotency-Key</code>。密钥应保存在服务端，避免出现在页面代码、URL、普通日志或工单中。</p>
          <div class="code-wrap"><button type="button" data-copy="auth-code">复制请求头</button><pre id="auth-code">X-API-Key: YOUR_API_KEY
Content-Type: application/json
Idempotency-Key: ERP-ORDER-000001-ATTEMPT-1</pre></div>
          <ul>
            <li><code>Idempotency-Key</code> 为 1–256 字符，每次有意创建的新运单使用唯一值。重试原请求时，保留原键和相同请求体。</li>
            <li>同一客户使用相同键、相同请求体重试，返回原系统订单号，不会重复创建或重复预扣。重试响应仍为受理格式，请继续查询原订单的面单状态。</li>
            <li>同一键配合不同请求体返回 HTTP 409。创建超时或断连不能视为失败，先按原键核查；不要直接换键重发。</li>
            <li><code>client_reference</code> 是客户参考号，可以重复；它与幂等键用途不同，不能替代幂等键。</li>
            <li>查询接口只需 API Key，无需幂等键。订单查询仅限当前客户名下的数据。</li>
          </ul>
        </section>
        <section id="integration">
          <h2>ERP / TMS 字段映射</h2>
          <p>对接系统可将自身的产品、订单和包裹字段映射到下表。服务代码与各类标识均按字符串保存，保留前导零，不按日期或固定长度解析。</p>
          <table><thead><tr><th>对接方字段</th><th>本接口字段</th><th>处理要求</th></tr></thead><tbody>
            <tr><td>产品 / 渠道代码</td><td><code>shipment.service</code></td><td>填写为贵司开通的服务代码。</td></tr>
            <tr><td>客户订单号 / 参考号</td><td><code>shipment.client_reference</code></td><td>用于双方核对订单，必填。</td></tr>
            <tr><td>请求流水号</td><td><code>Idempotency-Key</code> 请求头</td><td>同一次创建及其重试使用相同值。</td></tr>
            <tr><td>件数 / 箱列表</td><td><code>parcel_count</code> / <code>parcels[]</code></td><td>一箱对应一个元素，件数须与数组长度一致。</td></tr>
            <tr><td>平台单号</td><td><code>data.shipment.shipment_id</code></td><td>保存原值，后续查询和下载均使用该值。</td></tr>
            <tr><td>整票转单号</td><td><code>data.shipment.transfer_number</code></td><td>与系统订单号分别保存。</td></tr>
            <tr><td>箱件转单号</td><td><code>labels[].tracking_number</code></td><td>结合 <code>box_no</code> 关联箱件，可与整票转单号不同。</td></tr>
            <tr><td>面单文件</td><td><code>labels[].download_url</code></td><td>携带 API Key 获取 PDF 二进制，不按 Base64 或 JSON 文件解析。</td></tr>
          </tbody></table>
          <p>创建响应和面单响应分两步处理：先保存系统订单号，再查询面单结果。不要将 HTTP 202 或外层 <code>status=1</code> 直接映射为“面单成功”。</p>
        </section>
        <section id="create">
          <h2>创建运单</h2>
          <div class="endpoint"><div class="endpoint-title"><span class="method">POST</span><code>/shipments</code></div><div class="endpoint-body">
          <p>请求根字段为 <code>shipment</code>。以下为单箱请求；一票多件时增加 <code>parcels</code> 元素并同步修改 <code>parcel_count</code>。</p>
          <div class="code-wrap"><button type="button" data-copy="request-code">复制请求示例</button><pre id="request-code">{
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
}</pre></div>
          <p>成功受理返回 HTTP <code>202</code>：</p>
          <div class="code-wrap"><button type="button" data-copy="accepted-code">复制受理响应</button><pre id="accepted-code">{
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
}</pre></div>
          <p>保存 <code>shipment_id</code> 后，查询返回的 <code>label_status_url</code>。响应中的相对地址应拼接本站域名，不要重复添加 <code>/api/open/v1</code>。</p>
          </div></div>
        </section>
        <section id="fields">
          <h2>请求字段</h2>
          <p>必填项由通用规则与开通服务的申报要求共同确定。数值按 JSON number 提交；国家建议使用 ISO 两字代码，重量单位为 kg，尺寸单位为 cm。请只传入本表中的字段。</p>
          <h3>Shipment</h3>
          <table><thead><tr><th>字段</th><th>类型 / 要求</th><th>说明</th></tr></thead><tbody>
            <tr><td>client_reference</td><td>string / 必填</td><td>1–100 字符，不得全为空白；客户参考号。</td></tr>
            <tr><td>service</td><td>string / 必填</td><td>开通的服务代码；请原样填写。</td></tr>
            <tr><td>parcel_count</td><td>integer / 必填</td><td>至少为 1，等于 parcels 长度，且满足服务件数限制。</td></tr>
            <tr><td>to_address</td><td>Address / 必填</td><td>收件资料，见下表。</td></tr>
            <tr><td>parcels</td><td>Parcel[] / 必填</td><td>每箱一个元素，每箱至少一条 declarations。</td></tr>
            <tr><td>declaration_currency</td><td>string / 按申报要求</td><td>EUR 或 GBP；同票申报货品使用同一币种。运费币种按所选服务约定。</td></tr>
            <tr><td>from_address</td><td>Address / 可选</td><td>用于记录订单发件资料，可省略；面单发件资料以开通服务时的约定为准。</td></tr>
            <tr><td>taxwith / exportwith / importwith</td><td>integer / 可选</td><td>通用请求省略或填 0；其他值须符合开通服务的业务约定。</td></tr>
            <tr><td>tax_number</td><td>string / 可选</td><td>按税务业务约定填写；通用请求省略。taxwith 为 3 或 4 时须填写税号。</td></tr>
            <tr><td>deliverywith</td><td>string / 可选</td><td>通用请求省略或填空字符串；贸易条款按服务业务约定填写。</td></tr>
            <tr><td>attrs</td><td>string[] / 可选</td><td>通用请求省略或填 []。货物属性应先向业务支持确认，不能仅凭此字段申报特殊货物。</td></tr>
          </tbody></table>
          <h3>Address（to_address / from_address）</h3>
          <table><thead><tr><th>字段</th><th>类型 / 收件要求</th><th>说明</th></tr></thead><tbody>
            <tr><td>name</td><td>string / 必填</td><td>收件人姓名，按服务字符限制填写。</td></tr>
            <tr><td>company</td><td>string / 可选</td><td>收件公司。</td></tr>
            <tr><td>tel / mobile</td><td>string / 至少一个非空</td><td>优先使用非空的 mobile。mobile 缺省、为空字符串或仅含空白时使用 tel。建议包含国家区号。</td></tr>
            <tr><td>address_1 / address_2 / address_3</td><td>string / 至少一段非空</td><td>按顺序填写地址，不要省略门牌号。地址长度及可用行数须符合所选服务要求。</td></tr>
            <tr><td>city</td><td>string / 必填</td><td>城市。</td></tr>
            <tr><td>state / state_code</td><td>string / 按目的地要求</td><td>省州名称或代码；同时提供时优先使用 state_code。</td></tr>
            <tr><td>country</td><td>string / 必填</td><td>目的国 ISO 两字代码，例如 GB、NL、BE；也接受可识别的中文或英文国名。</td></tr>
            <tr><td>postcode</td><td>string / 必填</td><td>目的地邮编，按字符串保存。</td></tr>
            <tr><td>email</td><td>string / 可选</td><td>联系邮箱；通知方式以服务约定为准。</td></tr>
            <tr><td>ext</td><td>object / 可选</td><td>订单地址附加信息，不用于开通额外运输服务。</td></tr>
          </tbody></table>
          <h3>Parcel（parcels[]）与 Declaration（declarations[]）</h3>
          <table><thead><tr><th>字段</th><th>类型 / 要求</th><th>说明</th></tr></thead><tbody>
            <tr><td>number</td><td>string / 可选</td><td>箱号；省略时自动生成，同一票非空箱号不得重复。</td></tr>
            <tr><td>reference</td><td>string / 可选</td><td>箱件参考号，与箱号分别保存。</td></tr>
            <tr><td>client_weight</td><td>number / 必填</td><td>箱子实重，必须大于 0。</td></tr>
            <tr><td>client_length / client_width / client_height</td><td>number / 必填</td><td>箱子长、宽、高，均须大于 0。</td></tr>
            <tr><td>declarations</td><td>Declaration[] / 必填</td><td>每箱至少一条货品申报。</td></tr>
            <tr><td>name_cn / name_en</td><td>string / 按申报要求</td><td>中、英文品名，建议完整填写，避免笼统描述。</td></tr>
            <tr><td>quantity</td><td>integer / 按申报要求</td><td>货品数量；填写时必须为正整数。</td></tr>
            <tr><td>unit_price</td><td>number / 按申报要求</td><td>单件申报货值；填写时须大于 0，币种取 declaration_currency。</td></tr>
            <tr><td>weight</td><td>number / 按申报要求</td><td>该条货品的申报净重；填写时大于 0，每箱申报净重合计不得超过箱重。</td></tr>
            <tr><td>length / width / height</td><td>number / 可选</td><td>该条货品尺寸，与箱体尺寸不同；填写时不得为负数。</td></tr>
            <tr><td>sku / material</td><td>string / 按申报要求</td><td>SKU 与材质。</td></tr>
            <tr><td>origin_country / hs_code</td><td>string / 按申报要求</td><td>原产国与 HS 编码；原产国建议填 ISO 两字代码，HS 编码按字符串保存。</td></tr>
          </tbody></table>
          <p>箱重、尺寸、地址和申报信息还须满足所选服务的运输要求。存在必填项缺失或不符合业务约定的选项时，请按返回提示修正，不要反复发送相同无效请求。</p>
        </section>
        <section id="label">
          <h2>转单号与面单</h2>
          <div class="endpoint"><div class="endpoint-title"><span class="method get">GET</span><code>/shipments/:shipmentId/label</code></div><div class="endpoint-body">
          <p>使用系统订单号查询。外层 <code>status=1</code> 表示查询成功；订单的面单结果须读取 <code>data.shipment.label_status</code> 与 <code>dispatch.status</code>。</p>
          <pre id="pending-code">{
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
}</pre>
          <p>面单就绪示例：</p>
          <div class="code-wrap"><button type="button" data-copy="label-status-code">复制面单响应</button><pre id="label-status-code">{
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
}</pre></div>
          </div></div>
          <table><thead><tr><th>响应字段</th><th>含义</th></tr></thead><tbody>
            <tr><td>shipment_id / client_reference</td><td>系统订单号 / 客户参考号。</td></tr>
            <tr><td>label_status</td><td>PENDING 等待、READY 就绪、FAILED 失败、UNKNOWN 结果待核查。</td></tr>
            <tr><td>label_status_message / dispatch.message</td><td>可展示的业务说明；请保存原文，便于排查。</td></tr>
            <tr><td>transfer_number</td><td>整票转单号；生成前可以为 null。</td></tr>
            <tr><td>label_count / labels[]</td><td>面单数量与标签列表。逐项保存 label_id、tracking_number、download_url；box_no 可以为 null。</td></tr>
            <tr><td>labels[].pdf_ready</td><td>该张标签的 PDF 是否就绪。</td></tr>
            <tr><td>failure_reason</td><td>失败或结果待核查时的说明；正常情况下为 null。</td></tr>
          </tbody></table>
          <h3>状态处理顺序</h3>
          <ol>
            <li>优先检查 <code>dispatch.status</code>：<code>PAUSED</code>（已暂停）、<code>CANCELLED</code>（已取消）、<code>BLOCKED</code>（不可处理）、<code>STALLED</code>（处理待核查）均应停止轮询并联系业务支持。即使 label_status 仍为 PENDING，也按上述状态处理。</li>
            <li><code>label_status=READY</code> 时保存转单号，按 <code>labels[]</code> 下载面单。</li>
            <li><code>label_status=FAILED</code> 或 <code>UNKNOWN</code> 时停止轮询，展示 failure_reason 或 dispatch.message。UNKNOWN 不等于已取消，不应重新创建运单。</li>
            <li>其他等待状态包括 <code>PENDING</code>、<code>VALIDATING</code>、<code>CREATING</code>，建议约每 5 秒查询一次；持续未完成时联系业务支持，避免持续密集查询。</li>
          </ol>
          <div class="endpoint"><div class="endpoint-title"><span class="method get">GET</span><code>/shipments/:shipmentId/label/download?label_id=...</code></div><div class="endpoint-body">
            <p>携带 <code>X-API-Key</code>。成功响应为 <code>Content-Type: application/pdf</code> 与 <code>Content-Disposition: attachment</code>，请按二进制保存。下载错误返回 JSON，处理前应检查 HTTP 状态和 Content-Type。</p>
            <p>单标签订单可省略 label_id；有多张标签时必须使用 labels 列表中的指定 label_id，逐张下载，不要假设一票订单只返回一张标签，也不要用数组顺序代替箱号关联。</p>
            <p>若 <code>dispatch.reasonCode=LABEL_PROCESSING_FAILED</code>，且响应已有转单号和标签 ID，可使用原 label_id 再次下载；仍失败时联系业务支持。此情况不应重新创建运单。</p>
          </div></div>
        </section>
        <section id="tracking">
          <h2>物流轨迹</h2>
          <div class="endpoint"><div class="endpoint-title"><span class="method get">GET</span><code>/shipments/:shipmentId/tracking</code></div><div class="endpoint-body"><p>使用同一系统订单号查询，携带 X-API-Key。建议每 10–15 分钟查询一次；轨迹时间使用 UTC ISO 8601。</p></div></div>
          <pre id="tracking-code">{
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
}</pre>
          <table><thead><tr><th>status</th><th>说明</th></tr></thead><tbody>
            <tr><td>PENDING / LABEL_CREATED</td><td>等待物流信息 / 已生成面单、待揽收。</td></tr>
            <tr><td>IN_TRANSIT / OUT_FOR_DELIVERY</td><td>运输中 / 派送中。</td></tr>
            <tr><td>DELIVERED / EXCEPTION</td><td>已妥投 / 运输异常。</td></tr>
            <tr><td>RETURNING / RETURNED</td><td>退回中 / 已退回。</td></tr>
            <tr><td>UNKNOWN / CANCELLED</td><td>状态待确认 / 已取消。</td></tr>
          </tbody></table>
          <p><code>sync_status</code> 可为 PENDING、PROCESSING、READY、NO_EVENTS、ERROR、STOPPED，表示轨迹数据的同步状态，与运输状态不同。ERROR 时请保留已有事件并按 message 提示处理；无扫描记录时 packages 或 events 可以为空。轨迹状态与面单状态、费用状态应分别保存。</p>
        </section>
        <section id="errors">
          <h2>错误处理</h2>
          <p>JSON 响应外层统一为 <code>{ status, info, time, data }</code>。status 为 1 表示本次接口调用成功，为 0 表示调用失败；time 为 Unix 毫秒时间戳。请同时检查 HTTP 状态、info.code 和业务状态。</p>
          <pre id="error-code">{
  "status": 0,
  "info": { "code": "ORDER_CREATION_FORBIDDEN", "message": "账户余额不足，无法创建订单" },
  "time": 1800000000000,
  "data": null
}</pre>
          <table><thead><tr><th>HTTP / info.code</th><th>调用方处理</th></tr></thead><tbody>
            <tr><td>400 / INVALID_REQUEST</td><td>字段缺失、格式或服务参数不符合要求，按提示修正。</td></tr>
            <tr><td>401 / API_KEY_INVALID</td><td>核对 API Key 是否有效，必要时联系业务支持。</td></tr>
            <tr><td>403 / ORDER_CREATION_FORBIDDEN</td><td>核查账户状态、服务权限及余额。</td></tr>
            <tr><td>404 / OPEN_API_ERROR</td><td>核对服务代码或系统订单号；订单不存在或无访问权限使用相同提示。</td></tr>
            <tr><td>409 / IDEMPOTENCY_CONFLICT</td><td>同一幂等键对应不同请求内容；先核查原请求，不要换键盲目重发。</td></tr>
            <tr><td>409 / BUSINESS_CONFLICT</td><td>按提示检查服务参数、面单是否就绪，以及下载时是否指定正确 label_id。</td></tr>
            <tr><td>422 / ORDER_CREATION_REJECTED</td><td>订单未满足受理要求，按业务提示核查。</td></tr>
            <tr><td>500、503 / OPEN_API_ERROR</td><td>暂时无法处理请求。创建结果不明确时保留原幂等键，联系业务支持核查；不要直接重新创建。</td></tr>
          </tbody></table>
          <p>异步面单失败不会修改已返回的 HTTP 202。请通过面单查询接口读取失败原因，不要仅以创建接口是否返回报错判断出单成功。程序应处理未知错误代码，并保留 HTTP 状态、请求时间及业务提示，避免无限重试。</p>
        </section>
        <section id="support">
          <h2>接入核对</h2>
          <ul>
            <li>认证信息配置在请求头中，创建、查询和下载使用同一客户 API Key。</li>
            <li>服务代码、系统订单号、客户参考号、箱号、整票转单号与箱件转单号分别映射并保存。</li>
            <li>完整验证单箱及开通范围内的多箱订单，检查标签与箱件对应关系。</li>
            <li>验证受理、等待、就绪、失败、未知、暂停及取消状态，确认不会因轮询或超时重复下单。</li>
            <li>保存本文定义的字段；对响应中其他字段保持兼容，不依赖其展示文案、编号长度或字段顺序。</li>
            <li>订单变更、取消及结果核查请联系业务支持。</li>
          </ul>
        </section>
        <footer class="footer">Movix Freight Open API v1 · 技术支持请提供 shipment_id、client_reference、请求时间、HTTP 状态及 info.code。提交排查材料前请隐藏 API Key、个人地址、电话和面单内容。</footer>
      </main>
    </div>
    <script>
      document.getElementById('base-url').textContent = window.location.origin + '/api/open/v1';
      document.querySelectorAll('[data-copy]').forEach(function (button) {
        button.addEventListener('click', function () {
          var value = document.getElementById(button.getAttribute('data-copy')).textContent;
          var original = button.textContent;
          if (!navigator.clipboard) { button.textContent = '请手动复制'; return; }
          navigator.clipboard.writeText(value).then(function () {
            button.textContent = '已复制'; setTimeout(function () { button.textContent = original; }, 1500);
          }).catch(function () { button.textContent = '请手动复制'; });
        });
      });
    </script>
  </body>
</html>`;

@Public()
@Controller('open/v1/docs')
export class OpenApiDocsController {
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  document(@Res() response: Response) {
    response.send(documentHtml);
  }
}

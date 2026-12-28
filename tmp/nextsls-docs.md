## 新智慧TMS API文档5.0
[![](//cdn.nextsls.com/static/img/logo_w2.png)](http://www.nextsls.com "")

致力于为跨境电商物流企业提供智慧物流系统，自动化测量设备，标准化操作方案，助力传统电商物流转型升级，打造更现代化的智慧物流服务网络。跨境专线系统，就选新智慧！

<br>
#### 1 账号验证
----
##### 1-1 HTTP请求头格式

```javascript
Authorization: Bearer ACCESS_TOKEN 
Content-Type: application/json
Accept: application/json
Accept-Language: zh-CN
```


ACCESS_TOKEN 可以联系客服创建，在对应用户的 API 密钥中创建。每一个 api 请求都要在 HTTP 请求头中包含 密钥，具体格式查看上面的 HTTP 请求头格式。


Accept-Language 多语言设置，可以不设置，默认中文简体 zh-CN。有效值：中文简体：zh-CN ；英文：en 

#### 2 创建运单
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/create`
##### 2-1 请求报文示例

```javascript
{
    "shipment": {
        "service": "B2B",
        "store_id": "",
        "client_reference": "",
        "parcel_count": 2,
        "attrs": [

        ],
        "vat_number": "",
        "expected_arrived_time": 1742524576,
        "delivery_time": [
            1742594576,
            1742194576
        ],
        "ioss": "",
        "from_address": {
            "name": "API TEST",
            "company": "ParcelC",
            "tel": "1818181811",
            "mobile": "",
            "address_1": "Amazonstrasse 1",
            "address_2": "",
            "address_3": "",
            "city": "Rheinberg",
            "state": "",
            "country": "DE",
            "postcode": "47495",
            "email": ""
        },
        "to_address": {
            "name": "API TEST",
            "company": "ParcelC",
            "tel": "1818181811",
            "mobile": "",
            "address_1": "Amazonstrasse 1",
            "address_2": "",
            "address_3": "",
            "city": "Rheinberg",
            "state": "",
            "country": "DE",
            "postcode": "47495",
            "email": ""
        },
        "parcels": [
            {
                "number": 1,
                "reference": "",
                "client_weight": 2,
                "client_length": 3,
                "client_width": 4,
                "client_height": 5,
                "declarations": [
                    {
                        "sku": "testsku",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "purchase_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "origin": "",
                        "photos": "",
                        "title": "",
                        "description": ""
                    },
                    {
                        "sku": "testsku2",
                        "name_zh": "zhongwenming2",
                        "name_en": "yingwenming2",
                        "unit_value": 22,
                        "qty": 2,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "purchase_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "origin": "",
                        "photos": "",
                        "title": "",
                        "description": ""
                    }
                ]
            },
            {
                "number": 2,
                "reference": "",
                "client_weight": 2,
                "client_length": 3,
                "client_width": 4,
                "client_height": 5,
                "declarations": [
                    {
                        "sku": "testsku",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "purchase_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "origin": "",
                        "photos": "",
                        "title": "",
                        "description": ""
                    },
                    {
                        "sku": "testsku2",
                        "name_zh": "zhongwenming2",
                        "name_en": "yingwenming2",
                        "unit_value": 22,
                        "qty": 2,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "purchase_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "origin": "",
                        "photos": "",
                        "title": "",
                        "description": ""
                    }
                ]
            }
        ],
        "signature": 0,
        "depot": "",
        "remark": "",
        "attachments": [
            {
                "name": "文件名.jpg",
                "url": "http:\/\/url"
            },
            {
                "name": "文件名2.jpg",
                "url": "http:\/\/url2"
            }
        ]
    }
}
```

##### 2-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "shipment": {
            "shipment_id": "10000060"
        }
    }
}
如果是二次换标的渠道，relabel为1，这里会直接返回系统标签，无需二次请求标签:
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "shipment": {
            "shipment_id": "10000060",
            "relabel": 1,
            "parcels": [
                {
                    "item_number": "10000060",
                    "label_url": ""
                }
            ]
        }
    }
}
```

##### 2-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment | 订单信息 | 是 | Shipment Object | 订单详细信息

**Shipment Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
service | 服务类型代码 | 是 | String | 通过get_service接口可以查看
store_id | 店铺名称 | 否 | String | 默认为空
client_reference | 客户订单号 | 否 | String | 
reference_1 | 参考号一 | 否 | String | 
reference_2 | 参考号二 | 否 | String | 
parcel_count | 箱子总数 | 是 | String | 
taxwith | 交税方式 | 否 | Int | 默认值为0 什么都不选择；1 不包税；2 包税；3 自主税号；4 自税递延
deliverywith | 交货条款 | 否 | String | 默认为空。ddu代表DDU;ddp代表DDP
exportwith | 报关方式 | 否 | Int | 默认值为0 什么都不选择；1 买单报关；2 报关退税；3 普通报关；4 合并报关；5 不报关；6 委托报关；7 单独报关；8 9610；9 9710；10 9810；11 0110；12 1039
importwith | 清关方式 | 否 | Int | 默认值为0 什么都不选择；1 一般贸易清关；2 快件清关
attrs | 物品属性 | 否 | array | 带电：elec 带磁：magnetic 危险品：danger 液体：liquid 粉末：powder 膏体：paste 敏感货：sensitive_goods 木制品：wood 纺织品：textile
vat_number | vat号 | 否 | String | 
ioss | IOSS号 | 否 | String | 
expected_arrived_time | 预计到仓时间 | 否 | Int | 传入unix时间戳或则字符时间如：2019-06-01 00:00:00
delivery_time | 预约送仓时间 | 否 | array | 该字段需要根据服务的设置来使用，传入unix时间戳或则字符时间如：2019-06-01 00:00:00
eori | eori号 | 否 | String | 
cod_amount | 代收金额 | 否 | String | 
cod_currency | 代收币种 | 否 | String | 
declaration_currency | 申报币种 | 否 | String | 
amazon_ref_id | Amazon Reference ID | 否 | String | 
to_warehouse_code | 仓库代码 | 否 | String | 
to_address | 收件人地址 | 是 | Address Object | 
from_address | 发件人地址 | 条件 | Address Object | 选填，如果填了，Address Object必填项要填上
parcels | 箱子 | 是 | Parcels Object Array | 
signature | 签名服务 | 否 | Int | 该字段需要根据服务的设置来使用，默认值为0 什么都不选择；1 无签名；2 成人签名；3 直接签名；4 间接签名
depot | 所在货站 | 否 | String | 
remark | 备注 | 否 | String | 
vat_address | VAT地址 | 否 | Object | 如果要填VAT地址的话，vat_number VAT号必填！
vat_address.company_en | VAT公司英文名 | 否 | String | 
vat_address.address | VAT注册地址 | 否 | String | 
vat_address.city_en | VAT注册城市 | 否 | String | 
vat_address.state_en | VAT注册省/州 | 否 | String | 
vat_address.country | VAT注册国家 | 否 | String | 
vat_address.postcode_en | VAT注册邮编 | 否 | String | 
attachments | 附件 | 否 | array | 
attachments[0].name | 附件名称 | 是 | string | 如果上传附件此字段必填
attachments[0].url | 附件链接 | 是 | string | http开头的URL链接，最大500个字符,如果上传附件此字段必填

**Address Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
name | 名称 | 是 | String | 
company | 公司名 | 否 | String | 
tel | 电话 | 否 | String | 
mobile | 手机 | 否 | String | 
city | 城市 | 是 | String | 
state | 省/州 | 否 | String | 
state_code | 省/州代码 | 否 | String | 
country | 国家 | 是 | String | 
postcode | 邮编 | 是 | String | 
email | 邮箱 | 否 | String | 
ext | 附加信息 | 否 | Ext Object | 
address_1 | 地址一 | 是 | String | 
address_2 | 地址二 | 否 | String | 
address_3 | 地址三 | 否 | String | 

**Ext Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
identity_card_no | 身份证号码 | 否 | String | 

**Parcels Object Array**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
number | 箱号 | 是 | String | 按1，2，3...顺序递增。有FBA箱号可以填写FBA箱号
reference | 参考号 | 否 | String | 
client_weight | 重量 | 条件 | Number | 单位kg。如果调用修改客户重量尺寸接口则必填
client_length | 长 | 否 | Number | 单位cm
client_width | 宽 | 否 | Number | 单位cm
client_height | 高 | 否 | Number | 单位cm
declarations | 申报信息 | 是 | Declarations Object Array | 中文品名和英文品名为必填，其他哪些必填需要跟客服联系

**Declarations Object Array**----

申报信息哪些必填需要跟客服联系，不同服务有不同的设置。也可以尝试请求，观察返回的错误信息。

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
sku | SKU | 否 | String | 
name_zh | 中文品名 | 是 | String | 
name_en | 英文品名 | 是 | String | 
unit_value | 申报单价 | 否 | Number | 
qty | 申报数量 | 否 | Int | 
material | 材质 | 否 | String | 
usage | 用途 | 否 | String | 
brand | 品牌名称 | 否 | String | 
brand_type | 品牌类型 | 否 | String | 
model | 型号 | 否 | String | 
sale_price | 销售价格 | 否 | Number | 
purchase_price | 采购价格 | 否 | Number | 
sale_url | 销售链接 | 否 | String | 
asin | ASIN | 否 | String | 
fnsku | FNSKU | 否 | String | 
weight | 单个产品重量 | 否 | Number | 
size | 尺寸 | 否 | String | 格式:10\*10\*10
photo_url | 图片链接 | 否 | String | 
hscode | 海关编码 | 否 | String | 
duty_rate | 税率 | 否 | Number | 
origin | 产地 | 否 | String | 
photos | 图片 | 否 | String | 
is_battery | 产品是否带电 | 否 | Int | 默认为0。1为是，0为否
is_magnetic | 产品是否带磁 | 否 | Int | 默认为0。1为是，0为否
battery_label | 电池标号 | 否 | String | 
battery_description | 电池描述 | 否 | String | 
title | 产品标题 | 否 | String | 
description | 产品描述 | 否 | String | 
platform | 平台 | 否 | String | 
amazon_ref_id |  亚马逊的Amazon Reference Id | 否 | String | 如果是同一个运单的话就填相同的，不同的话就填对应的
unit | 单位 | 否 | String | 

##### 2-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 运单号 | 否 | String | 
data.shipment.relabel | 是否换标 | 否 | String | 需要换标的小包才会有此字段。不存在或者 0 代表不用换标，get_labels 获取标签；1 代表要换标，下面 parcels 里面有系统标签
data.shipment.parcels.item_number | 单号 | 否 | String | 当relabel为1的时候才会有此字段
data.shipment.parcels.label_url | 标签文档的url地址 | 否 | String | 当relabel为1的时候才会有此字段，访问这个地址就能下载系统标签，标签格式是pdf


#### 3 获取标签
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_labels`
##### 3-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060"
    }
}
```

##### 3-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529477135,
    "data": {
        "shipment": {
            "shipment_id": "10000060",
            "carrier_code": "UPS",
            "tracking_number": "1Z30RF8767868768768",
            "relabel": 0,
            "parcels": [
                {
                    "item_number": "10000060U001",
                    "ext_number": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z32423482",
                    "label_url": "url"
                },
                {
                    "item_number": "10000060U002",
                    "ext_number": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z32423482",
                    "label_url": "url"
                }
            ]
        }
    }
}
```

##### 3-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户订单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填

##### 3-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 运单号 | 否 | String | 
data.shipment.carrier_code | 承运商 | 否 | String | 
data.shipment.tracking_number | 转单号 | 否 | String | 生成末端派送的标签会存在一定的延时，建议用轮询的方式，隔一段时间请求一次。如果转单号为空，还没有生成标签
data.shipment.relabel | 是否二次换标 | 否 | String | 为1时，返回系统标签无转单号，为0时返回末端标签及转单号
data.shipment.parcels.item_number | 系统箱号 | 否 | String | 
data.shipment.parcels.ext_number | 扩展箱号 | 否 | String | 客户箱号。如果一开始传的是数字1开始自增的话，不会被记录
data.shipment.parcels.label_url | 标签文档的url地址 | 否 | String | 访问这个地址就能下载标签，标签格式是pdf
data.shipment.parcels.carrier_code | 承运商 | 否 | String | 
data.shipment.parcels.tracking_number | 箱转单号 | 否 | String | 
data.shipment.system_label_urls | 系统标签总url地址 | 否 | Array | 仅系统标签有返回，每条url地址最多为100个标签


#### 4 获取转单号
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_tracking_numbers`
##### 4-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060"
    }
}
```

##### 4-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529477135,
    "data": {
        "shipment": {
            "shipment_id": "10000060",
            "carrier_code": "UPS",
            "tracking_number": "1Z30RF8767868768768",
            "parcels": [
                {
                    "item_number": "10000060U001",
                    "ext_number": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z32423482"
                },
                {
                    "item_number": "10000060U002",
                    "ext_number": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z32423482"
                }
            ]
        }
    }
}
```

##### 4-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户订单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填

##### 4-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 运单号 | 否 | String | 
data.shipment.carrier_code | 承运商 | 否 | String | 
data.shipment.tracking_number | 转单号 | 否 | String | 生成末端派送的标签会存在一定的延时，建议用轮询的方式，隔一段时间请求一次。如果转单号为空，还没有生成标签
data.shipment.parcels.item_number | 系统箱号 | 否 | String | 
data.shipment.parcels.ext_number | 扩展箱号 | 否 | String | 客户箱号。如果一开始传的是数字1开始自增的话，不会被记录
data.shipment.parcels.carrier_code | 承运商 | 否 | String | 
data.shipment.parcels.tracking_number | 箱转单号 | 否 | String | 


#### 5 取消订单
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/void`
##### 5-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060",
        "client_reference": ""
    }
}
```

##### 5-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1530175485,
    "data": {
        "shipment": {
            "shipment_id": "10000060"
        }
    }
}
```

##### 5-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填。

##### 5-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 系统的运单号 | 否 | String | 


#### 6 查询路由信息
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_tracking`
##### 6-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060",
        "client_reference": "",
        "tracking_number": "",
        "parcel_number": "",
        "waybill_number": "",
        "language": "zh"
    }
}
```

##### 6-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1545882249,
    "data": {
        "shipment": {
            "shipment_id": "HQ10017104",
            "status": "delivered",
            "carrier_code": "UPS",
            "tracking_number": "1Z1EW3190301183395",
            "parcel_number": "",
            "traces": [
                {
                    "info": "DELIVERED",
                    "time": 1536198325,
                    "location": ""
                },
                {
                    "info": "DESTINATION SCAN",
                    "time": 1536183689,
                    "location": ""
                },
                {
                    "info": "ORIGIN SCAN",
                    "time": 1536139700,
                    "location": ""
                }
            ]
        }
    }
}
```

##### 6-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填。
shipment.tracking_number | 转单号 | 条件 | String | 如果需要使用转单号时，为必填，shipment_id为非必填。
shipment.parcel_number | 系统箱号 | 否 | String | 查找箱子的路由信息。系统箱号有填写时会优先查询。
shipment.waybill_number | 系统提单号 | 否 | String | 如果需要使用提单号时，为必填，shipment_id为非必填。
shipment.language | 系统路由的语言 | 否 | String | 默认中文。可选择值：zh => 中文， en => 英文。末端派送的路由信息

##### 6-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 系统的运单号 | 否 | String | 
data.shipment.status | 订单状态 | 否 | String | 具体对应：已下单=>ready, 已收货=>picked, 转运中=>in_transit, 已签收=>delivered 退件=>returned, 已取消=>cancelled
data.shipment.carrier_code | 承运商 | 否 | String | 
data.shipment.tracking_number | 转单号 | 否 | String | 
data.shipment.parcel_number | 系统箱号 | 否 | String |  用系统箱号查询的时候此处才会有值
data.shipment.traces | 路由信息 | 否 | object | 
data.shipment.traces.info | 路由信息消息字段 | 否 | String | 
data.shipment.traces.time | 路由信息时间 | 否 | String | 


#### 7 修改客户重量尺寸
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/update_weight`
##### 7-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060",
        "client_reference": "",
        "parcels": [
            {
                "number": "10000060U001",
                "client_weight": "2",
                "client_length": "3",
                "client_width": "4",
                "client_height": "5"
            },
            {
                "number": "2",
                "client_weight": "2",
                "client_length": "3",
                "client_width": "4",
                "client_height": "5"
            }
        ]
    }
}
```

##### 7-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "shipment": {
            "shipment_id": "10000060"
        }
    }
}
```

##### 7-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填。
shipment.parcels | 箱子 | 是 | Parcels Object Array | 

##### 7-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 运单号 | 否 | String | 


#### 8 修改申报信息
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/update_declarations`
##### 8-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060",
        "client_reference": "",
        "parcels": [
            {
                "number": "10000060U001",
                "declarations": [
                    {
                        "sku": "testsku1111",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "brand_type": "",
                        "model": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "is_battery": 0,
                        "is_magnetic": 0
                    },
                    {
                        "sku": "testsku222",
                        "name_zh": "zhongwenming2",
                        "name_en": "yingwenming2",
                        "unit_value": 22,
                        "qty": 2,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "brand_type": "",
                        "model": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "is_battery": 0,
                        "is_magnetic": 0
                    }
                ]
            },
            {
                "number": "2",
                "declarations": [
                    {
                        "sku": "testsku222",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "brand_type": "",
                        "model": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "is_battery": 0,
                        "is_magnetic": 0
                    },
                    {
                        "sku": "testsku333",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "brand_type": "",
                        "model": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "is_battery": 0,
                        "is_magnetic": 0
                    }
                ]
            }
        ]
    }
}
```

##### 8-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "shipment": {
            "shipment_id": "10000060"
        }
    }
}
```

##### 8-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填。
shipment.parcels | 箱子 | 是 | Parcels Object Array | 

##### 8-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment.shipment_id | 运单号 | 否 | String | 


#### 9 获取运单信息
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_info`
##### 9-1 请求报文示例

```javascript
{
    "shipment": {
        "shipment_id": "10000060",
        "client_reference": ""
    }
}
```

##### 9-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1571656283,
    "data": {
        "shipment": {
            "shipment_id": "10000060",
            "client_reference": "",
            "self_reference": "",
            "service": "FBA-EU",
            "parcel_count": 2,
            "picked_count": 2,
            "amazon_ref_id": "",
            "attrs": [
                "elec"
            ],
            "to_warehouse_code": "",
            "to_address": {
                "name": "hugh",
                "company": "wahaha llc",
                "tel": "1818181811",
                "mobile": "",
                "address_1": "2580 CORPORATE PLACE",
                "address_2": "SUITE#F107",
                "address_3": "",
                "city": "MONTEREY PARK",
                "state": "CA",
                "state_code": "CA",
                "country": "US",
                "postcode": "91754",
                "email": ""
            },
            "from_address": {
                "name": "hugh",
                "company": "wahaha llc",
                "tel": "1818181811",
                "mobile": "",
                "address_1": "2580 CORPORATE PLACE",
                "address_2": "SUITE#F107",
                "address_3": "",
                "city": "MONTEREY PARK",
                "state": "CA",
                "state_code": "CA",
                "country": "US",
                "postcode": "91754",
                "email": ""
            },
            "chargeable_weight": "34",
            "charge_amount": "100",
            "charge_list": [
                {
                    "invoice_time": 1565581287,
                    "charge_type": "带电附加费",
                    "currency": "CNY",
                    "charge": "100",
                    "unit": "票",
                    "unit_price": "100"
                }
            ],
            "parcels": [
                {
                    "number": "10000060U001",
                    "ext_number": "ACC1000004U001",
                    "reference": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z12345678945611",
                    "client_weight": "18.35",
                    "client_length": "39",
                    "client_width": "41",
                    "client_height": "44",
                    "chargeable_weight": "9",
                    "chargeable_length": "40",
                    "chargeable_width": "30",
                    "chargeable_height": "20",
                    "declarations": [
                        {
                            "sku": "testsku21",
                            "name_zh": "zhongwenming",
                            "name_en": "yingwenming",
                            "unit_value": 11,
                            "qty": 1,
                            "material": "glass",
                            "usage": "play",
                            "brand": "",
                            "brand_type": "",
                            "model": "",
                            "sale_price": 0,
                            "sale_url": "",
                            "asin": "",
                            "fnsku": "fnsku",
                            "weight": 0,
                            "size": "",
                            "amazon_ref_id": "",
                            "photo_url": "",
                            "hscode": 1234567890,
                            "duty_rate": 0,
                            "photos": "",
                            "is_battery": 0
                        },
                        {
                            "sku": "testsku22",
                            "name_zh": "zhongwenming2",
                            "name_en": "yingwenming2",
                            "unit_value": 2,
                            "qty": 2,
                            "material": "glass",
                            "usage": "play",
                            "brand": "",
                            "brand_type": "",
                            "model": "",
                            "sale_price": 0,
                            "sale_url": "",
                            "asin": "",
                            "fnsku": "fnsku",
                            "weight": 0,
                            "size": "",
                            "amazon_ref_id": "",
                            "photo_url": "",
                            "hscode": 1234567890,
                            "duty_rate": 0,
                            "photos": "",
                            "is_battery": 0
                        }
                    ]
                },
                {
                    "number": "10000060U002",
                    "ext_number": "ACC1000004U002",
                    "reference": "",
                    "carrier_code": "UPS",
                    "tracking_number": "1Z12345678945612",
                    "client_weight": "18.35",
                    "client_length": "39",
                    "client_width": "41",
                    "client_height": "44",
                    "chargeable_weight": "9",
                    "chargeable_length": "40",
                    "chargeable_width": "30",
                    "chargeable_height": "20",
                    "declarations": [
                        {
                            "sku": "testsku22",
                            "name_zh": "zhongwenming2",
                            "name_en": "yingwenming2",
                            "unit_value": 22,
                            "qty": 2,
                            "material": "glass",
                            "usage": "play",
                            "brand": "",
                            "brand_type": "",
                            "model": "",
                            "sale_price": 0,
                            "sale_url": "",
                            "asin": "",
                            "fnsku": "fnsku",
                            "weight": 0,
                            "size": "",
                            "amazon_ref_id": "",
                            "photo_url": "",
                            "hscode": 1234567890,
                            "duty_rate": 0,
                            "photos": "",
                            "is_battery": 0
                        }
                    ]
                }
            ],
            "attachments": [
                {
                    "name": "文件名.xls",
                    "url": "文件url链接"
                },
                {
                    "name": "文件名2.txt",
                    "url": "文件2url链接"
                }
            ],
            "pod": [
                {
                    "name": "pod文件名.xls",
                    "url": "pod文件url链接"
                },
                {
                    "name": "pod文件名2.txt",
                    "url": "pod文件2url链接"
                }
            ],
            "remark": "",
            "status": "ready",
            "picking_time": 1565581287,
            "ship_time": 1565674887,
            "creat_time": 1565580997,
            "delivered_time": 0,
            "cancel_time": 0,
            "expected_arrived_time": 1742525573,
            "remote": 0,
            "def_fields_1": "",
            "def_fields_2": "",
            "def_fields_3": "",
            "def_fields_4": "44444444444444",
            "def_fields_5": "",
            "def_fields_6": "666666666",
            "def_fields_7": "",
            "def_fields_8": "",
            "def_fields_9": "",
            "def_fields_10": ""
        }
    }
}
```

##### 9-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 系统的运单号 | 条件 | String | 如果使用系统运单号时，为必填
shipment.client_reference | 客户单号 | 条件 | String | 如果需要使用客户订单号时，为必填，shipment_id为非必填。

##### 9-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.shipment | 订单信息 | 否 | Shipment Object | 
data.shipment.picked_count | 已收货箱数 | 否 | Number | 
data.shipment.chargeable_weight | 运单收费重 | 是 | Number | 
data.shipment.actual_volume | 运单实重 | 否 | Number | 
data.shipment.volume_weight | 运单材重 | 否 | Number | 
data.shipment.volume | 运单体积 | 否 | Number | 
data.shipment.parcels[0].client_weight | 客户箱子重量 | 否 | Number | 
data.shipment.parcels[0].client_length | 客户箱子长度 | 否 | Number | 
data.shipment.parcels[0].client_width | 客户箱子宽度 | 否 | Number | 
data.shipment.parcels[0].client_height | 客户箱子高度 | 否 | Number | 
data.shipment.parcels[0].chargeable_weight | 箱子收费重 | 是 | Number | 
data.shipment.parcels[0].chargeable_length | 箱子收费长度 | 是 | Number | 
data.shipment.parcels[0].chargeable_width | 箱子收费宽度 | 是 | Number | 
data.shipment.parcels[0].chargeable_height | 箱子收费高度 | 是 | Number | 
data.shipment.parcels[0].ext_number | 扩展箱号 | 否 | String | 客户箱号。如果一开始传的是数字1开始自增的话，不会被记录
data.shipment.parcels[0].reference | 参考号 | 否 | String | 
data.shipment.status | 运单状态 | 是 | String | 具体对应：已下单=>ready, 已收货=>picked, 转运中=>in_transit, 已签收=>delivered 退件=>returned, 已取消=>cancelled
data.shipment.picking_time | 拣货时间 | 否 | Number | 
data.shipment.ship_time | 出发时间 | 否 | Number | 
data.shipment.delivered_time | 签收时间 | 否 | Number | 
data.shipment.cancel_time | 取消时间 | 否 | Number | 
data.shipment.expected_arrived_time | 预计倒仓时间 | 否 | Number | 
data.shipment.charge_list | 费用 | 否 | Charge List Object | 
data.shipment.attachments | 附件 | 否 | Attachments Object | 
data.shipment.pod | POD文件 | 否 | Attachments Object | 
data.shipment.remote | 是否偏远 | 否 | Number | 1是偏远，0非偏远
data.shipment.def_fields_1 | 自定义字段1 | 否 | String | 
data.shipment.def_fields_2 | 自定义字段2 | 否 | String | 
data.shipment.def_fields_3 | 自定义字段3 | 否 | String | 
data.shipment.def_fields_4 | 自定义字段4 | 否 | String | 
data.shipment.def_fields_5 | 自定义字段5 | 否 | String | 
data.shipment.def_fields_6 | 自定义字段6 | 否 | String | 
data.shipment.def_fields_7 | 自定义字段7 | 否 | String | 
data.shipment.def_fields_8 | 自定义字段8 | 否 | String | 
data.shipment.def_fields_9 | 自定义字段9 | 否 | String | 
data.shipment.def_fields_10 | 自定义字段10 | 否 | String | 


**Charge List Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
invoice_time | 业务时间 | 是 | Number | 
charge_type | 费用类型 | 是 | String | 
currency | 币种 | 是 | String | 
charge | 费用 | 是 | String | 
unit | 单位 | 是 | String | 
unit_price | 单位费用 | 是 | String | 


**Attachments Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
name | 文件名 | 是 | String | 文件名称
url | 链接地址 | 是 | String | 文件的链接地址


#### 10 服务类型获取
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_services`
##### 10-1 请求报文示例

```javascript
{
    "services": {
        "type": "all"
    }
}
```

##### 10-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1530175485,
    "data": {
        "services": [
            {
                "code": "B2B",
                "name": "专线速运",
                "type": "b2b",
                "volume_weight_radix": "6000"
            },
            {
                "code": "B2C",
                "name": "小包",
                "type": "b2c",
                "volume_weight_radix": "6000"
            }
        ]
    }
}
```

##### 10-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
services.type | 服务类型 | 是 | String | 有效值：all 所有服务；b2b B2B大货服务；b2c B2C小包服务；ex 大货快递；

##### 10-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.service.code | 服务代码 | 否 | String | 创建运单的时候用到
data.service.name | 服务名称 | 否 | String | 
data.service.label_code | 标签代码 | 否 | String | 
data.service.type | 服务类型 | 否 | String | 
data.service.volume_weight_radix | 计泡系数 | 否 | String | 


#### 11 获取账户余额
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_account`
##### 11-1 请求报文示例

```javascript
{}
```

##### 11-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1595641446,
    "data": {
        "account": [
            {
                "name": "100099 CNY Account",
                "currency": "CNY",
                "balance": "8888.00",
                "arrears": "1111.00"
            },
            {
                "name": "test美元账户",
                "currency": "USD",
                "balance": "0.00",
                "arrears": "1111.00"
            }
        ]
    }
}
```

##### 11-3 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.account.name | 账户名称 | 是 | String | 
data.account.currency | 账户币种 | 是 | String | 
data.account.balance | 账户余额 | 是 | String | 
data.account.arrears | 账户欠款 | 是 | String | 


#### 12 运费试算
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/get_rate`
##### 12-1 请求报文示例

```javascript
{
    "shipment": {
        "service": "B2B",
        "store_id": "",
        "client_reference": "",
        "parcel_count": 2,
        "attrs": [

        ],
        "vat_number": "",
        "from_address": {
            "name": "API TEST",
            "company": "ParcelC",
            "tel": "1818181811",
            "mobile": "",
            "address_1": "Amazonstrasse 1",
            "address_2": "",
            "address_3": "",
            "city": "Rheinberg",
            "state": "",
            "country": "DE",
            "postcode": "47495",
            "email": ""
        },
        "to_address": {
            "name": "API TEST",
            "company": "ParcelC",
            "tel": "1818181811",
            "mobile": "",
            "address_1": "Amazonstrasse 1",
            "address_2": "",
            "address_3": "",
            "city": "Rheinberg",
            "state": "",
            "country": "DE",
            "postcode": "47495",
            "email": ""
        },
        "parcels": [
            {
                "number": 1,
                "client_weight": 2,
                "client_length": 3,
                "client_width": 4,
                "client_height": 5,
                "declarations": [
                    {
                        "sku": "testsku",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "title": "",
                        "description": ""
                    },
                    {
                        "sku": "testsku2",
                        "name_zh": "zhongwenming2",
                        "name_en": "yingwenming2",
                        "unit_value": 22,
                        "qty": 2,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "title": "",
                        "description": ""
                    }
                ]
            },
            {
                "number": 2,
                "client_weight": 2,
                "client_length": 3,
                "client_width": 4,
                "client_height": 5,
                "declarations": [
                    {
                        "sku": "testsku",
                        "name_zh": "zhongwenming",
                        "name_en": "yingwenming",
                        "unit_value": 11,
                        "qty": 1,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "title": "",
                        "description": ""
                    },
                    {
                        "sku": "testsku2",
                        "name_zh": "zhongwenming2",
                        "name_en": "yingwenming2",
                        "unit_value": 22,
                        "qty": 2,
                        "material": "glass",
                        "usage": "play",
                        "brand": "",
                        "sale_price": 0,
                        "sale_url": "",
                        "asin": "",
                        "fnsku": "fnsku",
                        "weight": 0,
                        "size": "",
                        "photo_url": "",
                        "hscode": 1234567890,
                        "duty_rate": 0,
                        "photos": "",
                        "title": "",
                        "description": ""
                    }
                ]
            }
        ],
        "remark": ""
    }
}
```

##### 12-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "charge": "100",
        "currency": "USD"
    }
}
无法获取费用:
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "info": "系统异常，原因：国家CN不可到"
    }
}
```

##### 12-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment | 订单信息 | 是 | Shipment Object | 订单详细信息

**Shipment Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
service | 服务代码 | 是 | String | 通过get_service接口可以查看
store_id | 店铺名称 | 否 | String | 默认为空
client_reference | 客户订单号 | 否 | String | 
reference_1 | 参考号一 | 否 | String | 
reference_2 | 参考号二 | 否 | String | 
parcel_count | 箱子总数 | 是 | String | 
taxwith | 交税方式 | 否 | Int | 默认值为0 什么都不选择；1 不包税；2 包税；3 自主税号；4：自税递延
deliverywith | 交货条款 | 否 | String | 默认为空。ddu代表DDU;ddp代表DDP 
exportwith | 报关方式 | 否 | Int | 默认值为0 什么都不选择；1 买单报关；2 报关退税；3 普通报关；4 合并报关；5 不报关；6 委托报关；7 单独报关；8 9610；9 9710；10 9810；11 0110；12 1039
importwith | 清关方式 | 否 | Int | 默认值为0 什么都不选择；1 一般贸易清关；2 快件清关
attrs | 物品属性 | 否 | array | 带电：elec 带磁：magnetic 危险品：danger
vat_number | vat号 | 否 | String | 
eori | eori号 | 否 | String | 
declaration_currency | 申报币种 | 否 | String | 
amazon_ref_id | Amazon Reference ID | 否 | String | 
to_warehouse_code | 仓库代码 | 否 | String | 
to_address | 收件人地址 | 是 | Address Object | 
from_address | 发件人地址 | 条件 | Address Object | 选填，如果填了，Address Object必填项要填上
parcels | 箱子 | 是 | Parcels Object Array | 
remark | 备注 | 否 | String | 

**Address Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
name | 名称 | 是 | String | 
company | 公司名 | 否 | String | 
tel | 电话 | 是 | String | 
mobile | 手机 | 否 | String | 
city | 城市 | 是 | String | 
state | 省/州 | 否 | String | 
state_code | 省/州代码 | 否 | String | 
country | 国家 | 是 | String | 
postcode | 邮编 | 是 | String | 
email | 邮箱 | 否 | String | 
ext | 附加信息 | 否 | Ext Object | 
address_1 | 地址一 | 是 | String | 
address_2 | 地址二 | 否 | String | 
address_3 | 地址三 | 否 | String | 

**Ext Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
identity_card_no | 身份证号码 | 否 | String | 

**Parcels Object Array**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
number | 箱号 | 是 | String | 按1，2，3...顺序递增。有FBA箱号可以填写FBA箱号
client_weight | 重量 | 条件 | Number | 单位kg。如果调用修改客户重量尺寸接口则必填
client_length | 长 | 否 | Number | 单位cm
client_width | 宽 | 否 | Number | 单位cm
client_height | 高 | 否 | Number | 单位cm
declarations | 申报信息 | 是 | Declarations Object Array | 中文品名和英文品名为必填，其他哪些必填需要跟客服联系

**Declarations Object Array**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
sku | SKU | 否 | String | 
name_zh | 中文品名 | 是 | String | 
name_en | 英文品名 | 是 | String | 
unit_value | 申报单价 | 否 | Number | 
qty | 申报数量 | 否 | Int | 
material | 材质 | 否 | String | 
usage | 用途 | 否 | String | 
brand | 品牌名称 | 否 | String | 
brand_type | 品牌类型 | 否 | String | 
model | 型号 | 否 | String | 
sale_price | 销售价格 | 否 | Number | 
sale_url | 销售链接 | 否 | String | 
asin | ASIN | 否 | String | 
fnsku | FNSKU | 否 | String | 
weight | 单个产品重量 | 否 | Number | 
size | 尺寸 | 否 | String | 格式:10\*10\*10
photo_url | 图片链接 | 否 | String | 
hscode | 海关编码 | 否 | String | 
duty_rate | 税率 | 否 | Number | 
photos | 图片 | 否 | String | 
is_battery | 产品是否带电 | 否 | Int | 默认为0。1为是，0为否
is_magnetic | 产品是否带磁 | 否 | Int | 默认为0。1为是，0为否
battery_label | 电池标号 | 否 | String | 
battery_description | 电池描述 | 否 | String | 
title | 产品标题 | 否 | String | 
description | 产品描述 | 否 | String | 
platform | 平台 | 否 | String | 
amazon_ref_id |  亚马逊的Amazon Reference Id | 否 | String | 如果是同一个运单的话就填相同的，不同的话就填对应的

##### 12-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.charge | 预估费用 | 否 | String | 
data.currency | 费用币种 | 否 | String | 
data.info | 信息提示 | 否 | String | 



#### 13 地址库信息
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/address`
##### 13-1 请求报文示例

```javascript
{
    "address": {
        "code": "",
        "service": "",
        "page": 1,
        "page_size": 30
    }
}
```

##### 13-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1595641446,
    "data": {
        "address": [
            {
                "code": "ABC1",
                "name": "AMAZON",
                "company": "AMAZON",
                "tel": "1234567890",
                "mobile": "",
                "address_1": "address 1",
                "address_2": "",
                "address_3": "",
                "city": "Breinigsville",
                "state": "PA",
                "country": "US",
                "postcode": "123456",
                "email": ""
            },
            {
                "code": "ABC2",
                "name": "AMAZON",
                "company": "AMAZON",
                "tel": "1234567890",
                "mobile": "",
                "address_1": "address 1",
                "address_2": "",
                "address_3": "",
                "city": "Breinigsville",
                "state": "PA",
                "country": "US",
                "postcode": "123456",
                "email": ""
            }
        ]
    }
}
```

##### 13-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
address.code | 地址代码 |  | String | 
address.service | 服务代码 |  | String | 这个服务支持的地址库
address.page | 当前页码 |  | Number | 默认第1页
address.page_size | 每页大小 |  | Number | 默认每页30条，最大100条

##### 13-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.address.code | 地址代码 | 是 | String | 
data.address.name | 姓名 | 是 | String | 
data.address.company | 公司名称 | 否 | String | 
data.address.mobile | 手机号码 | 否 | String | 
data.address.tel | 电话 | 否 | String | 
data.address.address_1 | 地址一 | 是 | String | 
data.address.address_2 | 地址二 | 否 | String | 
data.address.address_3 | 地址三 | 否 | String | 
data.address.city | 城市 | 是 | String | 
data.address.state | 省/州 | 否 | String | 
data.address.country | 国家 | 是 | String | 国家二字代码
data.address.postcode | 邮编 | 是 | String | 
data.address.email | 邮箱 | 否 | String | 
data.pagination.total | 总条数 | 是 | Number | 
data.pagination.page | 当前页数 | 是 | Number | 
data.pagination.page_size | 每页条数 | 是 | Number | 


#### 14 获取运单列表
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/list`
##### 14-1 请求报文示例

```javascript
{
    "time": 1649745567,
    "shipment": {
        "shipment_id": "1000023",
        "client_reference": "TEST123456",
        "status": "picked",
        "start_created": "2021-07-06 15:36:56",
        "end_created": "2021-07-06 15:36:56",
        "start_updated": "2021-07-06 15:36:56",
        "end_updated": "2021-07-06 15:36:56",
        "page": 1,
        "page_size": 30
    }
}
```

##### 14-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "查询成功",
    "data": {
        "shipment": [
            {
                "shipment_id": "10000465",
                "store_id": "",
                "service": "B2B",
                "client_reference": "BB002",
                "status": "in_transit",
                "parcel_count": 1,
                "attrs": [

                ],
                "to_address": {
                    "name": "Jane",
                    "company": "",
                    "tel": "",
                    "mobile": "",
                    "address_1": "Amazonstrasse 1",
                    "address_2": "",
                    "address_3": "",
                    "city": "Pforzheim",
                    "state": "",
                    "state_code": "",
                    "country": "AD",
                    "postcode": "75177",
                    "email": "",
                    "validated": 0
                },
                "parcels": [
                    {
                        "number": "10000060U001",
                        "ext_number": "ACC1000004U001",
                        "carrier_code": "UPS",
                        "tracking_number": "1Z12345678945611",
                        "client_weight": "18.35",
                        "client_length": "39",
                        "client_width": "41",
                        "client_height": "44",
                        "chargeable_weight": "9",
                        "chargeable_length": "40",
                        "chargeable_width": "30",
                        "chargeable_height": "20",
                        "declarations": [
                            {
                                "sku": "testsku21",
                                "name_zh": "zhongwenming",
                                "name_en": "yingwenming",
                                "unit_value": 11,
                                "qty": 1,
                                "material": "glass",
                                "usage": "play",
                                "brand": "",
                                "brand_type": "",
                                "model": "",
                                "sale_price": 0,
                                "sale_url": "",
                                "asin": "",
                                "fnsku": "fnsku",
                                "weight": 0,
                                "size": "",
                                "photo_url": "",
                                "hscode": 1234567890,
                                "duty_rate": 0,
                                "photos": "",
                                "is_battery": 0
                            },
                            {
                                "sku": "testsku22",
                                "name_zh": "zhongwenming2",
                                "name_en": "yingwenming2",
                                "unit_value": 2,
                                "qty": 2,
                                "material": "glass",
                                "usage": "play",
                                "brand": "",
                                "brand_type": "",
                                "model": "",
                                "sale_price": 0,
                                "sale_url": "",
                                "asin": "",
                                "fnsku": "fnsku",
                                "weight": 0,
                                "size": "",
                                "photo_url": "",
                                "hscode": 1234567890,
                                "duty_rate": 0,
                                "photos": "",
                                "is_battery": 0
                            }
                        ]
                    }
                ],
                "remark": "",
                "created": "2021-07-06 15:36:56",
                "def_fields_1": "",
                "def_fields_2": "",
                "def_fields_3": "",
                "def_fields_4": "44444444444444",
                "def_fields_5": "",
                "def_fields_6": "666666666",
                "def_fields_7": "",
                "def_fields_8": "",
                "def_fields_9": "",
                "def_fields_10": ""
            }
        ]
    }
}
```

##### 14-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.shipment_id | 运单号(多个使用,分割) | 否 | string | 
shipment.client_reference | 客户单号(多个使用,分割) | 否 | string | 
shipment.status | 状态(已下单=>ready, 已收货=>picked, 转运中=>in_transit, 已签收=>delivered 退件=>returned, 已取消=>cancelled) | 否 | string | 
shipment.start_created | 运单创建开始时间 | 否 | string | 
shipment.end_created | 运单创建结束时间 | 否 | string | 
shipment.start_updated | 运单更新开始时间 | 否 | string | 
shipment.end_updated | 运单更新结束时间 | 否 | string | 
shipment.page | 页数 | 否 | number | 默认第1页
shipment.page_size | 页数大小 | 否 | number | 默认每页30条，最大100条

##### 14-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | int | 1请求成功；0请求失败
info | 原因 | 是 | string | 错误的时候这里有错误原因
data.shipment | 运单数据 | 是 | object | 
data.shipment.shipment_id | 系统单号 | 是 | string | 
data.shipment.store_id | 店铺 | 否 | string | 
data.shipment.service_code | 服务代码 | 是 | string | 
data.shipment.client_reference | 客户单号 | 否 | string | 
data.shipment.status | 订单状态 | 是 | string | 具体对应：已下单=>ready, 已收货=>picked, 转运中=>in_transit, 已签收=>delivered 退件=>returned, 已取消=>cancelled
data.shipment.parcel_count | 箱数 | 是 | string | 
data.shipment.attrs | 属性 | 否 | string | 
data.shipment.to_address | 发往地址 | 是 | string | 
data.shipment.parcels | 货箱 | 是 | string | 
data.shipment.remark | 备注 | 否 | string | 
data.shipment.created | 创建日期 | 是 | string | 
data.shipment.def_fields_1 | 自定义字段1 | 否 | String | 
data.shipment.def_fields_2 | 自定义字段2 | 否 | String | 
data.shipment.def_fields_3 | 自定义字段3 | 否 | String | 
data.shipment.def_fields_4 | 自定义字段4 | 否 | String | 
data.shipment.def_fields_5 | 自定义字段5 | 否 | String | 
data.shipment.def_fields_6 | 自定义字段6 | 否 | String | 
data.shipment.def_fields_7 | 自定义字段7 | 否 | String | 
data.shipment.def_fields_8 | 自定义字段8 | 否 | String | 
data.shipment.def_fields_9 | 自定义字段9 | 否 | String | 
data.shipment.def_fields_10 | 自定义字段10 | 否 | String | 


#### 15 获取登录链接
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/user/login_url`
##### 15-1 请求报文示例

```javascript
{}
```

##### 15-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "",
    "time": 1530175485,
    "data": {
        "url": "访问链接这个链接自动登录客户端"
    }
}
```

##### 15-3 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | int | 1请求成功，0请求失败
info | 原因 | 是 | string | 
time | 时间 | 否 | int | 
data.url | 登录链接 | 是 | String | 访问链接这个链接自动登录客户端。1分钟内有效，1次访问次数。


#### 16 偏远邮编验证
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/check_remote`
##### 16-1 请求报文示例

```javascript
{
    "shipment": {
        "service": "B2B",
        "to_address": {
            "name": "API TEST",
            "company": "ParcelC",
            "tel": "1818181811",
            "mobile": "",
            "address_1": "Amazonstrasse 1",
            "address_2": "",
            "address_3": "",
            "city": "Rheinberg",
            "state": "",
            "country": "DE",
            "postcode": "47495",
            "email": ""
        }
    }
}
```

##### 16-2 返回报文示例

```javascript
{
    "status": 1,
    "info": "请求成功的完成",
    "time": 1529458913,
    "data": {
        "remote": 1
    }
}
```

##### 16-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment.service | 服务类型代码 | 是 | String | 通过get_service接口可以查看
shipment.to_address | 地址信息 | 是 | Address Object | 订单详细信息

**Address Object**----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
name | 名称 | 否 | String | 
company | 公司名 | 否 | String | 
tel | 电话 | 否 | String | 
mobile | 手机 | 否 | String | 
city | 城市 | 否 | String | 
state | 省/州 | 否 | String | 
state_code | 省/州代码 | 否 | String | 
country | 国家 | 是 | String | 
postcode | 邮编 | 是 | String | 
email | 邮箱 | 否 | String | 
ext | 附加信息 | 否 | Ext Object | 
address_1 | 地址一 | 否 | String | 
address_2 | 地址二 | 否 | String | 
address_3 | 地址三 | 否 | String | 

##### 16-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 
time | 请求返回时间戳 | 否 | Int | 
data.remote | 是否偏远 | 否 | String | 1是偏远，0非偏远


#### 17 上传快递标签
----
**请求地址:**`[POST] https://dfscom.nextsls.com/api/v5/shipment/delivery`
##### 17-1 请求报文示例

```javascript
{
    "delivery": {
        "shipment_id": "系统运单号",
        "shipment": {
            "carrier_code": "UPS",
            "carrier_tracking_number": "1Z123456789",
            "label": "http:\/\/xxx.com\/xxxx1.pdf"
        },
        "parcels": [
            {
                "number": "系统箱号",
                "ext_number": "扩展箱号",
                "carrier_code": "承运商代码",
                "carrier_tracking_number": "转单号",
                "label": "http:\/\/xxx.com\/xxxx1.pdf"
            },
            {
                "number": "系统箱号2",
                "ext_number": "扩展箱号2",
                "carrier_code": "承运商代码2",
                "carrier_tracking_number": "转单号2",
                "label": "http:\/\/xxx.com\/xxxx2.pdf"
            }
        ]
    }
}
```

##### 17-2 返回报文示例

```javascript
{
    "status": 1,
    "info": ""
}
```

##### 17-3 请求字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
shipment_id | 运单号 | 是 | String | 系统运单号
client_reference | 客户单号 | 否 | string | client_reference 和 shipment_id 二选一，同时使用优先识别shipment_id字段
shipment | 小包运单 | 否 | Object | 回传小包运单的快递标签时用该字段。shipment 和 parcels 二选一，同时使用优先识别shipment字段
shipment.carrier_code | 承运商代码 | 是 | String | 小包运单的承运商代码
shipment.carrier_tracking_number | 转单号 | 是 | String | 小包运单的转单号
shipment.label | 标签的 url 地址 | 否 | String | 标签 url 地址，pdf格式
parcels | 大货货箱信息 | 否 | Object | 回传大货运单的快递标签时用该字段，shipment 和 parcels 二选一，同时使用优先识别shipment字段
parcels[0].number | 系统箱号 | 是 | String | 系统箱号
parcels[0].ext_number | 扩展箱号 | 否 | String | 扩展箱号
parcels[0].carrier_code | 承运商代码 | 是 | String | 
parcels[0].carrier_tracking_number | 转单号 | 是 | String | 
parcels[0].label | 标签的 url 地址 | 否 | String | 箱子的标签 url 地址，pdf格式

##### 17-4 返回字段解析
----

字段 | 字段名称 | 是否必填 | 数据类型 | 描述
- | - | - | - | -
status | 状态 | 是 | Int | 1请求成功，0请求失败
info | 原因 | 是 | String | 


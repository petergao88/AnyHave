# 履约与售后语义层数据字典（Data Dictionary）

本数据字典定义 Issue #6 履约与售后语义层的核心业务对象、粒度与关键字段。OMS、WMS 与平台后台继续作为源数据系统；语义层负责统一状态口径、关联关系、证据引用与版本追溯。

> **状态声明**
> - 本文档对应的 RDF/OWL 与 SHACL 定义位于 `ontology/`，面向 **Apache Jena 6.3.0 + TDB2 + Fuseki 6.3.0（项目选定、尚未对活服务实测）**。
> - 任何仓库名称（如「萨凡纳仓」「美西仓」）与可售量扣锁口径均保持**待确认**；本文档不填写未确认财务数字，不接通外部真实账号。

---

## 1. 实体粒度总览

```text
Order（订单，按平台+市场+店铺限定作用域）
  ├── OrderLine（订单明细：SKU、购买数量）
  ├── Package（包裹：分配仓、承运商、跟踪号、面单记录）
  │     ├── PackageLine（包裹明细：关联 OrderLine + shippedQuantity）
  │     ├── ShippingLabel（面单记录：如 USPS 面单生成记录）
  │     ├── WarehouseHandoverRecord（仓库交接证明记录）
  │     └── LogisticsEvent（物流/仓储事件：打包、交接、揽收、运输、签收；含 Active/Revoked 状态）
  └── ReturnRequest（售后申请：Case ID、关联订单明细与退货数量、申请状态）
        └── RefundRecord（退款记录：退款 ID、关联申请/支付流水、状态、币种；金额核对口径待财务确认）

WarehouseStockSnapshot（仓库库存快照：按仓库 × SKU 独立保存，禁止跨仓合并）
SourceSyncMetadata（来源同步元数据：同步范围、最后成功时间、同步水位）
DerivedConclusion & Evidence（派生结论与证据：规则 ID、事实版本、结果版本、数据截至时间）
```

---

## 2. 核心实体与字段定义

### 2.1 Order（订单）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `platform` | 平台标识（如 TikTok Shop，具体授权待确认） | 不与平台主数据目录混淆 |
| `market` | 市场（如 US，具体市场清单待确认） | 需与店铺绑定 |
| `shopId` | 店铺标识（具体已核验店铺 ID 待确认） | **必填**；不同店铺的 `platformOrderId` 不能假设全局唯一 |
| `platformOrderId` | 平台订单号 | 须与 `(platform, shopId)` 组合唯一识别 |
| `platformDisplayStatus` | 平台侧展示状态 | 仅作平台视角原始事实，不等价于仓库交运结论 |
| `shipByDeadline` | 平台发货截止时间（ISO-8601 `xsd:dateTime`） | 来自平台订单字段，用于交运异常排序 |
| `allocatedWarehouse` | 订单分配仓（引用 `Warehouse`） | 如「萨凡纳仓（待确认）」「美西仓（待确认）」 |

### 2.2 OrderLine（订单明细）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `orderLineId` | 订单明细唯一 ID | 一笔订单可包含多个 SKU |
| `sku` | SKU 编码 | 同一 SKU 在同一订单内也可购买多件 |
| `orderedQuantity` | 购买数量（正整数） | 用于与 `PackageLine.shippedQuantity` 对照判断部分/全部签收 |

### 2.3 Package（包裹）与 PackageLine（包裹明细）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `packageId` | 包裹唯一 ID | 一笔订单可拆分多个包裹 |
| `warehouse` | 实际发货/分配仓库 | 须显式携带仓库确认状态（如待确认） |
| `carrier` | 承运商（如 `USPS`） | — |
| `trackingNumber` | 承运商跟踪号 | 可能存在错配，需支持纠错与旧结论撤销 |
| `packageLines[].orderLineId` | 关联的订单明细 ID | 拆单或部分发货时必备 |
| `packageLines[].shippedQuantity` | 本包裹装运该明细的数量 | **关键字段**：用于区分部分签收与全部签收，以及退货明细与原发货包裹匹配 |

### 2.4 ShippingLabel / WarehouseHandoverRecord / LogisticsEvent（履约与物流原始事实）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `recordId` | 来源记录唯一 ID | 用于去重、重放与证据追溯 |
| `sourceSystem` | 数据来源系统（平台 / ERP 或仓库 / 承运商 / 本地 fixture） | 必须可回答「来自哪个系统」 |
| `eventType` | 事件类型：`LabelGenerated`、`Packed`、`WarehouseHandover`、`CarrierScan`、`InTransit`、`Delivered` 等 | **严禁**把 `LabelGenerated` 等价为 `WarehouseHandover` |
| `recordStatus` | 有效状态：`Active`、`Revoked`、`Mismatched` | 被来源撤销或确认错配后变为 `Revoked`/`Mismatched`，触发旧结论撤销 |
| `eventTime` | 业务发生时间 | — |
| `receivedTime` | 系统接收时间 | 用于识别延迟回传与重放 |
| `asOf` | 数据截至时间 | 每条证据必填 |

### 2.5 ReturnRequest（售后申请）与 RefundRecord（退款记录）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `returnRequestId` | 售后申请 Case ID | 一笔订单可有多次售后申请与部分退货 |
| `orderLineId` / `returnQuantity` | 申请退货的订单明细与数量 | 真实多包裹场景下需与原发货 `PackageLine` 匹配 |
| `returnStatus` | 申请状态（如 `Submitted`、`Approved`、`Closed`） | — |
| `refundId` | 退款记录 ID | 一笔售后可能对应多笔分笔退款 |
| `paymentReference` | 关联的支付/退款流水引用 | SHACL 结构校验要求 |
| `refundStatus` | 退款记录状态：`Pending`、`Succeeded`、`Failed`、`Cancelled` 等 | 无记录时不自动等于「未发起退款」 |
| `currency` | 币种代码（如 `USD`） | SHACL 结构校验要求 |
| `reconciliationStatus` | 退款覆盖核对状态：`FULL`、`PARTIAL`、`PENDING_FINANCE_VERIFICATION` | 实际金额核对口径与财务数字交财务总监核验，当前保持待确认 |
| `validUntil` | 待处理记录有效时限（可选） | 判断待处理记录是否仍在有效时限内 |

### 2.6 WarehouseStockSnapshot（仓库库存快照）

| 字段 | 说明 | 约束与注意点 |
|---|---|---|
| `warehouseCode` / `warehouseName` | 仓库标识与名称 | 「萨凡纳仓」「美西仓」均为**待确认**，展示必须附带「待确认」 |
| `sku` | SKU 编码 | — |
| `sellableQuantity` | 源系统上报的可售量数值（可选/仅来自 fixture） | **禁止**把两个仓库的可售量合并为一个数字 |
| `sellableRuleStatus` | 口径状态：固定标明「**可售量是否已扣锁定库存：待确认**」 | 确认前不得按“已扣锁定库存”解释 |
| `orderReservedQuantity` | 订单占用量（如有） | 按仓库独立记录 |
| `snapshotAsOf` | 库存快照时间 | 必须与库存数值成对展示 |

### 2.7 SourceSyncMetadata（来源同步元数据）

每个数据来源（平台、ERP/仓库、承运商、退款来源）至少维护：

| 字段 | 说明 |
|---|---|
| `sourceSystem` | 数据来源名称 |
| `coverage` | 同步覆盖范围：`shopCovered`、`requestCovered`、`dateRangeCovered`、`sourceCovered` |
| `lastSuccessAt` | 最后一次同步成功时间 |
| `watermark` | 同步水位（系统已确认同步推进到的业务时间点） |

### 2.8 DerivedConclusion 与 Evidence（派生结论与证据）

- 原始事实、派生结论与证据三层分离。
- 每条结论记录：`conclusionType`、`status`、`appliedRules`（规则 ID 与说明）、`evidence`（原始事实引用列表）、`sourceSystems`、`dataAsOf`、`factVersion`、`resultVersion`、`sampleMeta`（标识是否为教学样例或合成样例，永不冒充生产验收证据）。

# 教学样例与合成样例边界说明（TEACHING SAMPLES）

本目录包含两类本地测试与教学数据：

1. **`fixtures/teaching/`（教学样例）**：
   - 沿用方法指南第四节与第七节的教学标识：`ORDER-1001`、`PKG-001`、`RETURN-001`、`REFUND-001`、`EVENT-001`、`ORDER-1002`，以及教学规则名 `PACK-DELIVERED` 与教学数据版本 `V37`。
   - 所有教学样例均显式携带 `sampleKind: "teaching"` 与 `productionAcceptanceEvidence: false`，在任何输出中均标注为 **「教学样例（非生产验收证据）」**。
   - 指南原文已明确说明：**「以上是教学样例和预期结果，代码未在实际 Jena 服务中执行。」**
   - 严禁将上述教学标识或预期结果充当真实店铺数据、已跑通的 Jena 活服务实测或生产验收证据。

2. **`fixtures/cases/`（合成回归用例）**：
   - 为自动化测试判断口径 A（USPS 面单与仓库交运）与判断口径 B（退款数据缺失与覆盖检查）、事件撤销、多包裹部分签收与两仓库存分算而构造的本地合成样例。
   - 显式携带 `sampleKind: "synthetic-case"` 与 `productionAcceptanceEvidence: false`。
   - **不含**任何真实店铺账号、真实客户隐私、平台凭证或未确认真实财务数字。
   - 仓库名称「萨凡纳仓」「美西仓」均标注为**待确认**；可售量均标注「**可售量是否已扣锁定库存：待确认**」。

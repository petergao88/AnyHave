# 履约与售后语义层（Fulfillment Semantic Layer — Issue #6 首版）

本模块位于独立目录 `fulfillment-semantic-layer/`，对应 [GitHub Issue #6](https://github.com/petergao88/AnyHave/issues/6)（PRD-6 / REQ-6）的**首版（First Cut）**实现。

> **独立轨道与边界声明**
> - 本模块与平台主数据目录、本机中台演示对象完全分离；Anyhave / Najujewelry 为独立饰品品牌/店铺侧，**不得**被标记或归类为其他公司业务线。
> - 本模块与 Apache Jena / TDB2 / Fuseki **不得设为 PRD-1 至 PRD-5（Issue #1 至 #5）的上线前置**，不改变基线 v0.1 首闭环（商品证据包 → Amazon Listing 草稿 + TikTok 内容草稿 → 规则检查 → 人工复核）。
> - 本期**不是生产上线**，不交付完整三套生产运营看板，未接入 TikTok Shop、菜鸟 ERP/海外仓或 USPS 真实账号，不包含未确认财务数字。
> - 本期**不实现**任何高影响写操作：不自动退款、不改订单、不擅自切换履约、不改价、不上架、不开投、不对外发信。

## Jena / 存储选型（重要声明）

- **项目选定、尚未对活服务实测（Project selection, not live-tested）：**
  - **Apache Jena 6.3.0**（官方发布日期 2026-11-22，要求 Java 21+）
  - **TDB2** 作为目标持久化图存储
  - **Apache Jena Fuseki 6.3.0** 作为目标 SPARQL 查询服务
- 本首版环境中**未安装 JDK，也未启动或对接任何运行中的 Jena / Fuseki 实例**。本目录中的 Turtle 本体、Jena 规则与 SPARQL 查询均为**源码产物**，**从未在运行中的 Jena 6.3.0 / Fuseki 6.3.0 服务上实测通过**。
- 参考指南中的教学样例（如 `ORDER-1001`、`PKG-001`、`RETURN-001`、`REFUND-001`、`EVENT-001`）在本模块中统一标注为**教学样例（非生产验收证据）**。正如指南原文所述：「以上是教学样例和预期结果，代码未在实际 Jena 服务中执行。」

详见 [`docs/JENA-AND-STORAGE.md`](./docs/JENA-AND-STORAGE.md)。

## 两条核心判断口径（已用自动化测试锁定）

1. **判断口径 A — 发货与仓库交运**：
   - 仅存在 USPS 面单已生成记录时，系统只能确认「**面单已生成**」，**不得**断言「仓库已交运」，也**不得**因缺少交接记录而断言「未交运」。
   - 缺少仓库交接证据时，交运状态必须输出「**待核查**」或「**未知**」，并区分已打包、已交接、已有承运商扫描与数据未知。
2. **判断口径 B — 退货与退款状态**：
   - 当退款数据中没有可用成功记录时，**仅当**数据覆盖范围、同步进度和业务口径三项条件全部满足时，才允许给出确定性结论（如「尚未发起退款」；当前业务口径默认为**待确认 / 不允许**）。
   - 否则必须输出「**退款状态未知**」，并归入「待核查队列」，**不得**把「当前查询范围内找不到成功记录」（例如 `FILTER NOT EXISTS`）直接等同于「未发起退款」或「没有退款」。

详见 [`docs/JUDGMENT-RULES.md`](./docs/JUDGMENT-RULES.md)。

## 参考判断引擎说明

由于本机无 JDK 且本期不伪造 Jena 活服务测试结果，我们在 [`src/`](./src/) 中使用 Node.js 零外部依赖实现了一个轻量级**本地参考判断引擎（Reference Judgment Engine）**，用于将上述业务口径、证据追溯、待确认标识与 Agent 工具桩以可重复自动化测试的方式锁定。

> **注意**：该 Node.js 参考判断引擎仅作为首版进程内口径参考实现，**不是**经过实测验证的 Jena 推理器替代品。

## 目录结构

```text
fulfillment-semantic-layer/
  README.md                     # 模块总览与边界声明
  package.json                  # Node.js 脚本（仅使用内置 node:test，无第三方依赖）
  docs/
    JENA-AND-STORAGE.md         # Apache Jena 6.3.0 + TDB2 + Fuseki 6.3.0 选型与未实测声明
    JUDGMENT-RULES.md           # 判断口径 A/B、证据追溯、结论撤销与安全门禁规范
    DATA-DICTIONARY.md          # 业务实体粒度、多包裹 shippedQuantity、两仓分算口径
    UNCONFIRMED.md              # 全部待确认项清单（仓库名、可售量口径、财务核验等）
  ontology/
    fulfillment.ttl             # 履约/售后语义本体（源码产物，未对活服务实测）
    fulfillment-rules.rules     # Jena GenericRuleReasoner 风格规则（源码产物，未对活服务实测）
    shacl-shapes.ttl            # SHACL 结构校验形状（源码产物，未对活服务实测）
    queries/                    # SPARQL 查询源码（含 FILTER NOT EXISTS 边界警示）
  src/                          # Node.js 本地参考判断引擎与 Agent 只读/幂等工具桩
  tests/                        # 基于 node:test 的可重复自动化测试
  fixtures/
    TEACHING-SAMPLES.md         # 教学样例声明与非生产证据约束
    teaching/                   # 显式标记为「教学样例」的参考数据
    cases/                      # 测试用合成样例（非真实店铺数据，非生产验收证据）
  demo/
    cli.js                      # 本地只读演示脚本（非生产看板上线）
```

## 快速运行（本地只读验证）

需要 Node.js >= 20（本机已验证 Node.js v24.13.0）：

```powershell
# 运行全部自动化测试
npm --prefix fulfillment-semantic-layer test

# 运行本地只读演示（非生产看板上线）
npm --prefix fulfillment-semantic-layer run demo
```

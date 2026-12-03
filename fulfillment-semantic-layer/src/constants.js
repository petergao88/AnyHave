/**
 * Canonical constants, disclaimers, status codes, and rule identifiers
 * for the Issue #6 first-cut fulfillment semantic layer reference engine.
 *
 * NOTE: This Node.js engine is a first-cut, in-process reference implementation
 * of the business rules. It is NOT a substitute for a live-tested Apache Jena
 * 6.3.0 / TDB2 / Fuseki 6.3.0 reasoner.
 */

export const JENA_SELECTION = Object.freeze({
  status: "项目选定、尚未对活服务实测",
  statusEn: "Project selection, not live-tested",
  jenaVersion: "6.3.0",
  jenaReleaseDate: "2026-11-22",
  javaRequirement: "Java 21+",
  intendedStore: "TDB2",
  intendedQueryService: "Apache Jena Fuseki 6.3.0",
  liveTested: false,
  engineDisclaimer:
    "本地 Node.js 参考判断引擎（仅首版口径参考实现，不是经活服务实测验证的 Apache Jena 推理器替代品）。",
});

export const LABELS = Object.freeze({
  TEACHING_SAMPLE: "教学样例（非生产验收证据）",
  SYNTHETIC_CASE: "合成测试用例（非生产验收证据）",
  GUIDE_CAVEAT: "以上是教学样例和预期结果，代码未在实际 Jena 服务中执行。",
  WAREHOUSE_UNCONFIRMED_SUFFIX: "（待确认）",
  SELLABLE_QTY_UNCONFIRMED_NOTE: "可售量是否已扣锁定库存：待确认",
  DEMO_BANNER: "本地只读演示，不是生产看板上线",
});

export const UNCONFIRMED_WAREHOUSE_NAMES = Object.freeze([
  "萨凡纳仓",
  "美西仓",
]);

export const TEACHING_SAMPLE_IDS = Object.freeze([
  "ORDER-1001",
  "ORDER-1002",
  "PKG-001",
  "PKG-1002",
  "RETURN-001",
  "REFUND-001",
  "EVENT-001",
]);

export const SHIPPING_STATUS = Object.freeze({
  LABEL_GENERATED: "面单已生成",
  LABEL_UNKNOWN: "未知",
  PACKED: "已打包",
  PACKING_UNKNOWN: "未知",
  HANDOVER_CONFIRMED: "已交接",
  HANDOVER_PENDING_CHECK: "待核查",
  HANDOVER_UNKNOWN: "未知",
  CARRIER_SCANNED: "已有承运商扫描",
  CARRIER_SCAN_NOT_FOUND_IN_WINDOW: "同步范围内未发现承运商扫描（未知）",
  CARRIER_SCAN_UNKNOWN: "未知",
  PACKAGE_DELIVERED: "已签收",
  PACKAGE_DELIVERY_UNKNOWN: "未确认签收（未知）",
  ORDER_FULL_DELIVERED: "全部签收",
  ORDER_PARTIAL_DELIVERED: "部分签收",
  ORDER_DELIVERY_UNKNOWN: "未确认签收（未知）",
});

export const REFUND_STATUS = Object.freeze({
  PENDING: "待处理",
  FAILED: "退款失败",
  COMPLETED: "退款完成",
  PARTIAL: "部分退款",
  PENDING_FINANCE_RECONCILIATION: "退款状态待财务核对（金额核对口径待确认）",
  UNKNOWN: "退款状态未知",
  NOT_INITIATED: "尚未发起退款",
});

export const REFUND_QUEUES = Object.freeze({
  PENDING: "待处理退款队列",
  FAILED: "退款失败跟进队列",
  PARTIAL: "部分退款跟进队列",
  COMPLETED: "已完成退款归档",
  PENDING_VERIFICATION: "待核查队列",
  NOT_INITIATED: "尚未发起退款队列",
});

export const RULE_IDS = Object.freeze({
  SHIP_LABEL: "RULE-SHIP-LABEL-001",
  SHIP_PACK: "RULE-SHIP-PACK-002",
  SHIP_HANDOVER: "RULE-SHIP-HANDOVER-003",
  SHIP_CARRIER: "RULE-SHIP-CARRIER-004",
  SHIP_DELIVERY: "RULE-SHIP-DELIVERY-005",
  SHIP_ORDER_DELIVERY: "RULE-SHIP-ORDER-DELIVERY-006",
  REFUND_PENDING: "RULE-REFUND-PENDING-001",
  REFUND_FAILED: "RULE-REFUND-FAILED-002",
  REFUND_COMPLETED: "RULE-REFUND-COMPLETED-003",
  REFUND_PARTIAL: "RULE-REFUND-PARTIAL-004",
  REFUND_RECONCILE: "RULE-REFUND-RECONCILE-005",
  REFUND_UNKNOWN: "RULE-REFUND-UNKNOWN-006",
  REFUND_NOT_INITIATED: "RULE-REFUND-NOT-INITIATED-007",
});

export const REFUSED_HIGH_IMPACT_ACTIONS = Object.freeze([
  "refund",
  "modify_order",
  "switch_fulfillment",
  "change_price",
  "publish_listing",
  "launch_ad",
  "send_external_message",
]);

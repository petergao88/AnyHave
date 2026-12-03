import {
  JENA_SELECTION,
  REFUND_QUEUES,
  REFUND_STATUS,
  RULE_IDS,
} from "./constants.js";
import { assertNotProductionEvidence } from "./labeling.js";

function parseTimeMs(isoString) {
  if (typeof isoString !== "string" || isoString.trim() === "") return null;
  const ms = Date.parse(isoString);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Evaluates coverage, sync progress, and business policy gates required
 * before ANY determinate negative refund conclusion ("尚未发起退款") is allowed.
 *
 * Default business policy: allowDeterminateNotInitiated = false (待确认).
 */
export function evaluateRefundReadinessGates(input) {
  const sync = input?.syncMetadata ?? {};
  const coverage = sync.coverage ?? {};

  const coverageSatisfied =
    coverage.shopCovered === true &&
    coverage.requestCovered === true &&
    coverage.dateRangeCovered === true &&
    coverage.sourceCovered === true;

  const lastSuccessMs = parseTimeMs(sync.lastSuccessAt);
  const watermarkMs = parseTimeMs(sync.watermark);
  const requiredMs = parseTimeMs(input?.requiredAsOf);

  const syncProgressSatisfied =
    lastSuccessMs !== null &&
    watermarkMs !== null &&
    (requiredMs === null || watermarkMs >= requiredMs);

  const policy = input?.businessRulePolicy ?? {};
  const businessPolicySatisfied =
    policy.allowDeterminateNotInitiated === true &&
    typeof policy.confirmedBy === "string" &&
    policy.confirmedBy.trim().length > 0;

  const unmetReasons = [];
  if (!coverageSatisfied) {
    unmetReasons.push("数据覆盖范围未确认完整（店铺/申请/日期/来源任一未覆盖）");
  }
  if (!syncProgressSatisfied) {
    unmetReasons.push("退款来源同步进度或水位未达到所需时间点");
  }
  if (!businessPolicySatisfied) {
    unmetReasons.push(
      "业务口径尚未确认允许根据无记录判定「尚未发起退款」（当前默认待确认/不允许）"
    );
  }

  return {
    coverageSatisfied,
    syncProgressSatisfied,
    businessPolicySatisfied,
    allGatesSatisfied:
      coverageSatisfied && syncProgressSatisfied && businessPolicySatisfied,
    unmetReasons,
  };
}

/**
 * Evaluates a single ReturnRequest under Judgment Rule B (Refunds).
 *
 * Key invariants:
 * - When refund records contain no usable active record, NEVER infer
 *   「未发起退款」 or 「没有退款」 unless coverage, sync progress, AND
 *   confirmed business policy are ALL satisfied.
 * - Otherwise output 「退款状态未知」 and route to 「待核查队列」 (never into
 *   a determinate 「待退款」 or 「尚未发起退款」 queue).
 * - Supports explicit Pending (within valid window), Failed, Partial,
 *   Completed, and unreconciled Succeeded (交财务总监核验).
 */
export function evaluateRefundStatus(input) {
  const sampleMeta = assertNotProductionEvidence(input);
  const records = Array.isArray(input?.refundRecords) ? input.refundRecords : [];
  const activeRecords = records.filter(
    (r) => r && (r.recordStatus ?? "Active") === "Active"
  );

  const gates = evaluateRefundReadinessGates(input);
  const sync = input?.syncMetadata ?? {};
  const sourceSystems = new Set();
  if (sync.sourceSystem) sourceSystems.add(sync.sourceSystem);

  const evidence = activeRecords.map((r) => {
    if (r.sourceSystem) sourceSystems.add(r.sourceSystem);
    return {
      refundId: r.refundId ?? null,
      paymentReference: r.paymentReference ?? null,
      currency: r.currency ?? null,
      refundStatus: r.refundStatus ?? null,
      reconciliationStatus: r.reconciliationStatus ?? null,
      sourceSystem: r.sourceSystem ?? sync.sourceSystem ?? "UNKNOWN_SOURCE",
      asOf: r.asOf ?? null,
    };
  });

  const appliedRules = [];
  let status;
  let queue;
  let inferredNotInitiated = false;

  const validPending = activeRecords.filter(
    (r) => r.refundStatus === "Pending" && r.withinValidWindow !== false
  );
  const explicitFailed = activeRecords.filter(
    (r) => r.refundStatus === "Failed" && r.matchesTargetRefund !== false
  );
  const succeeded = activeRecords.filter((r) => r.refundStatus === "Succeeded");

  if (explicitFailed.length > 0) {
    status = REFUND_STATUS.FAILED;
    queue = REFUND_QUEUES.FAILED;
    appliedRules.push({
      ruleId: RULE_IDS.REFUND_FAILED,
      summary: "存在对应本次售后的明确失败退款记录，判定为「退款失败」。",
    });
  } else if (validPending.length > 0) {
    status = REFUND_STATUS.PENDING;
    queue = REFUND_QUEUES.PENDING;
    appliedRules.push({
      ruleId: RULE_IDS.REFUND_PENDING,
      summary: "存在有效时限内的明确待处理退款记录，判定为「待处理」。",
    });
  } else if (succeeded.length > 0) {
    const hasFull = succeeded.some((r) => r.reconciliationStatus === "FULL");
    const hasPartial = succeeded.some(
      (r) => r.reconciliationStatus === "PARTIAL"
    );

    if (hasFull) {
      status = REFUND_STATUS.COMPLETED;
      queue = REFUND_QUEUES.COMPLETED;
      appliedRules.push({
        ruleId: RULE_IDS.REFUND_COMPLETED,
        summary:
          "存在已确认覆盖本次应退总额的成功退款记录，判定为「退款完成」（实际财务核对口径须财务总监核验）。",
      });
    } else if (hasPartial) {
      status = REFUND_STATUS.PARTIAL;
      queue = REFUND_QUEUES.PARTIAL;
      appliedRules.push({
        ruleId: RULE_IDS.REFUND_PARTIAL,
        summary:
          "存在已确认仅部分覆盖本次应退的成功退款记录，判定为「部分退款」（支持分笔退款）。",
      });
    } else {
      status = REFUND_STATUS.PENDING_FINANCE_RECONCILIATION;
      queue = REFUND_QUEUES.PENDING_VERIFICATION;
      appliedRules.push({
        ruleId: RULE_IDS.REFUND_RECONCILE,
        summary:
          "存在成功退款记录，但累计金额是否覆盖本次应退总额尚未经财务口径核对，归入「待核查队列」。",
      });
    }
  } else if (gates.allGatesSatisfied) {
    status = REFUND_STATUS.NOT_INITIATED;
    queue = REFUND_QUEUES.NOT_INITIATED;
    inferredNotInitiated = true;
    appliedRules.push({
      ruleId: RULE_IDS.REFUND_NOT_INITIATED,
      summary:
        "数据覆盖范围、同步水位与已确认业务口径三项条件全部满足且无退款记录，判定为「尚未发起退款」。",
    });
  } else {
    status = REFUND_STATUS.UNKNOWN;
    queue = REFUND_QUEUES.PENDING_VERIFICATION;
    inferredNotInitiated = false;
    appliedRules.push({
      ruleId: RULE_IDS.REFUND_UNKNOWN,
      summary: `缺少可用退款记录且前置门禁未全部满足（${gates.unmetReasons.join("；")}），输出「退款状态未知」并进入「待核查队列」，严禁断言「未发起退款」。`,
    });
  }

  const timestamps = [
    ...evidence.map((e) => e.asOf),
    sync.lastSuccessAt,
    sync.watermark,
  ].filter((t) => typeof t === "string" && t.length > 0);
  const dataAsOf = timestamps.length > 0 ? timestamps.sort().at(-1) : null;

  return {
    shopId: input?.shopId ?? null,
    orderId: input?.orderId ?? null,
    returnRequestId: input?.returnRequestId ?? null,
    returnStatus: input?.returnStatus ?? null,
    refundStatus: status,
    queue,
    inferredNotInitiated,
    inDeterminatePendingQueue: queue === REFUND_QUEUES.PENDING,
    inDeterminateNotInitiatedQueue: queue === REFUND_QUEUES.NOT_INITIATED,
    gates,
    evidence,
    appliedRules,
    sourceSystems: Array.from(sourceSystems),
    syncMetadata: sync,
    dataAsOf,
    dataVersion: input?.dataVersion ?? {
      factVersion: "UNVERSIONED",
      resultVersion: "UNVERSIONED",
    },
    sampleMeta,
    engineNotice: JENA_SELECTION.engineDisclaimer,
  };
}

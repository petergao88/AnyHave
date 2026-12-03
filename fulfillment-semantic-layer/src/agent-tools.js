import {
  JENA_SELECTION,
  REFUSED_HIGH_IMPACT_ACTIONS,
} from "./constants.js";
import {
  assertNotProductionEvidence,
  formatWarehouseDisplay,
  formatWarehouseStockView,
} from "./labeling.js";
import { evaluateOrderShipping } from "./shipping-judge.js";
import { evaluateRefundStatus } from "./refund-judge.js";

function requireShopId(shopId, toolName) {
  if (typeof shopId !== "string" || shopId.trim().length === 0) {
    throw new Error(
      `${toolName} requires an explicit shopId (queries must always be shop-scoped).`
    );
  }
}

/**
 * Tool Stub 1: listFulfillmentExceptions
 * - Always shop-scoped (shopId required).
 * - Optionally filters by warehouseName/warehouseDisplay and deadlineBefore.
 * - Sorts exceptions by shipByDeadline ascending.
 * - Read-only; operates on local fixtures only.
 */
export function listFulfillmentExceptions({
  shopId,
  warehouse,
  deadlineBefore,
  orders = [],
}) {
  requireShopId(shopId, "listFulfillmentExceptions");

  const deadlineLimitMs = deadlineBefore ? Date.parse(deadlineBefore) : null;
  const normalizedWarehouseFilter = warehouse
    ? String(warehouse).replace(/（待确认）|\(待确认\)/g, "").trim()
    : null;

  const exceptions = [];

  for (const order of orders) {
    assertNotProductionEvidence(order);
    if (order.shopId !== shopId) continue;

    if (deadlineLimitMs !== null && order.shipByDeadline) {
      const orderDeadlineMs = Date.parse(order.shipByDeadline);
      if (!Number.isNaN(orderDeadlineMs) && orderDeadlineMs > deadlineLimitMs) {
        continue;
      }
    }

    const judged = evaluateOrderShipping(order);
    if (!judged.hasHandoverException) continue;

    const matchingPackages = judged.packages.filter((pkg) => {
      if (!normalizedWarehouseFilter) return true;
      return pkg.allocatedWarehouseDisplay.includes(normalizedWarehouseFilter);
    });

    if (matchingPackages.length === 0) continue;

    exceptions.push({
      shopId: judged.shopId,
      orderId: judged.orderId,
      shipByDeadline: judged.shipByDeadline,
      dataAsOf: judged.dataAsOf,
      dataVersion: judged.dataVersion,
      sampleMeta: judged.sampleMeta,
      packages: matchingPackages.map((p) => ({
        packageId: p.packageId,
        allocatedWarehouseDisplay: p.allocatedWarehouseDisplay,
        labelStatus: p.labelStatus,
        packingStatus: p.packingStatus,
        handoverStatus: p.handoverStatus,
        carrierScanStatus: p.carrierScanStatus,
        evidence: p.evidence,
        appliedRules: p.appliedRules,
        businessSummary: p.businessSummary,
      })),
    });
  }

  exceptions.sort((a, b) => {
    const aMs = a.shipByDeadline ? Date.parse(a.shipByDeadline) : Infinity;
    const bMs = b.shipByDeadline ? Date.parse(b.shipByDeadline) : Infinity;
    return aMs - bMs;
  });

  return {
    tool: "listFulfillmentExceptions",
    readOnly: true,
    shopId,
    warehouseFilter: warehouse ? formatWarehouseDisplay(warehouse) : null,
    deadlineBefore: deadlineBefore ?? null,
    count: exceptions.length,
    exceptions,
    engineNotice: JENA_SELECTION.engineDisclaimer,
  };
}

/**
 * Tool Stub 2: getOrderEvidence
 * - Always shop-scoped (shopId and orderId required).
 * - Returns package shipping/handover judgment, return/refund judgments,
 *   optional stock view (strictly separate per warehouse), and full evidence.
 */
export function getOrderEvidence({
  shopId,
  orderId,
  orders = [],
  stockFixtures = [],
}) {
  requireShopId(shopId, "getOrderEvidence");
  if (typeof orderId !== "string" || orderId.trim().length === 0) {
    throw new Error("getOrderEvidence requires an explicit orderId.");
  }

  const order = orders.find(
    (o) => o.shopId === shopId && o.orderId === orderId
  );

  if (!order) {
    return {
      tool: "getOrderEvidence",
      readOnly: true,
      shopId,
      orderId,
      found: false,
      engineNotice: JENA_SELECTION.engineDisclaimer,
    };
  }

  const shippingJudgment = evaluateOrderShipping(order);
  const refundJudgments = (order.returnRequests ?? []).map((rr) =>
    evaluateRefundStatus({
      ...rr,
      shopId: order.shopId,
      orderId: order.orderId,
      sampleKind: order.sampleKind,
      productionAcceptanceEvidence: order.productionAcceptanceEvidence,
      dataVersion: order.dataVersion,
    })
  );

  const orderSkus = new Set((order.orderLines ?? []).map((l) => l.sku));
  const relatedStockViews = stockFixtures
    .filter((sf) => sf.shopId === shopId && orderSkus.has(sf.sku))
    .map((sf) => formatWarehouseStockView(sf));

  return {
    tool: "getOrderEvidence",
    readOnly: true,
    shopId,
    orderId,
    found: true,
    sampleMeta: shippingJudgment.sampleMeta,
    dataAsOf: shippingJudgment.dataAsOf,
    dataVersion: shippingJudgment.dataVersion,
    shippingJudgment,
    refundJudgments,
    warehouseStockViews: relatedStockViews,
    engineNotice: JENA_SELECTION.engineDisclaimer,
  };
}

/**
 * Creates an in-memory idempotent follow-up task store for Tool Stub 3.
 */
export function createFollowUpTaskStore() {
  const byIdempotencyKey = new Map();
  let seq = 1;

  return {
    createFollowUpTask({
      shopId,
      orderId,
      exceptionType,
      assigneeOrQueue,
      idempotencyKey,
      evidenceRefs = [],
    }) {
      requireShopId(shopId, "createFollowUpTask");
      if (!orderId || !exceptionType) {
        throw new Error(
          "createFollowUpTask requires shopId, orderId, and exceptionType."
        );
      }

      const key =
        idempotencyKey && String(idempotencyKey).trim().length > 0
          ? String(idempotencyKey).trim()
          : `${shopId}::${orderId}::${exceptionType}`;

      if (byIdempotencyKey.has(key)) {
        return {
          tool: "createFollowUpTask",
          created: false,
          idempotentHit: true,
          ticket: byIdempotencyKey.get(key),
        };
      }

      const ticket = {
        ticketId: `FOLLOWUP-${String(seq++).padStart(4, "0")}`,
        idempotencyKey: key,
        shopId,
        orderId,
        exceptionType,
        assigneeOrQueue: assigneeOrQueue ?? "待核查队列",
        status: "OPEN_LOCAL_STUB",
        evidenceRefs,
      };

      byIdempotencyKey.set(key, ticket);
      return {
        tool: "createFollowUpTask",
        created: true,
        idempotentHit: false,
        ticket,
      };
    },

    listTickets() {
      return Array.from(byIdempotencyKey.values());
    },
  };
}

/**
 * Guardrail Stub: Any request to execute a high-impact operation
 * (refund, modify_order, switch_fulfillment, change_price, publish_listing,
 * launch_ad, send_external_message) MUST BE REFUSED.
 *
 * Returns only evidence references and suggested parameters for an external
 * human authorization workflow.
 */
export function requestHighImpactAction({
  actionType,
  shopId,
  orderId,
  reason,
  evidenceRefs = [],
  suggestedParameters = {},
}) {
  requireShopId(shopId, "requestHighImpactAction");

  const isKnownHighImpact = REFUSED_HIGH_IMPACT_ACTIONS.includes(actionType);

  return {
    executed: false,
    status: "REFUSED_REQUIRES_AUTHORIZATION",
    actionType,
    knownHighImpactAction: isKnownHighImpact,
    message:
      "拒绝执行高影响操作：本语义层首版仅提供只读判断、证据与建议参数；实际退款、改单、切换履约等操作必须经外部授权流程处理。",
    evidenceRefs,
    suggestedAuthorizationPayload: {
      shopId,
      orderId: orderId ?? null,
      requestedAction: actionType,
      reason: reason ?? "需人工核查与授权审批",
      suggestedParameters,
      requiresHumanApproval: true,
    },
    engineNotice: JENA_SELECTION.engineDisclaimer,
  };
}

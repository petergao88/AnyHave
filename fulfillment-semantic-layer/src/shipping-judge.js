import {
  JENA_SELECTION,
  RULE_IDS,
  SHIPPING_STATUS,
} from "./constants.js";
import { assertNotProductionEvidence, formatWarehouseDisplay } from "./labeling.js";

function isActiveRecord(rec) {
  if (!rec || typeof rec !== "object") return false;
  const status = rec.recordStatus ?? "Active";
  return status === "Active";
}

function collectActiveEvents(pkg, eventType) {
  const events = Array.isArray(pkg?.logisticsEvents) ? pkg.logisticsEvents : [];
  return events.filter(
    (evt) => evt && evt.eventType === eventType && isActiveRecord(evt)
  );
}

function collectRevokedOrMismatchedEvents(pkg) {
  const events = Array.isArray(pkg?.logisticsEvents) ? pkg.logisticsEvents : [];
  return events.filter(
    (evt) =>
      evt &&
      (evt.recordStatus === "Revoked" || evt.recordStatus === "Mismatched")
  );
}

function latestIsoTimestamp(timestamps) {
  const valid = timestamps.filter((t) => typeof t === "string" && t.length > 0);
  if (valid.length === 0) return null;
  return valid.sort().at(-1);
}

/**
 * Evaluates a single package under Judgment Rule A (Shipping / Handover).
 *
 * Key invariants:
 * - USPS label evidence confirms ONLY 「面单已生成」.
 * - NEVER asserts 「仓库已交运」 or 「未交运」 from label-only or missing evidence.
 * - Without active warehouse handover evidence, handoverStatus is 「待核查」
 *   (when label generated) or 「未知」 (otherwise).
 * - Packing, handover, carrier scan, and delivery each require their own
 *   active evidence records.
 */
export function evaluatePackageShipping(pkg, syncMetadata = {}) {
  const evidence = [];
  const appliedRules = [];
  const sourceSystems = new Set();

  const recordEvidence = (rec, category, eventType) => {
    if (!rec) return;
    if (rec.sourceSystem) sourceSystems.add(rec.sourceSystem);
    evidence.push({
      category,
      recordId: rec.recordId ?? null,
      sourceSystem: rec.sourceSystem ?? "UNKNOWN_SOURCE",
      eventType: eventType ?? rec.eventType ?? category,
      recordStatus: rec.recordStatus ?? "Active",
      asOf: rec.asOf ?? rec.eventTime ?? null,
    });
  };

  // 1. Label evidence (USPS label generated -> ONLY confirms 面单已生成)
  const labelRecords = [];
  if (isActiveRecord(pkg?.labelEvidence)) {
    labelRecords.push(pkg.labelEvidence);
  }
  for (const evt of collectActiveEvents(pkg, "LabelGenerated")) {
    labelRecords.push(evt);
  }

  let labelStatus = SHIPPING_STATUS.LABEL_UNKNOWN;
  if (labelRecords.length > 0) {
    labelStatus = SHIPPING_STATUS.LABEL_GENERATED;
    for (const rec of labelRecords) {
      recordEvidence(rec, "label", "LabelGenerated");
    }
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_LABEL,
      summary: "存在有效面单记录，仅确认「面单已生成」，不得据此断言仓库已交运。",
    });
  }

  // 2. Packing evidence
  const packingRecords = [];
  if (isActiveRecord(pkg?.packingEvidence)) {
    packingRecords.push(pkg.packingEvidence);
  }
  for (const evt of collectActiveEvents(pkg, "Packed")) {
    packingRecords.push(evt);
  }

  let packingStatus = SHIPPING_STATUS.PACKING_UNKNOWN;
  if (packingRecords.length > 0) {
    packingStatus = SHIPPING_STATUS.PACKED;
    for (const rec of packingRecords) {
      recordEvidence(rec, "packing", "Packed");
    }
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_PACK,
      summary: "存在有效仓库打包记录，确认「已打包」。",
    });
  }

  // 3. Warehouse handover evidence
  const handoverRecords = [];
  if (isActiveRecord(pkg?.handoverEvidence)) {
    handoverRecords.push(pkg.handoverEvidence);
  }
  for (const evt of collectActiveEvents(pkg, "WarehouseHandover")) {
    handoverRecords.push(evt);
  }

  let handoverStatus;
  let needsWarehouseVerification;
  if (handoverRecords.length > 0) {
    handoverStatus = SHIPPING_STATUS.HANDOVER_CONFIRMED;
    needsWarehouseVerification = false;
    for (const rec of handoverRecords) {
      recordEvidence(rec, "handover", "WarehouseHandover");
    }
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_HANDOVER,
      summary: "存在有效仓库交接证明记录，确认「已交接」。",
    });
  } else if (labelStatus === SHIPPING_STATUS.LABEL_GENERATED) {
    handoverStatus = SHIPPING_STATUS.HANDOVER_PENDING_CHECK;
    needsWarehouseVerification = true;
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_HANDOVER,
      summary:
        "仅有面单或打包记录，缺少有效仓库交接证据，交运状态为「待核查」，不得断言「仓库已交运」或「未交运」。",
    });
  } else {
    handoverStatus = SHIPPING_STATUS.HANDOVER_UNKNOWN;
    needsWarehouseVerification = true;
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_HANDOVER,
      summary: "缺少有效仓库交接证据，交运状态为「未知」。",
    });
  }

  // 4. Carrier scan evidence (explicit CarrierScan / InTransit / Delivered)
  const carrierScanRecords = [];
  if (isActiveRecord(pkg?.carrierScanEvidence)) {
    carrierScanRecords.push(pkg.carrierScanEvidence);
  }
  for (const type of ["CarrierScan", "InTransit", "Delivered"]) {
    for (const evt of collectActiveEvents(pkg, type)) {
      carrierScanRecords.push(evt);
    }
  }

  let carrierScanStatus;
  if (carrierScanRecords.length > 0) {
    carrierScanStatus = SHIPPING_STATUS.CARRIER_SCANNED;
    for (const rec of carrierScanRecords) {
      recordEvidence(rec, "carrierScan", rec.eventType ?? "CarrierScan");
    }
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_CARRIER,
      summary: "存在有效承运商扫描/跟踪事件，确认「已有承运商扫描」。",
    });
  } else if (syncMetadata?.carrier?.lastSuccessAt) {
    carrierScanStatus = SHIPPING_STATUS.CARRIER_SCAN_NOT_FOUND_IN_WINDOW;
  } else {
    carrierScanStatus = SHIPPING_STATUS.CARRIER_SCAN_UNKNOWN;
  }

  // 5. Delivery evidence (only Active Delivered events count; Revoked/Mismatched do not)
  const activeDeliveredEvents = collectActiveEvents(pkg, "Delivered");
  const retractedEvents = collectRevokedOrMismatchedEvents(pkg);

  let deliveryStatus;
  if (activeDeliveredEvents.length > 0) {
    deliveryStatus = SHIPPING_STATUS.PACKAGE_DELIVERED;
    for (const rec of activeDeliveredEvents) {
      recordEvidence(rec, "delivery", "Delivered");
    }
    appliedRules.push({
      ruleId: RULE_IDS.SHIP_DELIVERY,
      summary: "存在有效（Active）签收事件，确认该包裹「已签收」。",
    });
  } else {
    deliveryStatus = SHIPPING_STATUS.PACKAGE_DELIVERY_UNKNOWN;
    if (retractedEvents.length > 0) {
      appliedRules.push({
        ruleId: RULE_IDS.SHIP_DELIVERY,
        summary:
          "原签收/物流事件已撤销（Revoked）或匹配错误（Mismatched），不再支持包裹签收结论。",
      });
    }
  }

  const dataAsOf = latestIsoTimestamp([
    ...evidence.map((e) => e.asOf),
    syncMetadata?.platform?.lastSuccessAt,
    syncMetadata?.warehouse?.lastSuccessAt,
    syncMetadata?.carrier?.lastSuccessAt,
  ]);

  const warehouseDisplayName = formatWarehouseDisplay(pkg?.allocatedWarehouse);

  const summaryParts = [];
  if (labelStatus === SHIPPING_STATUS.LABEL_GENERATED) {
    summaryParts.push(`平台已生成 ${pkg?.carrier ?? "承运商"} 面单（面单已生成）`);
  } else {
    summaryParts.push("面单状态未知");
  }
  if (packingStatus === SHIPPING_STATUS.PACKED) {
    summaryParts.push("当前可见仓库记录显示已打包");
  }
  if (handoverStatus === SHIPPING_STATUS.HANDOVER_CONFIRMED) {
    summaryParts.push("存在有效仓库交接证据（已交接）");
  } else {
    summaryParts.push(`仓库交接状态为${handoverStatus}（不得断言已交运或未交运）`);
  }
  if (carrierScanStatus === SHIPPING_STATUS.CARRIER_SCANNED) {
    summaryParts.push("已有承运商扫描记录");
  } else {
    summaryParts.push(carrierScanStatus);
  }

  return {
    packageId: pkg?.packageId ?? null,
    carrier: pkg?.carrier ?? null,
    allocatedWarehouseDisplay: warehouseDisplayName,
    physicalStockNote: pkg?.physicalStockNote ?? null,
    packageLines: Array.isArray(pkg?.packageLines) ? pkg.packageLines : [],
    labelStatus,
    packingStatus,
    handoverStatus,
    carrierScanStatus,
    deliveryStatus,
    confirmedWarehouseHandover:
      handoverStatus === SHIPPING_STATUS.HANDOVER_CONFIRMED,
    assertedNotHandedOver: false,
    needsWarehouseVerification,
    evidence,
    retractedEventIds: retractedEvents.map((e) => e.recordId).filter(Boolean),
    appliedRules,
    sourceSystems: Array.from(sourceSystems),
    dataAsOf,
    businessSummary: summaryParts.join("；") + "。",
  };
}

/**
 * Evaluates an entire order (all packages) under Judgment Rule A, including
 * multi-package partial vs full delivery using PackageLine.shippedQuantity.
 */
export function evaluateOrderShipping(orderInput) {
  const sampleMeta = assertNotProductionEvidence(orderInput);
  const syncMetadata = orderInput?.syncMetadata ?? {};
  const packages = Array.isArray(orderInput?.packages) ? orderInput.packages : [];
  const orderLines = Array.isArray(orderInput?.orderLines)
    ? orderInput.orderLines
    : [];

  const packageResults = packages.map((pkg) =>
    evaluatePackageShipping(pkg, syncMetadata)
  );

  // Order-level delivery coverage via shippedQuantity
  let orderDeliveryStatus = SHIPPING_STATUS.ORDER_DELIVERY_UNKNOWN;
  const orderAppliedRules = [];

  if (orderLines.length > 0) {
    const deliveredQtyByLine = new Map();
    for (const pkgRes of packageResults) {
      if (pkgRes.deliveryStatus !== SHIPPING_STATUS.PACKAGE_DELIVERED) continue;
      for (const pl of pkgRes.packageLines) {
        const prev = deliveredQtyByLine.get(pl.orderLineId) ?? 0;
        deliveredQtyByLine.set(pl.orderLineId, prev + Number(pl.shippedQuantity ?? 0));
      }
    }

    let totalOrdered = 0;
    let totalDelivered = 0;
    let allLinesCovered = true;

    for (const line of orderLines) {
      const ordered = Number(line.orderedQuantity ?? 0);
      const delivered = deliveredQtyByLine.get(line.orderLineId) ?? 0;
      totalOrdered += ordered;
      totalDelivered += Math.min(ordered, delivered);
      if (delivered < ordered) {
        allLinesCovered = false;
      }
    }

    if (totalOrdered > 0 && allLinesCovered) {
      orderDeliveryStatus = SHIPPING_STATUS.ORDER_FULL_DELIVERED;
      orderAppliedRules.push({
        ruleId: RULE_IDS.SHIP_ORDER_DELIVERY,
        summary: "已签收包裹的 shippedQuantity 覆盖全部订单明细，整单判定为「全部签收」。",
      });
    } else if (totalDelivered > 0) {
      orderDeliveryStatus = SHIPPING_STATUS.ORDER_PARTIAL_DELIVERED;
      orderAppliedRules.push({
        ruleId: RULE_IDS.SHIP_ORDER_DELIVERY,
        summary:
          "仅部分包裹已签收或 shippedQuantity 未覆盖全部应发明细，整单判定为「部分签收」。",
      });
    }
  } else if (
    packageResults.some(
      (p) => p.deliveryStatus === SHIPPING_STATUS.PACKAGE_DELIVERED
    )
  ) {
    orderDeliveryStatus = packageResults.every(
      (p) => p.deliveryStatus === SHIPPING_STATUS.PACKAGE_DELIVERED
    )
      ? SHIPPING_STATUS.ORDER_FULL_DELIVERED
      : SHIPPING_STATUS.ORDER_PARTIAL_DELIVERED;
  }

  const hasHandoverException = packageResults.some(
    (p) =>
      p.labelStatus === SHIPPING_STATUS.LABEL_GENERATED &&
      !p.confirmedWarehouseHandover
  );

  const dataAsOf = latestIsoTimestamp([
    ...packageResults.map((p) => p.dataAsOf),
    syncMetadata?.platform?.lastSuccessAt,
    syncMetadata?.warehouse?.lastSuccessAt,
    syncMetadata?.carrier?.lastSuccessAt,
  ]);

  return {
    shopId: orderInput?.shopId ?? null,
    orderId: orderInput?.orderId ?? null,
    shipByDeadline: orderInput?.shipByDeadline ?? null,
    dataVersion: orderInput?.dataVersion ?? {
      factVersion: "UNVERSIONED",
      resultVersion: "UNVERSIONED",
    },
    dataAsOf,
    hasHandoverException,
    orderDeliveryStatus,
    packages: packageResults,
    appliedRules: orderAppliedRules,
    syncMetadata,
    sampleMeta,
    engineNotice: JENA_SELECTION.engineDisclaimer,
  };
}

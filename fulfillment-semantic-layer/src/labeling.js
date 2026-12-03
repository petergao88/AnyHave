import {
  LABELS,
  TEACHING_SAMPLE_IDS,
  UNCONFIRMED_WAREHOUSE_NAMES,
} from "./constants.js";

/**
 * Recursively extracts string identifiers from a fixture or object so we can
 * detect teaching sample IDs (ORDER-1001, PKG-001, RETURN-001, REFUND-001,
 * EVENT-001, ORDER-1002) even if a caller forgot to set sampleKind.
 */
function collectStrings(value, acc = []) {
  if (typeof value === "string") {
    acc.push(value);
    return acc;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, acc);
    return acc;
  }
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, acc);
  }
  return acc;
}

/**
 * Inspects a fixture/record and returns mandatory sample classification metadata.
 * Teaching samples are always labeled as 教学样例 and NEVER allowed as production
 * acceptance evidence.
 */
export function classifySample(input) {
  const strings = collectStrings(input);
  const matchedTeachingIds = TEACHING_SAMPLE_IDS.filter((id) =>
    strings.some((s) => s === id || s.includes(id))
  );

  const isTeaching =
    input?.sampleKind === "teaching" || matchedTeachingIds.length > 0;

  if (isTeaching) {
    return {
      sampleKind: "teaching",
      isTeachingSample: true,
      productionAcceptanceEvidence: false,
      displayLabel: LABELS.TEACHING_SAMPLE,
      matchedTeachingIds,
      caveat: LABELS.GUIDE_CAVEAT,
    };
  }

  return {
    sampleKind: input?.sampleKind ?? "synthetic-case",
    isTeachingSample: false,
    productionAcceptanceEvidence: false,
    displayLabel: input?.displayLabel ?? LABELS.SYNTHETIC_CASE,
    matchedTeachingIds: [],
    caveat: null,
  };
}

/**
 * Guard helper asserting that a fixture is NOT treated as production acceptance
 * evidence. Throws if someone attempts to mark a teaching sample as production
 * acceptance evidence.
 */
export function assertNotProductionEvidence(input) {
  const meta = classifySample(input);
  if (input?.productionAcceptanceEvidence === true) {
    throw new Error(
      `Forbidden: sample (${meta.displayLabel}) cannot be marked as production acceptance evidence.`
    );
  }
  return meta;
}

/**
 * Formats warehouse display names so that unconfirmed warehouse names
 * (萨凡纳仓, 美西仓) ALWAYS carry「待确认」and are never shown as verified
 * warehouse master data.
 */
export function formatWarehouseDisplay(warehouseName) {
  if (!warehouseName) {
    return "未知仓库（待确认）";
  }
  const trimmed = String(warehouseName).trim();
  const isKnownUnconfirmed = UNCONFIRMED_WAREHOUSE_NAMES.some((name) =>
    trimmed.includes(name)
  );
  if (trimmed.includes("待确认")) {
    return trimmed;
  }
  if (isKnownUnconfirmed) {
    return `${trimmed}${LABELS.WAREHOUSE_UNCONFIRMED_SUFFIX}`;
  }
  return `${trimmed}${LABELS.WAREHOUSE_UNCONFIRMED_SUFFIX}`;
}

/**
 * Formats two-warehouse stock snapshots strictly separately.
 * - Never merges two warehouses into one combined sellable quantity.
 * - Marks every warehouse name with「待确认」.
 * - Marks every sellable quantity with「可售量是否已扣锁定库存：待确认」.
 */
export function formatWarehouseStockView(stockFixture) {
  const sampleMeta = assertNotProductionEvidence(stockFixture);
  const snapshots = Array.isArray(stockFixture?.snapshots)
    ? stockFixture.snapshots
    : [];

  const warehouses = snapshots.map((snap) => ({
    warehouseCode: snap.warehouseCode,
    warehouseDisplayName: formatWarehouseDisplay(snap.warehouseName),
    warehouseMasterDataStatus: "待确认",
    sku: snap.sku ?? stockFixture?.sku ?? null,
    sellableQuantity: snap.sellableQuantity,
    sellableQuantityRuleNote: LABELS.SELLABLE_QTY_UNCONFIRMED_NOTE,
    sellableQuantityDisplay: `${snap.sellableQuantity}（${LABELS.SELLABLE_QTY_UNCONFIRMED_NOTE}）`,
    orderReservedQuantity: snap.orderReservedQuantity ?? null,
    snapshotAsOf: snap.snapshotAsOf ?? null,
    sourceSystem: snap.sourceSystem ?? "UNKNOWN_SOURCE",
  }));

  return {
    shopId: stockFixture?.shopId ?? null,
    sku: stockFixture?.sku ?? null,
    mergedSellableQuantityAllowed: false,
    warehouses,
    sellableQuantityRuleNote: LABELS.SELLABLE_QTY_UNCONFIRMED_NOTE,
    sampleMeta,
  };
}

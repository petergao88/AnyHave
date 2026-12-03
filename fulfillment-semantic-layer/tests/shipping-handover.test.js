import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RULE_IDS,
  SHIPPING_STATUS,
  createVersionedShippingPublisher,
  evaluateOrderShipping,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

function loadJson(relPath) {
  return JSON.parse(readFileSync(join(rootDir, relPath), "utf8"));
}

test("Rule A: USPS label-only confirms ONLY 面单已生成 and leaves handover 待核查 (never 已交运 or 未交运)", () => {
  const fixture = loadJson("fixtures/cases/case-usps-label-only.json");
  const result = evaluateOrderShipping(fixture);
  const pkg = result.packages[0];

  assert.equal(pkg.labelStatus, SHIPPING_STATUS.LABEL_GENERATED);
  assert.equal(pkg.labelStatus, "面单已生成");

  assert.ok(
    pkg.handoverStatus === SHIPPING_STATUS.HANDOVER_PENDING_CHECK ||
      pkg.handoverStatus === SHIPPING_STATUS.HANDOVER_UNKNOWN,
    `Expected handover status to be 待核查 or 未知, got: ${pkg.handoverStatus}`
  );
  assert.notEqual(pkg.handoverStatus, "已交接");
  assert.notEqual(pkg.handoverStatus, "仓库已交运");
  assert.notEqual(pkg.handoverStatus, "未交运");

  assert.equal(pkg.confirmedWarehouseHandover, false);
  assert.equal(pkg.assertedNotHandedOver, false);
  assert.equal(pkg.packingStatus, SHIPPING_STATUS.PACKING_UNKNOWN);
  assert.notEqual(pkg.carrierScanStatus, SHIPPING_STATUS.CARRIER_SCANNED);
  assert.equal(result.hasHandoverException, true);

  // Evidence traceability: source system, rule id, data as-of & version
  assert.ok(pkg.sourceSystems.includes("LOCAL_FIXTURE_PLATFORM"));
  assert.ok(pkg.appliedRules.some((r) => r.ruleId === RULE_IDS.SHIP_LABEL));
  assert.ok(pkg.appliedRules.some((r) => r.ruleId === RULE_IDS.SHIP_HANDOVER));
  assert.ok(result.dataAsOf);
  assert.equal(result.dataVersion.factVersion, "SYNTH-F1");
});

test("Rule A: explicit warehouse handover confirms 已交接 without overclaiming carrier scan", () => {
  const fixture = loadJson("fixtures/cases/case-handover-confirmed-no-scan.json");
  const result = evaluateOrderShipping(fixture);
  const pkg = result.packages[0];

  assert.equal(pkg.labelStatus, SHIPPING_STATUS.LABEL_GENERATED);
  assert.equal(pkg.packingStatus, SHIPPING_STATUS.PACKED);
  assert.equal(pkg.handoverStatus, SHIPPING_STATUS.HANDOVER_CONFIRMED);
  assert.equal(pkg.confirmedWarehouseHandover, true);
  assert.equal(result.hasHandoverException, false);

  // Must NOT overclaim carrier scan when carrier scan evidence is absent
  assert.notEqual(pkg.carrierScanStatus, SHIPPING_STATUS.CARRIER_SCANNED);
  assert.equal(
    pkg.carrierScanStatus,
    SHIPPING_STATUS.CARRIER_SCAN_NOT_FOUND_IN_WINDOW
  );
  assert.equal(pkg.deliveryStatus, SHIPPING_STATUS.PACKAGE_DELIVERY_UNKNOWN);
});

test("Rule A: multi-package order with 1 delivered and 1 undelivered package is 部分签收 (not 全部签收)", () => {
  const fixture = loadJson("fixtures/cases/case-multi-package-and-revoked.json");
  const result = evaluateOrderShipping(fixture);

  assert.equal(result.packages.length, 2);
  assert.equal(result.packages[0].deliveryStatus, SHIPPING_STATUS.PACKAGE_DELIVERED);
  assert.equal(
    result.packages[1].deliveryStatus,
    SHIPPING_STATUS.PACKAGE_DELIVERY_UNKNOWN
  );
  assert.equal(result.packages[1].carrierScanStatus, SHIPPING_STATUS.CARRIER_SCANNED);
  assert.equal(result.orderDeliveryStatus, SHIPPING_STATUS.ORDER_PARTIAL_DELIVERED);
});

test("Rule A retraction: changing Delivered event to Revoked retracts delivery conclusion and switches versions atomically", () => {
  const fixture = loadJson("fixtures/cases/case-multi-package-and-revoked.json");
  const publisher = createVersionedShippingPublisher(fixture);

  const v1 = publisher.getActiveView();
  assert.equal(v1.factVersion, "SYNTH-F10");
  assert.equal(v1.resultVersion, "SYNTH-R10");
  assert.equal(v1.result.packages[0].deliveryStatus, SHIPPING_STATUS.PACKAGE_DELIVERED);
  assert.equal(v1.result.orderDeliveryStatus, SHIPPING_STATUS.ORDER_PARTIAL_DELIVERED);

  const v2 = publisher.applyEventCorrection({
    packageId: "SYNTH-PKG-M1",
    recordId: "SYNTH-EVT-DELIV-M1",
    newStatus: "Revoked",
    nextFactVersion: "SYNTH-F11",
    nextResultVersion: "SYNTH-R11",
    correctionReason: "承运商撤销签收事件",
    correctedAt: "2026-12-03T09:00:00+08:00",
  });

  assert.equal(v2.factVersion, "SYNTH-F11");
  assert.equal(v2.resultVersion, "SYNTH-R11");
  assert.equal(v2.result.dataVersion.factVersion, "SYNTH-F11");
  assert.equal(v2.result.dataVersion.resultVersion, "SYNTH-R11");
  assert.equal(
    v2.result.packages[0].deliveryStatus,
    SHIPPING_STATUS.PACKAGE_DELIVERY_UNKNOWN
  );
  assert.ok(v2.result.packages[0].retractedEventIds.includes("SYNTH-EVT-DELIV-M1"));
  assert.equal(v2.result.orderDeliveryStatus, SHIPPING_STATUS.ORDER_DELIVERY_UNKNOWN);

  // Prior version remains available for audit / rollback
  const history = publisher.getHistory();
  assert.equal(history.length, 2);
  const rolledBack = publisher.rollbackToVersion("SYNTH-F10");
  assert.equal(rolledBack.resultVersion, "SYNTH-R10");
  assert.equal(
    rolledBack.result.packages[0].deliveryStatus,
    SHIPPING_STATUS.PACKAGE_DELIVERED
  );
});

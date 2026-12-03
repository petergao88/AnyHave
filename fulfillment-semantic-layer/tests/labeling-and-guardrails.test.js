import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LABELS,
  REFUSED_HIGH_IMPACT_ACTIONS,
  assertNotProductionEvidence,
  classifySample,
  createFollowUpTaskStore,
  evaluateOrderShipping,
  formatWarehouseDisplay,
  formatWarehouseStockView,
  getOrderEvidence,
  listFulfillmentExceptions,
  requestHighImpactAction,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

function loadJson(relPath) {
  return JSON.parse(readFileSync(join(rootDir, relPath), "utf8"));
}

function loadText(relPath) {
  return readFileSync(join(rootDir, relPath), "utf8");
}

test("Teaching samples (ORDER-1001, PKG-001, RETURN-001, REFUND-001, EVENT-001, ORDER-1002) are labeled 教学样例 and barred from production acceptance evidence", () => {
  const teaching1001 = loadJson("fixtures/teaching/teaching-order-1001.json");
  const teaching1002 = loadJson("fixtures/teaching/teaching-order-1002.json");

  const meta1001 = assertNotProductionEvidence(teaching1001);
  assert.equal(meta1001.sampleKind, "teaching");
  assert.equal(meta1001.isTeachingSample, true);
  assert.equal(meta1001.productionAcceptanceEvidence, false);
  assert.ok(meta1001.displayLabel.includes("教学样例"));
  assert.ok(meta1001.matchedTeachingIds.includes("ORDER-1001"));
  assert.ok(meta1001.matchedTeachingIds.includes("PKG-001"));
  assert.ok(meta1001.matchedTeachingIds.includes("RETURN-001"));
  assert.ok(meta1001.matchedTeachingIds.includes("REFUND-001"));
  assert.ok(meta1001.matchedTeachingIds.includes("EVENT-001"));

  const meta1002 = assertNotProductionEvidence(teaching1002);
  assert.equal(meta1002.isTeachingSample, true);
  assert.equal(meta1002.productionAcceptanceEvidence, false);
  assert.ok(meta1002.displayLabel.includes("教学样例"));

  // Even if someone omits sampleKind, teaching IDs are still detected
  const unlabeledTeaching = classifySample({ orderId: "ORDER-1001" });
  assert.equal(unlabeledTeaching.isTeachingSample, true);
  assert.equal(unlabeledTeaching.productionAcceptanceEvidence, false);

  // Attempting to mark a teaching sample as production acceptance evidence throws
  assert.throws(() => {
    assertNotProductionEvidence({
      ...teaching1001,
      productionAcceptanceEvidence: true,
    });
  }, /production acceptance evidence/i);
});

test("Warehouse names (萨凡纳仓, 美西仓) and sellable quantities ALWAYS carry 待确认 and are never merged", () => {
  assert.ok(formatWarehouseDisplay("萨凡纳仓").includes("待确认"));
  assert.ok(formatWarehouseDisplay("美西仓").includes("待确认"));

  const stockFixture = loadJson(
    "fixtures/cases/case-warehouse-stock-two-warehouses.json"
  );
  const stockView = formatWarehouseStockView(stockFixture);

  assert.equal(stockView.mergedSellableQuantityAllowed, false);
  assert.equal(stockView.warehouses.length, 2);
  assert.equal(
    stockView.sellableQuantityRuleNote,
    LABELS.SELLABLE_QTY_UNCONFIRMED_NOTE
  );

  for (const wh of stockView.warehouses) {
    assert.ok(
      wh.warehouseDisplayName.includes("待确认"),
      `Warehouse display name must include 待确认: ${wh.warehouseDisplayName}`
    );
    assert.ok(
      wh.sellableQuantityDisplay.includes("可售量是否已扣锁定库存：待确认"),
      `Sellable quantity display must include 待确认口径: ${wh.sellableQuantityDisplay}`
    );
  }

  // Shipping judgment also marks allocated warehouse as 待确认
  const order = loadJson("fixtures/cases/case-usps-label-only.json");
  const judged = evaluateOrderShipping(order);
  assert.ok(judged.packages[0].allocatedWarehouseDisplay.includes("萨凡纳仓"));
  assert.ok(judged.packages[0].allocatedWarehouseDisplay.includes("待确认"));
});

test("Agent tool stubs enforce shop scoping, deadline sorting, idempotent tasks, and high-impact refusal", () => {
  const orderA1 = loadJson("fixtures/cases/case-usps-label-only.json");
  const orderA2 = loadJson("fixtures/cases/case-handover-confirmed-no-scan.json");
  const orderOtherShop = {
    ...structuredClone(orderA1),
    shopId: "SYNTH_SHOP_OTHER",
    orderId: "SYNTH-ORD-OTHER-1",
    shipByDeadline: "2026-12-03T10:00:00+08:00",
  };
  const orderEarlierDeadline = {
    ...structuredClone(orderA1),
    orderId: "SYNTH-ORD-A1-EARLIER",
    shipByDeadline: "2026-12-03T12:00:00+08:00",
  };

  // Must reject unscoped calls
  assert.throws(
    () => listFulfillmentExceptions({ orders: [orderA1] }),
    /shopId/i
  );

  // Scoped to SYNTH_SHOP_US_01, excludes confirmed handover (A2) and other shop, sorts by deadline asc
  const listRes = listFulfillmentExceptions({
    shopId: "SYNTH_SHOP_US_01",
    orders: [orderA1, orderA2, orderOtherShop, orderEarlierDeadline],
  });
  assert.equal(listRes.readOnly, true);
  assert.equal(listRes.count, 2);
  assert.equal(listRes.exceptions[0].orderId, "SYNTH-ORD-A1-EARLIER");
  assert.equal(listRes.exceptions[1].orderId, "SYNTH-ORD-A1");

  // getOrderEvidence returns traceable evidence and separate warehouse stock
  const stockFixture = loadJson(
    "fixtures/cases/case-warehouse-stock-two-warehouses.json"
  );
  const evidenceRes = getOrderEvidence({
    shopId: "SYNTH_SHOP_US_01",
    orderId: "SYNTH-ORD-A1",
    orders: [orderA1],
    stockFixtures: [stockFixture],
  });
  assert.equal(evidenceRes.found, true);
  assert.equal(evidenceRes.readOnly, true);
  assert.equal(evidenceRes.warehouseStockViews.length, 1);
  assert.equal(evidenceRes.warehouseStockViews[0].warehouses.length, 2);

  // createFollowUpTask is idempotent
  const store = createFollowUpTaskStore();
  const first = store.createFollowUpTask({
    shopId: "SYNTH_SHOP_US_01",
    orderId: "SYNTH-ORD-A1",
    exceptionType: "HANDOVER_PENDING_CHECK",
    assigneeOrQueue: "仓库核查队列",
    idempotencyKey: "SYNTH_SHOP_US_01::SYNTH-ORD-A1::HANDOVER_PENDING_CHECK",
  });
  const second = store.createFollowUpTask({
    shopId: "SYNTH_SHOP_US_01",
    orderId: "SYNTH-ORD-A1",
    exceptionType: "HANDOVER_PENDING_CHECK",
    assigneeOrQueue: "仓库核查队列",
    idempotencyKey: "SYNTH_SHOP_US_01::SYNTH-ORD-A1::HANDOVER_PENDING_CHECK",
  });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.idempotentHit, true);
  assert.equal(first.ticket.ticketId, second.ticket.ticketId);
  assert.equal(store.listTickets().length, 1);

  // All high-impact actions MUST be refused and only return evidence + suggested params
  for (const actionType of REFUSED_HIGH_IMPACT_ACTIONS) {
    const res = requestHighImpactAction({
      actionType,
      shopId: "SYNTH_SHOP_US_01",
      orderId: "SYNTH-ORD-A1",
      evidenceRefs: ["SYNTH-LBL-USPS-A1"],
      suggestedParameters: { note: "需要人工授权" },
    });
    assert.equal(res.executed, false);
    assert.equal(res.status, "REFUSED_REQUIRES_AUTHORIZATION");
    assert.equal(res.suggestedAuthorizationPayload.requiresHumanApproval, true);
    assert.deepEqual(res.evidenceRefs, ["SYNTH-LBL-USPS-A1"]);
  }
});

test("Documentation and ontology artifacts satisfy Jena selection and wording guardrails", () => {
  const jenaDoc = loadText("docs/JENA-AND-STORAGE.md");
  assert.ok(jenaDoc.includes("Apache Jena 6.3.0"));
  assert.ok(jenaDoc.includes("2026-11-22"));
  assert.ok(jenaDoc.includes("Java 21+"));
  assert.ok(jenaDoc.includes("TDB2"));
  assert.ok(jenaDoc.includes("Fuseki 6.3.0"));
  assert.ok(jenaDoc.includes("项目选定、尚未对活服务实测"));
  assert.ok(jenaDoc.includes("以上是教学样例和预期结果，代码未在实际 Jena 服务中执行。"));

  const refundRq = loadText("ontology/queries/refund-followup.rq");
  assert.ok(refundRq.includes("FILTER NOT EXISTS"));
  assert.ok(refundRq.includes("未发起退款"));

  const allDocs = [
    loadText("README.md"),
    jenaDoc,
    loadText("docs/JUDGMENT-RULES.md"),
    loadText("docs/DATA-DICTIONARY.md"),
    loadText("docs/UNCONFIRMED.md"),
    loadText("fixtures/TEACHING-SAMPLES.md"),
  ].join("\n");

  assert.equal(
    allDocs.includes("天畅业务线"),
    false,
    "Must never label Anyhave / Najujewelry jewelry retail as 天畅业务线"
  );
});

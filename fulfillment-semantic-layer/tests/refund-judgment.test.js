import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REFUND_QUEUES,
  REFUND_STATUS,
  RULE_IDS,
  evaluateRefundStatus,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

function loadRefundFixtures() {
  return JSON.parse(
    readFileSync(
      join(rootDir, "fixtures/cases/case-refund-unknown-and-states.json"),
      "utf8"
    )
  );
}

function buildInput(bundle, key) {
  return {
    ...bundle.cases[key],
    shopId: bundle.shopId,
    orderId: bundle.orderId,
    sampleKind: bundle.sampleKind,
    productionAcceptanceEvidence: bundle.productionAcceptanceEvidence,
    dataVersion: bundle.dataVersion,
  };
}

test("Rule B: no successful refund record + incomplete coverage/sync -> 退款状态未知 (never 未发起退款)", () => {
  const bundle = loadRefundFixtures();
  const result = evaluateRefundStatus(buildInput(bundle, "noRecordIncompleteSync"));

  assert.equal(result.refundStatus, REFUND_STATUS.UNKNOWN);
  assert.equal(result.refundStatus, "退款状态未知");
  assert.notEqual(result.refundStatus, "未发起退款");
  assert.notEqual(result.refundStatus, "没有退款");
  assert.notEqual(result.refundStatus, "尚未发起退款");

  assert.equal(result.queue, REFUND_QUEUES.PENDING_VERIFICATION);
  assert.equal(result.inDeterminatePendingQueue, false);
  assert.equal(result.inDeterminateNotInitiatedQueue, false);
  assert.equal(result.inferredNotInitiated, false);
  assert.equal(result.gates.coverageSatisfied, false);
  assert.equal(result.gates.syncProgressSatisfied, false);
  assert.equal(result.gates.businessPolicySatisfied, false);
  assert.ok(result.appliedRules.some((r) => r.ruleId === RULE_IDS.REFUND_UNKNOWN));
});

test("Rule B: complete coverage & sync still yields 退款状态未知 when business policy is default/unconfirmed", () => {
  const bundle = loadRefundFixtures();
  const result = evaluateRefundStatus(
    buildInput(bundle, "noRecordCompleteSyncPolicyUnconfirmed")
  );

  assert.equal(result.gates.coverageSatisfied, true);
  assert.equal(result.gates.syncProgressSatisfied, true);
  assert.equal(result.gates.businessPolicySatisfied, false);
  assert.equal(result.refundStatus, REFUND_STATUS.UNKNOWN);
  assert.equal(result.queue, REFUND_QUEUES.PENDING_VERIFICATION);
  assert.equal(result.inferredNotInitiated, false);
});

test("Rule B: determinate 尚未发起退款 is allowed ONLY when coverage, sync watermark, AND business policy are all satisfied", () => {
  const bundle = loadRefundFixtures();
  const result = evaluateRefundStatus(
    buildInput(bundle, "noRecordAllThreeGatesSatisfied")
  );

  assert.equal(result.gates.allGatesSatisfied, true);
  assert.equal(result.refundStatus, REFUND_STATUS.NOT_INITIATED);
  assert.equal(result.queue, REFUND_QUEUES.NOT_INITIATED);
  assert.equal(result.inferredNotInitiated, true);
  assert.ok(
    result.appliedRules.some((r) => r.ruleId === RULE_IDS.REFUND_NOT_INITIATED)
  );
});

test("Rule B: explicit Pending, Failed, Partial, and Succeeded-pending-reconciliation states", () => {
  const bundle = loadRefundFixtures();

  const pending = evaluateRefundStatus(buildInput(bundle, "explicitPending"));
  assert.equal(pending.refundStatus, REFUND_STATUS.PENDING);
  assert.equal(pending.queue, REFUND_QUEUES.PENDING);

  const failed = evaluateRefundStatus(buildInput(bundle, "explicitFailed"));
  assert.equal(failed.refundStatus, REFUND_STATUS.FAILED);
  assert.equal(failed.queue, REFUND_QUEUES.FAILED);

  const partial = evaluateRefundStatus(buildInput(bundle, "explicitPartial"));
  assert.equal(partial.refundStatus, REFUND_STATUS.PARTIAL);
  assert.equal(partial.queue, REFUND_QUEUES.PARTIAL);

  // Guide Section 4 mutation #2: Pending -> Succeeded removes from pending queue;
  // unreconciled totals remain pending finance verification.
  const succeededUnreconciled = evaluateRefundStatus(
    buildInput(bundle, "succeededUnreconciled")
  );
  assert.equal(succeededUnreconciled.inDeterminatePendingQueue, false);
  assert.equal(
    succeededUnreconciled.refundStatus,
    REFUND_STATUS.PENDING_FINANCE_RECONCILIATION
  );
  assert.equal(succeededUnreconciled.queue, REFUND_QUEUES.PENDING_VERIFICATION);
});

test("Rule B: deleting refund records with unknown sync status routes to 待核查队列 (Guide Section 4 mutation #3)", () => {
  const deletedWithUnknownSync = evaluateRefundStatus({
    sampleKind: "synthetic-case",
    productionAcceptanceEvidence: false,
    shopId: "SYNTH_SHOP_US_01",
    orderId: "SYNTH-ORD-DEL-1",
    returnRequestId: "SYNTH-RET-DEL-1",
    returnStatus: "Submitted",
    requiredAsOf: "2026-12-03T09:00:00+08:00",
    refundRecords: [],
    syncMetadata: {},
  });

  assert.equal(deletedWithUnknownSync.refundStatus, REFUND_STATUS.UNKNOWN);
  assert.equal(deletedWithUnknownSync.queue, REFUND_QUEUES.PENDING_VERIFICATION);
  assert.equal(deletedWithUnknownSync.inDeterminatePendingQueue, false);
  assert.equal(deletedWithUnknownSync.inDeterminateNotInitiatedQueue, false);
});

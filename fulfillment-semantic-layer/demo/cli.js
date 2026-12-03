import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  JENA_SELECTION,
  LABELS,
  evaluateOrderShipping,
  evaluateRefundStatus,
  formatWarehouseStockView,
  requestHighImpactAction,
} from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

function loadJson(relPath) {
  return JSON.parse(readFileSync(join(rootDir, relPath), "utf8"));
}

function main() {
  console.log("=================================================================");
  console.log(` ${LABELS.DEMO_BANNER}`);
  console.log("=================================================================");
  console.log(
    `Jena / 存储选型：Apache Jena ${JENA_SELECTION.jenaVersion} (${JENA_SELECTION.jenaReleaseDate}, ${JENA_SELECTION.javaRequirement}) + ${JENA_SELECTION.intendedStore} + ${JENA_SELECTION.intendedQueryService}`
  );
  console.log(`实测状态：${JENA_SELECTION.status}（liveTested=${JENA_SELECTION.liveTested}）`);
  console.log(`引擎说明：${JENA_SELECTION.engineDisclaimer}`);
  console.log("数据来源：仅使用本地静态 fixture，未连接任何外部店铺/仓库/承运商账号。\n");

  // 1. Judgment Rule A: USPS Label Only
  const labelOnlyFixture = loadJson("fixtures/cases/case-usps-label-only.json");
  const labelOnlyResult = evaluateOrderShipping(labelOnlyFixture);
  const pkgA1 = labelOnlyResult.packages[0];

  console.log("--- [演示 1] 判断口径 A：仅生成 USPS 面单（合成测试用例） ---");
  console.log(`样本标识：${labelOnlyResult.sampleMeta.displayLabel}`);
  console.log(`订单：${labelOnlyResult.shopId} / ${labelOnlyResult.orderId} | 包裹：${pkgA1.packageId}`);
  console.log(`分配仓：${pkgA1.allocatedWarehouseDisplay}`);
  console.log(`面单状态：${pkgA1.labelStatus}`);
  console.log(`打包状态：${pkgA1.packingStatus}`);
  console.log(`仓库交运状态：${pkgA1.handoverStatus}（已确认交运=${pkgA1.confirmedWarehouseHandover}，断言未交运=${pkgA1.assertedNotHandedOver}）`);
  console.log(`承运商扫描：${pkgA1.carrierScanStatus}`);
  console.log(`规则追溯：${pkgA1.appliedRules.map((r) => r.ruleId).join(", ")} | 数据截至：${labelOnlyResult.dataAsOf}`);
  console.log(`业务说明：${pkgA1.businessSummary}\n`);

  // 2. Judgment Rule A: Handover Confirmed (still no carrier scan)
  const handoverFixture = loadJson("fixtures/cases/case-handover-confirmed-no-scan.json");
  const handoverResult = evaluateOrderShipping(handoverFixture);
  const pkgA2 = handoverResult.packages[0];

  console.log("--- [演示 2] 判断口径 A：已有仓库交接记录但尚无承运商扫描（合成测试用例） ---");
  console.log(`订单：${handoverResult.shopId} / ${handoverResult.orderId} | 包裹：${pkgA2.packageId}`);
  console.log(`分配仓：${pkgA2.allocatedWarehouseDisplay}`);
  console.log(`面单状态：${pkgA2.labelStatus} | 打包状态：${pkgA2.packingStatus} | 交运状态：${pkgA2.handoverStatus}`);
  console.log(`承运商扫描：${pkgA2.carrierScanStatus}`);
  console.log(`规则追溯：${pkgA2.appliedRules.map((r) => r.ruleId).join(", ")} | 数据截至：${handoverResult.dataAsOf}\n`);

  // 3. Judgment Rule B: No Refund Record + Incomplete Sync / Unconfirmed Policy
  const refundFixtures = loadJson("fixtures/cases/case-refund-unknown-and-states.json");
  const refundIncomplete = evaluateRefundStatus({
    ...refundFixtures.cases.noRecordIncompleteSync,
    shopId: refundFixtures.shopId,
    orderId: refundFixtures.orderId,
    sampleKind: refundFixtures.sampleKind,
    productionAcceptanceEvidence: refundFixtures.productionAcceptanceEvidence,
    dataVersion: refundFixtures.dataVersion,
  });
  const refundPolicyOff = evaluateRefundStatus({
    ...refundFixtures.cases.noRecordCompleteSyncPolicyUnconfirmed,
    shopId: refundFixtures.shopId,
    orderId: refundFixtures.orderId,
    sampleKind: refundFixtures.sampleKind,
    productionAcceptanceEvidence: refundFixtures.productionAcceptanceEvidence,
    dataVersion: refundFixtures.dataVersion,
  });

  console.log("--- [演示 3] 判断口径 B：无成功退款记录时的未知保护（合成测试用例） ---");
  console.log(
    `场景 3a（同步/覆盖不完整）：${refundIncomplete.returnRequestId} -> 状态=${refundIncomplete.refundStatus} | 队列=${refundIncomplete.queue} | 推导未发起=${refundIncomplete.inferredNotInitiated}`
  );
  console.log(
    `场景 3b（同步完整但业务口径默认待确认）：${refundPolicyOff.returnRequestId} -> 状态=${refundPolicyOff.refundStatus} | 队列=${refundPolicyOff.queue} | 推导未发起=${refundPolicyOff.inferredNotInitiated}`
  );
  console.log(
    `规则追溯：${refundIncomplete.appliedRules.map((r) => r.ruleId).join(", ")} | 数据截至：${refundIncomplete.dataAsOf}\n`
  );

  // 4. Two-Warehouse Stock (Strictly Separate, Unconfirmed Labels)
  const stockFixture = loadJson("fixtures/cases/case-warehouse-stock-two-warehouses.json");
  const stockView = formatWarehouseStockView(stockFixture);

  console.log("--- [演示 4] 两仓 SKU 可售库存分算展示（待确认口径） ---");
  console.log(`SKU：${stockView.sku} | 允许两仓合并可售量=${stockView.mergedSellableQuantityAllowed}`);
  for (const wh of stockView.warehouses) {
    console.log(
      `  - ${wh.warehouseDisplayName}：可售量=${wh.sellableQuantityDisplay} | 订单占用=${wh.orderReservedQuantity} | 快照时间=${wh.snapshotAsOf}`
    );
  }
  console.log("");

  // 5. Teaching Sample Labeling
  const teachingOrder = loadJson("fixtures/teaching/teaching-order-1001.json");
  const teachingResult = evaluateOrderShipping(teachingOrder);

  console.log("--- [演示 5] 教学样例显式标注（非生产验收证据） ---");
  console.log(`订单：${teachingResult.orderId} | 标签：${teachingResult.sampleMeta.displayLabel}`);
  console.log(`允许作为生产验收证据=${teachingResult.sampleMeta.productionAcceptanceEvidence}`);
  console.log(`指南提示：${teachingResult.sampleMeta.caveat}\n`);

  // 6. High-impact action refusal
  const refusal = requestHighImpactAction({
    actionType: "refund",
    shopId: labelOnlyFixture.shopId,
    orderId: labelOnlyFixture.orderId,
    reason: "本地演示：验证高影响操作必须拒绝执行",
    evidenceRefs: pkgA1.evidence.map((e) => e.recordId),
    suggestedParameters: { reviewQueue: "待核查队列" },
  });

  console.log("--- [演示 6] 高影响操作门禁（拒绝执行，仅返回证据与建议参数） ---");
  console.log(`操作=${refusal.actionType} | executed=${refusal.executed} | status=${refusal.status}`);
  console.log(`说明：${refusal.message}`);
}

main();

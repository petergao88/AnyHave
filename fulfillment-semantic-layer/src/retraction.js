import { evaluateOrderShipping } from "./shipping-judge.js";

/**
 * Lightweight versioned publication & conclusion retraction store.
 *
 * Demonstrates guide Section 5's requirement:
 * - Preserve original events & correction records with source/reference IDs
 * - Recompute derived conclusions when an event becomes Revoked / Mismatched
 * - Atomically switch factVersion and resultVersion together so readers never
 *   see new facts paired with stale conclusions
 * - Retain previous published versions for audit / rollback
 */
export function createVersionedShippingPublisher(initialOrder) {
  const initialFacts = structuredClone(initialOrder);
  const initialResult = evaluateOrderShipping(initialFacts);

  const history = [
    {
      factVersion: initialFacts.dataVersion?.factVersion ?? "V1",
      resultVersion: initialFacts.dataVersion?.resultVersion ?? "R1",
      publishedAt: initialResult.dataAsOf ?? "UNSPECIFIED",
      correctionReason: "INITIAL_PUBLISH",
      facts: initialFacts,
      result: initialResult,
    },
  ];

  let activeIndex = 0;

  return {
    getActiveView() {
      return history[activeIndex];
    },

    getHistory() {
      return history.map((entry, idx) => ({
        index: idx,
        isActive: idx === activeIndex,
        factVersion: entry.factVersion,
        resultVersion: entry.resultVersion,
        correctionReason: entry.correctionReason,
        orderDeliveryStatus: entry.result.orderDeliveryStatus,
      }));
    },

    /**
     * Applies a correction (e.g., marking a Delivered or Handover event as
     * Revoked or Mismatched), recomputes conclusions, and atomically switches
     * factVersion + resultVersion together.
     */
    applyEventCorrection({
      packageId,
      recordId,
      newStatus,
      nextFactVersion,
      nextResultVersion,
      correctionReason,
      correctedAt,
    }) {
      if (!["Revoked", "Mismatched", "Active"].includes(newStatus)) {
        throw new Error(`Unsupported recordStatus: ${newStatus}`);
      }

      const current = history[activeIndex];
      const nextFacts = structuredClone(current.facts);
      let updatedCount = 0;

      for (const pkg of nextFacts.packages ?? []) {
        if (packageId && pkg.packageId !== packageId) continue;

        if (pkg.handoverEvidence && pkg.handoverEvidence.recordId === recordId) {
          pkg.handoverEvidence.recordStatus = newStatus;
          updatedCount += 1;
        }
        if (pkg.labelEvidence && pkg.labelEvidence.recordId === recordId) {
          pkg.labelEvidence.recordStatus = newStatus;
          updatedCount += 1;
        }
        for (const evt of pkg.logisticsEvents ?? []) {
          if (evt.recordId === recordId) {
            evt.recordStatus = newStatus;
            updatedCount += 1;
          }
        }
      }

      if (updatedCount === 0) {
        throw new Error(`No matching event/record found for recordId=${recordId}`);
      }

      nextFacts.dataVersion = {
        factVersion: nextFactVersion,
        resultVersion: nextResultVersion,
      };

      const nextResult = evaluateOrderShipping(nextFacts);
      const nextEntry = {
        factVersion: nextFactVersion,
        resultVersion: nextResultVersion,
        publishedAt: correctedAt ?? nextResult.dataAsOf ?? "UNSPECIFIED",
        correctionReason:
          correctionReason ?? `record ${recordId} -> ${newStatus}`,
        facts: nextFacts,
        result: nextResult,
      };

      // Atomic switch of paired factVersion + resultVersion
      history.push(nextEntry);
      activeIndex = history.length - 1;
      return nextEntry;
    },

    rollbackToVersion(factVersion) {
      const idx = history.findIndex((h) => h.factVersion === factVersion);
      if (idx === -1) {
        throw new Error(`Unknown factVersion: ${factVersion}`);
      }
      activeIndex = idx;
      return history[activeIndex];
    },
  };
}

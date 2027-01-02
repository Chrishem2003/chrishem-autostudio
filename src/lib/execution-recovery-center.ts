export interface RecoveryRunRecord {
  id: string;
  automationId: string;
  status: string;
  startedAt: string;
  errorSummary: string | null;
  queueReviewRequired: boolean;
  steps: readonly {
    id: string;
    label: string | null;
    status: string;
    errorDetail: string | null;
    outcomeState: string;
  }[];
}

export type RecoveryQueueItem = {
  id: string;
  automationId: string;
  startedAt: string;
  status: string;
  severity: "critical" | "review";
  category: "external_outcome_uncertain" | "worker_lease_review";
  title: string;
  explanation: string;
  affectedSteps: string[];
  errorSummary: string | null;
};

/**
 * Builds a customer-scoped operator queue from already-authorized run history.
 * This is deliberately read-only: it never retries, resumes, or changes receipts.
 */
export function buildRecoveryQueue(runs: readonly RecoveryRunRecord[]): RecoveryQueueItem[] {
  const items: RecoveryQueueItem[] = [];
  for (const run of runs) {
    const uncertain = run.steps.filter((step) => step.outcomeState === "uncertain");
    if (uncertain.length) {
      items.push({
        id: run.id,
        automationId: run.automationId,
        startedAt: run.startedAt,
        status: run.status,
        severity: "critical",
        category: "external_outcome_uncertain",
        title: "External action outcome needs verification",
        explanation: "At least one step may have changed an external system. Verify the provider or destination record before attempting any retry.",
        affectedSteps: uncertain.map((step) => step.label || "Unnamed step").slice(0, 20),
        errorSummary: run.errorSummary,
      });
    } else if (run.queueReviewRequired) {
      items.push({
        id: run.id,
        automationId: run.automationId,
        startedAt: run.startedAt,
        status: run.status,
        severity: "review",
        category: "worker_lease_review",
        title: "Worker interruption needs review",
        explanation: "The queue worker lost its lease or could not confirm finalization. Inspect the run and its step history before taking further action.",
        affectedSteps: [],
        errorSummary: run.errorSummary,
      });
    }
  }
  return items.sort((a, b) => {
    const severity = Number(b.severity === "critical") - Number(a.severity === "critical");
    return severity || Date.parse(b.startedAt) - Date.parse(a.startedAt);
  });
}

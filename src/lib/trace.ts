import { simulateRun, type RunStep, type Workflow } from "./workflow";

export interface TraceFrame extends RunStep {
  index: number;
  at: number;
  varsIn: Record<string, unknown>;
  varsOut: Record<string, unknown>;
  added: string[];
  changed: string[];
}

export interface Trace {
  id: string;
  workflowId: string;
  workflowName: string;
  startedAt: number;
  frames: TraceFrame[];
  totalMs: number;
}

/**
 * Builds a structural preview trace only. It intentionally captures no runtime
 * payload and generates no sample values: no workflow step has executed.
 */
export function buildTrace(workflow: Workflow): Trace {
  const startedAt = Date.now();
  const steps = simulateRun(workflow);
  const frames: TraceFrame[] = steps.map((step, index) => ({
    ...step,
    index,
    at: startedAt,
    varsIn: {},
    varsOut: {},
    added: [],
    changed: [],
  }));

  return {
    id: `preview_${startedAt.toString(36)}`,
    workflowId: workflow.id,
    workflowName: workflow.name,
    startedAt,
    frames,
    totalMs: 0,
  };
}

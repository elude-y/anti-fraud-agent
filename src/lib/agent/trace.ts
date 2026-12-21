import type { AgentTraceKind, AgentTraceStep } from "@/lib/contracts";

type TraceEmitter = (step: AgentTraceStep) => void;

export interface StartTraceOptions {
  inputSummary?: string;
  toolName?: AgentTraceStep["toolName"];
  evidenceIds?: string[];
  round?: number;
  budgetUsed?: number;
  budgetLimit?: number;
}

export interface FinishTraceOptions {
  status?: AgentTraceStep["status"];
  outputSummary?: string;
  toolName?: AgentTraceStep["toolName"];
  evidenceIds?: string[];
  error?: string;
}

/**
 * 只记录可审计的「计划 -> 工具 -> 观察 -> 反思 -> 最终」摘要。
 * 不保存模型原始思维链；inputSummary/outputSummary 必须在调用方传入前完成脱敏。
 */
export class AgentTraceBuilder {
  private readonly steps: AgentTraceStep[] = [];

  constructor(
    private readonly runId: string,
    private readonly emit?: TraceEmitter,
  ) {}

  start(kind: AgentTraceKind, title: string, options: StartTraceOptions = {}) {
    const step: AgentTraceStep = {
      id: `trace-${this.steps.length + 1}-${Date.now()}`,
      runId: this.runId,
      step: this.steps.length + 1,
      kind,
      title,
      status: "running",
      startedAt: Date.now(),
      ...(options.inputSummary ? { inputSummary: options.inputSummary } : {}),
      ...(options.toolName ? { toolName: options.toolName } : {}),
      ...(options.evidenceIds?.length ? { evidenceIds: options.evidenceIds } : {}),
      ...(typeof options.round === "number" ? { round: options.round } : {}),
      ...(typeof options.budgetUsed === "number" ? { budgetUsed: options.budgetUsed } : {}),
      ...(typeof options.budgetLimit === "number" ? { budgetLimit: options.budgetLimit } : {}),
    };
    this.steps.push(step);
    this.notify(step);
    return step.id;
  }

  finish(id: string, options: FinishTraceOptions = {}) {
    const step = this.steps.find((item) => item.id === id);
    if (!step) return;
    step.status = options.status ?? "success";
    step.durationMs = Math.max(0, Date.now() - step.startedAt);
    if (options.outputSummary) step.outputSummary = options.outputSummary;
    if (options.toolName) step.toolName = options.toolName;
    if (options.evidenceIds?.length) step.evidenceIds = options.evidenceIds;
    if (options.error) step.error = options.error;
    this.notify(step);
  }

  skip(id: string, outputSummary?: string) {
    this.finish(id, { status: "skipped", outputSummary });
  }

  getToolCallCount() {
    return this.steps.filter((step) => (step.kind === "tool" || step.kind === "repair") && step.toolName && step.status !== "skipped").length;
  }

  getRetryCount() {
    return this.steps.filter((step) => step.kind === "repair" && step.status !== "skipped").length;
  }

  snapshot(): AgentTraceStep[] {
    return this.steps.map((step) => ({ ...step }));
  }

  private notify(step: AgentTraceStep) {
    this.emit?.({ ...step });
  }
}

import type { ResearchToolName, ToolBudgetSnapshot, ToolBudgetStopReason } from "@/lib/contracts";

export interface ToolBudgetClaim {
  index: number;
  remaining: number;
  tool: ResearchToolName | "reflection";
  purpose: "research" | "repair";
}

const HARD_LIMIT = 5;

/**
 * 单任务工具预算管理器。
 *
 * 预算在真正发起工具调用前扣除，失败调用同样计入消耗，避免通过失败重试绕过上限。
 * 上限固定不高于 5，环境变量只能收紧，不能突破。
 */
export class ToolCallBudget {
  readonly limit: number;
  private used = 0;
  private stopReason?: ToolBudgetStopReason;
  private readonly claims: Array<Omit<ToolBudgetClaim, "index" | "remaining">> = [];

  constructor(limit = HARD_LIMIT) {
    const requested = Number.isFinite(limit) ? Math.floor(limit) : HARD_LIMIT;
    this.limit = Math.max(1, Math.min(HARD_LIMIT, requested));
  }

  get remaining() {
    return Math.max(0, this.limit - this.used);
  }

  get exhausted() {
    return this.remaining === 0;
  }

  get usedCount() {
    return this.used;
  }

  canCall() {
    return this.remaining > 0;
  }

  claim(tool: ResearchToolName | "reflection", purpose: "research" | "repair" = "research"): ToolBudgetClaim | null {
    if (!this.canCall()) return null;
    this.used += 1;
    this.claims.push({ tool, purpose });
    return {
      index: this.used,
      remaining: this.remaining,
      tool,
      purpose,
    };
  }

  stop(reason: ToolBudgetStopReason) {
    this.stopReason = reason;
  }

  getRetryCount() {
    return this.claims.filter((claim) => claim.purpose === "repair").length;
  }

  snapshot(): ToolBudgetSnapshot {
    return {
      limit: this.limit,
      used: this.used,
      remaining: this.remaining,
      exhausted: this.exhausted,
      ...(this.stopReason ? { stopReason: this.stopReason } : {}),
    };
  }
}

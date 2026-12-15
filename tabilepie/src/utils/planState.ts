import type { Plan, PlanStep } from "../protocol";

export function isFinishedStep(status: string) {
  return ["done", "skipped", "completed", "succeeded"].includes(status);
}

export function canExecutePlan(plan?: Plan) {
  if (!plan?.steps?.length || !["draft", "approved", "failed", "canceled"].includes(plan.status)) return false;
  return !plan.steps.some(step => step.status === "running") && plan.steps.some(step => !isFinishedStep(step.status));
}

export function planProgress(plan?: Plan) {
  const steps = plan?.steps || [];
  const total = steps.length;
  const done = steps.filter((step) => isFinishedStep(step.status)).length;
  const failed = steps.some((step) => step.status === "failed");
  const running = steps.some((step) => step.status === "running");
  const waiting = steps.some((step) => step.status === "pending" && hasUnfinishedDependency(plan, step));
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return { done, failed, percent, running, total, waiting };
}

export function planStatusLabel(status?: string) {
  switch (status) {
    case "draft": return "草稿";
    case "approved": return "已确认";
    case "running": return "执行中";
    case "completed":
    case "succeeded":
    case "done": return "已完成";
    case "failed": return "失败";
    case "canceled": return "已取消";
    default: return status || "暂无";
  }
}

export function hasUnfinishedDependency(plan: Plan | undefined, step: PlanStep) {
  if (!plan || !step.dependencies?.length) {
    return false;
  }
  return step.dependencies.some((dependency) => {
    const candidate = plan.steps?.find((item) => item.id === dependency || String(item.order) === dependency);
    return Boolean(candidate && !isFinishedStep(candidate.status));
  });
}

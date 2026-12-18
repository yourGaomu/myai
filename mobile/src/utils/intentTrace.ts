export type JevRequestSummary = {
  input: string;
  recentMessages: string[];
  model: string;
  currentPlan?: {
    exists: boolean;
    goal: string;
    status: string;
    remainingSteps?: number;
  };
};

export type JevResponseSummary = {
  choice?: string;
  confidence?: number;
  message?: string;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function summarizeJevRequest(body?: string): JevRequestSummary {
  if (!body) return { input: "", recentMessages: [], model: "" };
  try {
    const root = asRecord(JSON.parse(body));
    const state = asRecord(root?.state);
    const rawHistory = state?.recent_user_messages;
    const plan = asRecord(state?.current_plan);
    const recentMessages = Array.isArray(rawHistory)
      ? rawHistory.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 4)
      : [];
    return {
      input: asText(state?.latest_request),
      recentMessages,
      model: asText(root?.model),
      currentPlan: plan ? {
        exists: plan.exists === true,
        goal: asText(plan.goal),
        status: asText(plan.status),
        remainingSteps: typeof plan.remaining_steps === "number" ? plan.remaining_steps : undefined,
      } : undefined,
    };
  } catch {
    return { input: "", recentMessages: [], model: "" };
  }
}

export function summarizeJevResponse(body?: string): JevResponseSummary {
  if (!body) return {};
  try {
    const root = asRecord(JSON.parse(body));
    const answers = asRecord(root?.answers);
    const intent = asRecord(answers?.intent);
    const error = asRecord(root?.error);
    const message = asText(error?.message) || asText(root?.message) || asText(root?.detail);
    return {
      choice: asText(intent?.choice),
      confidence: typeof intent?.confidence === "number" ? intent.confidence : undefined,
      message: message ? message.slice(0, 500) : undefined,
    };
  } catch {
    return {};
  }
}

const choiceLabels: Record<string, string> = {
  conversation: "普通对话",
  explanation: "解释说明",
  implementation: "项目实现",
  resume_plan: "继续现有计划",
};

const actionLabels: Record<string, string> = {
  chat: "交由普通聊天回复",
  direct: "直接回复",
  plan_only: "生成计划，等待确认",
  plan_execute: "生成计划并执行",
  plan_resume: "恢复并继续计划",
  fallback: "按系统规则处理",
  test: "连接测试",
};

const planStatusLabels: Record<string, string> = {
  draft: "待确认",
  approved: "已确认",
  running: "执行中",
  done: "已完成",
  failed: "执行失败",
  canceled: "已取消",
  paused: "已暂停",
};

const statusLabels: Record<string, string> = {
  started: "正在判断",
  succeeded: "判断完成",
  http_error: "Jev 服务请求失败",
  timeout: "请求超时",
  invalid_response: "Jev 返回内容无法识别",
  cancelled: "请求已取消",
  record_error: "判断完成，但记录保存失败",
};

const errorLabels: Record<string, string> = {
  request_failed: "Jev 服务请求失败，请检查服务地址和网络。",
  timeout: "Jev 服务响应超时，请稍后重试。",
  invalid_json: "Jev 返回的内容不是有效的判断结果。",
  invalid_choice: "Jev 返回的判断选项无法识别。",
  cancelled: "这次判断已取消。",
  trace_save_failed: "判断结果已产生，但保存记录失败。",
};

export function intentChoiceLabel(value?: string): string {
  return value ? choiceLabels[value] || "其他判断结果" : "尚无判断结果";
}

export function intentActionLabel(value?: string): string {
  return value ? actionLabels[value] || "按判断结果处理" : "等待处理方式";
}

export function intentTraceStatusLabel(status?: string): string {
  return status ? statusLabels[status] || "判断未完成" : "状态未知";
}

export function intentPlanStatusLabel(status?: string): string {
  return status ? planStatusLabels[status] || "状态未知" : "状态未知";
}

export function intentTraceErrorLabel(status?: string, errorCode?: string, responseBody?: string): string {
  const known = errorCode ? errorLabels[errorCode] : undefined;
  if (known) return known;
  const responseMessage = summarizeJevResponse(responseBody).message;
  if (responseMessage) return responseMessage;
  if (status === "timeout") return errorLabels.timeout;
  if (status === "invalid_response") return "Jev 返回内容无法识别，请检查服务的响应格式。";
  if (status === "record_error") return errorLabels.trace_save_failed;
  if (status === "http_error") return errorLabels.request_failed;
  return "这次判断没有完成，请检查 Jev 服务配置后重试。";
}

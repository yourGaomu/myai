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

export type AutoPlanOverviewItem = {
  label: string;
  value: string;
};

export function shortIntentStrategyLabel(strategy?: string): string {
  switch (strategy) {
    case "jev":
      return "Jev";
    case "off":
      return "关闭";
    default:
      return "系统内置";
  }
}

export function buildAutoPlanOverviewItems(
  config: {
    strategy?: string;
    model?: string;
    has_api_key?: boolean;
    plan_confidence?: number;
    execute_confidence?: number;
  },
  selectedStrategy?: string,
): AutoPlanOverviewItem[] {
  const items: AutoPlanOverviewItem[] = [
    { label: "策略", value: shortIntentStrategyLabel(config.strategy) },
  ];
  if (selectedStrategy === "jev" || config.strategy === "jev") {
    items.push(
      { label: "模型", value: config.model?.trim() || "jev-latest" },
      { label: "密钥", value: config.has_api_key ? "已配置" : "未配置" },
      {
        label: "阈值",
        value: `${config.plan_confidence ?? 0.55} / ${config.execute_confidence ?? 0.85}`,
      },
    );
  }
  return items;
}

export function formatReadableBaseURL(value?: string): string {
  const raw = (value || "").trim();
  if (!raw) {
    return "-";
  }
  try {
    const parsed = new URL(raw);
    const origin = `${parsed.protocol}//${parsed.host}`;
    const pathname = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
    if (!pathname) {
      return origin;
    }
    const combined = `${origin}${pathname}`;
    if (combined.length <= 44) {
      return combined;
    }
    const segments = pathname.split("/").filter(Boolean);
    const lastSegment = segments[segments.length - 1] || "";
    return lastSegment ? `${origin}/…/${lastSegment}` : origin;
  } catch {
    return raw.length <= 40 ? raw : `${raw.slice(0, 24)}…${raw.slice(-12)}`;
  }
}

export function formatReadableID(value?: string): string {
  const raw = (value || "").trim();
  if (!raw) {
    return "-";
  }
  if (raw === "无" || raw === "-") {
    return raw;
  }
  return raw.length <= 18 ? raw : `${raw.slice(0, 8)}…${raw.slice(-6)}`;
}

export function formatRawJsonPayload(raw?: string): string {
  const text = (raw || "").trim();
  if (!text) {
    return "";
  }
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

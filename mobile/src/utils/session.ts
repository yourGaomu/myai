import type { ModelSummary, SessionRenameResultPayload, SessionSummary } from "../protocol";

export function upsertSession(current: SessionSummary[], next: SessionSummary) {
  const existingIndex = current.findIndex((item) => item.id === next.id);
  if (existingIndex === -1) {
    return [...current, next];
  }

  const copy = current.slice();
  copy[existingIndex] = preferNewerSession(copy[existingIndex], next);
  return copy;
}

// 设置响应和旧的 session_list_result 可能交错到达。只在有明确时间且 incoming 更新时覆盖。
export function mergeSessionList(current: SessionSummary[], next: SessionSummary[]) {
  const currentByID = new Map(current.map((session) => [session.id, session]));
  return next.map((session) => preferNewerSession(currentByID.get(session.id), session));
}

function preferNewerSession(current: SessionSummary | undefined, next: SessionSummary) {
  if (!current) {
    return next;
  }

  const currentTime = sessionTime(current);
  const nextTime = sessionTime(next);
  const latest = currentTime !== null && (nextTime === null || currentTime > nextTime) ? current : next;
  const currentRevision = sessionTitleRevision(current.title_revision);
  const nextRevision = sessionTitleRevision(next.title_revision);
  if (currentRevision === 0 && nextRevision === 0) return latest;

  // Title changes have their own clock. A later snapshot can carry newer usage or settings and an older title.
  const titleSource = nextRevision > currentRevision ? next : current;
  return latest === titleSource ? latest : { ...latest, title: titleSource.title, title_revision: titleSource.title_revision };
}

export function sessionTitleRevision(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function applySessionRename(current: SessionSummary[], result: SessionRenameResultPayload) {
  const index = current.findIndex((session) => session.id === result.session_id);
  const session = current[index];
  if (!session || session.deleted || sessionTitleRevision(result.title_revision) <= sessionTitleRevision(session.title_revision)) {
    return current;
  }
  const next = current.slice();
  next[index] = { ...session, title: result.title, title_revision: result.title_revision };
  return next;
}

function sessionTime(session: SessionSummary) {
  if (!session.updated_at) {
    return null;
  }
  const time = Date.parse(session.updated_at);
  return Number.isFinite(time) ? time : null;
}

export function findSessionUsage(sessions: SessionSummary[], sessionID: string) {
  return sessions.find((session) => session.id === sessionID)?.last_usage || null;
}

export function modelDisplayName(model: ModelSummary) {
  return model.name || model.model_name || model.id;
}

export function modelHostLabel(baseURL?: string) {
  const raw = baseURL?.trim();
  if (!raw) return "";
  try {
    return new URL(raw).host || "";
  } catch {
    return raw.replace(/^[a-z]+:\/\//i, "").split("/")[0] || "";
  }
}

export function duplicateModelDisplayNames(models: readonly ModelSummary[]): Set<string> {
  const counts = new Map<string, number>();
  for (const model of models) {
    const label = modelDisplayName(model);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [label, count] of counts) {
    if (count > 1) duplicates.add(label);
  }
  return duplicates;
}

export function modelDisambiguator(model: ModelSummary, duplicated: boolean) {
  const host = modelHostLabel(model.base_url);
  if (duplicated) {
    const extra = host || (model.provider && model.provider !== "custom" ? model.provider : "");
    return [`配置 ID: ${model.id}`, extra].filter(Boolean).join(" · ");
  }
  if (host) return host;
  if (model.id !== modelDisplayName(model)) return `配置 ID: ${model.id}`;
  return "";
}

export function modelCompactUniqueLabel(model: ModelSummary, duplicatedNames: ReadonlySet<string>) {
  const label = modelDisplayName(model);
  return duplicatedNames.has(label) ? `${label} (ID: ${model.id})` : label;
}

export function normalizePermission(mode?: string): "readonly" | "ask" | "read_write" | "execute" | "full" {
  if (mode === "readonly" || mode === "read_write" || mode === "execute" || mode === "full") {
    return mode;
  }
  return "ask";
}

export function permissionLabel(mode?: string) {
  switch (normalizePermission(mode)) {
    case "readonly":
      return "只读";
    case "read_write":
      return "仅读写";
    case "execute":
      return "允许执行";
    case "full":
      return "完全开放";
    case "ask":
    default:
      return "谨慎询问";
  }
}

const protocolLabels: Record<string, string> = {
  "openai-chat-completions": "OpenAI 兼容",
  "anthropic-messages": "Anthropic",
  "google-generative-ai": "Google Gemini",
  "mistral-chat": "Mistral",
  "ollama-chat": "Ollama · 本地",
};

export function modelProviderLabel(model: ModelSummary) {
  return protocolLabels[model.protocol || ""] || model.provider || model.protocol || "";
}

// 侧栏按「今天 / 昨天 / 7 天内 / 更早」分组，组内按更新时间倒序。
export function groupSessionsByDate(sessions: SessionSummary[], now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 24 * 60 * 60 * 1000;
  const labels = ["今天", "昨天", "7 天内", "更早"];
  const groups = labels.map((label) => ({ label, sessions: [] as SessionSummary[] }));
  const stamp = (s: SessionSummary) => Date.parse(s.updated_at || s.created_at || "") || 0;
  [...sessions]
    .sort((a, b) => stamp(b) - stamp(a))
    .forEach((session) => {
      const t = stamp(session);
      const index = !t ? 3 : t >= startOfToday ? 0 : t >= startOfToday - day ? 1 : t >= startOfToday - 6 * day ? 2 : 3;
      groups[index].sessions.push(session);
    });
  return groups.filter((group) => group.sessions.length > 0);
}

export function imageModelSummaryValue({
  connected,
  count,
  loaded,
  loading,
}: {
  connected: boolean;
  count: number;
  loaded: boolean;
  loading: boolean;
}): string {
  if (count > 0) {
    return `${count} 个`;
  }
  if (loading || (connected && !loaded)) {
    return "读取中…";
  }
  return "未配置";
}

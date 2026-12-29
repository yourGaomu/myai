import type { ChangeEntry } from "../protocol";

export function changeLabel(entry: ChangeEntry) {
  if (entry.untracked) {
    return "?";
  }
  if (entry.deleted) {
    return "D";
  }
  if (entry.renamed) {
    return "R";
  }
  if (entry.status === "added") {
    return "A";
  }
  if (entry.status === "modified") {
    return "M";
  }
  return "C";
}

export function changeMeta(entry: ChangeEntry) {
  const parts = [entry.status || "changed"];
  if (entry.staged) {
    parts.push("staged");
  }
  if (entry.unstaged) {
    parts.push("unstaged");
  }
  if (entry.old_path) {
    parts.push(`from ${entry.old_path}`);
  }
  return parts.join(" / ");
}

const knownChangesMessages: Record<string, string> = {
  "Changes are compared with the SQLite workspace history baseline.": "变更会与 SQLite 工作区历史基线进行对比",
  "No diff is available for this path.": "该路径暂无可显示的差异",
  "File restored to the SQLite workspace history baseline.": "文件已恢复至 SQLite 工作区历史基线",
};

export function localizeChangesMessage(message?: string): string {
  const trimmed = (message || "").trim();
  if (!trimmed) {
    return "";
  }
  if (knownChangesMessages[trimmed]) {
    return knownChangesMessages[trimmed];
  }
  const revertedMatch = /^Reverted checkpoint (.+)\.$/.exec(trimmed);
  if (revertedMatch) {
    return `已回滚至快照 ${revertedMatch[1]}`;
  }
  return trimmed;
}

export function formatChangesHint({
  changesClean,
  changesCount,
  changesMessage,
  clientToken,
  pendingChanges,
}: {
  changesClean: boolean;
  changesCount: number;
  changesMessage?: string;
  clientToken: string;
  pendingChanges: boolean;
}): string {
  if (pendingChanges && changesCount === 0) {
    return "正在读取未提交变更…";
  }
  const localized = localizeChangesMessage(changesMessage);
  if (localized) {
    return localized;
  }
  if (!clientToken) {
    return "连接并配对后查看工作区未提交变更";
  }
  if (changesClean || changesCount === 0) {
    return "工作区没有未提交的改动";
  }
  return `${changesCount} 个文件 · 对比工作区基线`;
}

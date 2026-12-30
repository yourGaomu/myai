import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import type { SubagentTask, SubagentTaskEvent } from "../../protocol";
import { radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { BottomSheet } from "../common/BottomSheet";
import { PulseDot } from "../common/MotionEffects";
import { Spinner } from "../common/Spinner";
import { subagentStatusLabel } from "../chat/turn/SubagentSummary";

type Props = {
  sessionID: string;
  tasks: SubagentTask[];
  events: Record<string, SubagentTaskEvent[]>;
  visible: boolean;
  refreshing?: boolean;
  onDismiss: () => void;
  onInspect: (taskID: string) => void;
  onRefresh: () => void;
};

type TaskRow = { task: SubagentTask; depth: number };

const activeStatuses = new Set<SubagentTask["status"]>(["queued", "running", "waiting_subagents", "waiting_permission"]);

export function SubagentExecutionSheet({ sessionID, tasks, events, visible, refreshing = false, onDismiss, onInspect, onRefresh }: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const [now, setNow] = useState(() => Date.now());
  const rows = useMemo(() => flattenTasks(tasks, sessionID), [sessionID, tasks]);
  const activeCount = tasks.filter((task) => activeStatuses.has(task.status)).length;

  useEffect(() => {
    if (!visible || activeCount === 0) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeCount, visible]);

  return (
    <BottomSheet accessibilityLabel="当前会话子智能体执行" onDismiss={onDismiss} visible={visible}>
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Feather color={palette.info} name="users" size={18} />
            <Text style={styles.title}>子智能体执行</Text>
            {activeCount > 0 ? <View style={styles.activeBadge}><PulseDot color={palette.brandLight} pulse size={6} /><Text style={styles.activeBadgeText}>{activeCount} 个执行中</Text></View> : null}
          </View>
          <Text style={styles.subtitle}>{tasks.length ? `当前会话 · ${tasks.length} 个任务` : "当前会话还没有子智能体任务"}</Text>
        </View>
        <View style={styles.actions}>
          <Pressable accessibilityLabel="刷新子智能体任务" accessibilityRole="button" disabled={refreshing} onPress={onRefresh} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, refreshing && styles.disabled]}>
            {refreshing ? <Spinner color={palette.ink2} size={16} /> : <Feather color={palette.ink2} name="refresh-cw" size={17} />}
          </Pressable>
          <Pressable accessibilityLabel="关闭子智能体执行" accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <Feather color={palette.ink2} name="x" size={19} />
          </Pressable>
        </View>
      </View>

      {rows.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}><Feather color={palette.ink3} name="cpu" size={22} /></View>
          <Text style={styles.emptyTitle}>还没有可展示的执行记录</Text>
          <Text style={styles.emptyText}>当主智能体调用子智能体后，任务会出现在这里，并可打开实时过程。</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {rows.map(({ task, depth }) => {
            const running = activeStatuses.has(task.status);
            const statusColor = task.status === "succeeded" ? palette.ok
              : task.status === "failed" || task.status === "canceled" ? palette.err
              : task.status === "waiting_permission" ? palette.warn
              : running ? palette.brandLight : palette.ink4;
            const recent = recentActivity(events[task.id] || []);
            const snippet = recent || task.result || task.reasoning || task.instruction || "等待任务开始…";
            return (
              <Pressable
                accessibilityLabel={`${task.title || task.agent_nickname || "子代理"}，${subagentStatusLabel(task.status)}`}
                accessibilityRole="button"
                key={task.id}
                onPress={() => onInspect(task.id)}
                style={({ pressed }) => [styles.taskRow, { marginLeft: Math.min(depth, 4) * 16 }, pressed && styles.pressed]}
              >
                <View style={styles.statusColumn}><View style={[styles.statusDot, { backgroundColor: statusColor }]} />{running ? <View style={styles.statusRail} /> : null}</View>
                <View style={styles.taskBody}>
                  <View style={styles.taskHeading}>
                    <Text numberOfLines={1} style={styles.taskTitle}>{task.agent_nickname || task.title || "子代理任务"}</Text>
                    <Text style={[styles.statusText, { color: statusColor }]}>{subagentStatusLabel(task.status)}</Text>
                  </View>
                  <Text numberOfLines={2} style={styles.snippet}>{snippet}</Text>
                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>{durationLabel(task, now)}</Text>
                    {task.definition_id ? <Text numberOfLines={1} style={styles.meta}>{task.definition_id}</Text> : null}
                    {task.change_set?.status === "pending" ? <Text style={styles.pending}>待审阅变更</Text> : null}
                  </View>
                </View>
                <Feather color={palette.ink4} name="chevron-right" size={15} />
              </Pressable>
            );
          })}
        </View>
      )}
    </BottomSheet>
  );
}

function flattenTasks(tasks: SubagentTask[], sessionID: string): TaskRow[] {
  if (!tasks.length) return [];
  const byID = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map<string, SubagentTask[]>();
  for (const task of tasks) {
    if (!task.parent_task_id || !byID.has(task.parent_task_id)) continue;
    const list = children.get(task.parent_task_id) || [];
    list.push(task);
    children.set(task.parent_task_id, list);
  }
  const roots = tasks.filter((task) => task.parent_session_id === sessionID && (!task.parent_task_id || !byID.has(task.parent_task_id)));
  const rows: TaskRow[] = [];
  const visited = new Set<string>();
  const visit = (task: SubagentTask, depth: number) => {
    if (visited.has(task.id)) return;
    visited.add(task.id);
    rows.push({ task, depth });
    for (const child of children.get(task.id) || []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  for (const task of tasks) visit(task, 0);
  return rows;
}

function recentActivity(events: SubagentTaskEvent[]) {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.kind === "task.tool_call") return `正在调用 ${event.tool_name || "工具"}`;
    if (event.kind === "task.tool_result") {
      return event.error_message ? `${event.tool_name || "工具"}失败：${event.error_message}` : `已完成 ${event.tool_name || "工具"}`;
    }
    if (event.kind === "task.waiting") return event.status || "等待子任务";
    if (event.kind === "task.reasoning" && event.content) return `思考 · ${event.content}`;
    if (event.kind === "task.answer" && event.content) return event.content;
    if (event.kind === "task.completed") return "任务已结束";
  }
  return "";
}

function durationLabel(task: SubagentTask, now: number) {
  const start = Date.parse(task.started_at || task.created_at);
  if (!Number.isFinite(start)) return "";
  const end = task.completed_at ? Date.parse(task.completed_at) : activeStatuses.has(task.status) ? now : Date.parse(task.updated_at);
  if (!Number.isFinite(end)) return "";
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}分${seconds % 60 ? `${seconds % 60}秒` : ""}`;
  return `${Math.floor(minutes / 60)}小时${minutes % 60 ? `${minutes % 60}分` : ""}`;
}

const makeStyles = ({ palette, shadow }: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  header: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 14, minHeight: 48 },
  titleBlock: { flex: 1, gap: 4, minWidth: 0 },
  titleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  title: { color: palette.ink1, fontSize: 18, fontWeight: weight.semibold },
  subtitle: { color: palette.ink3, fontSize: 12 },
  activeBadge: { alignItems: "center", backgroundColor: palette.brandWash, borderRadius: 10, flexDirection: "row", gap: 4, marginLeft: 2, paddingHorizontal: 7, paddingVertical: 3 },
  activeBadgeText: { color: palette.brandLight, fontSize: 11, fontWeight: weight.medium },
  actions: { alignItems: "center", flexDirection: "row", gap: 2 },
  iconButton: { alignItems: "center", borderRadius: radius.pill, height: 38, justifyContent: "center", width: 38 },
  list: { paddingTop: 2 },
  taskRow: { alignItems: "center", borderBottomColor: palette.hairlineSoft, borderBottomWidth: 1, flexDirection: "row", gap: 10, minHeight: 76, paddingHorizontal: 3, paddingVertical: 10 },
  statusColumn: { alignItems: "center", alignSelf: "stretch", justifyContent: "flex-start", paddingTop: 5, width: 10 },
  statusDot: { borderRadius: radius.pill, height: 9, width: 9 },
  statusRail: { backgroundColor: palette.brandWash, flex: 1, marginTop: 4, width: 2 },
  taskBody: { flex: 1, gap: 4, minWidth: 0 },
  taskHeading: { alignItems: "center", flexDirection: "row", gap: 8 },
  taskTitle: { color: palette.ink1, flex: 1, fontSize: 14, fontWeight: weight.medium },
  statusText: { fontSize: 12, fontWeight: weight.medium },
  snippet: { color: palette.ink2, fontSize: 12, lineHeight: 18 },
  metaRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  meta: { color: palette.ink4, flexShrink: 1, fontSize: 11 },
  pending: { color: palette.warn, fontSize: 11 },
  empty: { alignItems: "center", gap: 8, paddingHorizontal: 20, paddingVertical: 40 },
  emptyIcon: { alignItems: "center", backgroundColor: palette.well, borderRadius: 18, height: 48, justifyContent: "center", width: 48 },
  emptyTitle: { color: palette.ink1, fontSize: 15, fontWeight: weight.medium },
  emptyText: { color: palette.ink3, fontSize: 12, lineHeight: 19, textAlign: "center" },
  pressed: { backgroundColor: palette.pressed },
  disabled: { opacity: 0.5 },
});

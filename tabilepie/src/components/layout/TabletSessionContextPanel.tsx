import type { ComponentProps, ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { radius, weight } from "../../constants/theme";
import type { ChangeEntry, ContextInfo, KnowledgeBase, SessionSummary, SubagentTask, TokenUsage } from "../../protocol";
import type { ChatItem } from "../../types/chat";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { describeSessionContext, formatContextUsage } from "../../utils/sessionContext";
import { permissionLabel } from "../../utils/session";
import { baseName } from "../../utils/toolDisplay";
import { CacheUsageMeter } from "../chat/TurnTokenUsage";
import { subagentStatusLabel } from "../chat/turn/SubagentSummary";
import { KnowledgeToolCitations } from "../knowledge/KnowledgeCitation";
import { planProgress, planStatusLabel } from "../../utils/planState";

type Props = {
  session?: SessionSummary;
  model: string;
  context?: ContextInfo;
  usage?: TokenUsage;
  changes: ChangeEntry[];
  changesStatus: string;
  tasks: SubagentTask[];
  knowledgeBases: KnowledgeBase[];
  messages: ChatItem[];
  onContext: () => void;
  onSession: () => void;
  onPlan: () => void;
  onKnowledge: () => void;
  onChanges: () => void;
  onDiff: (path: string) => void;
  onTasks: () => void;
  onInspect: (id: string) => void;
  onClose: () => void;
};

type Icon = ComponentProps<typeof Feather>["name"];
function Section({ title, icon, summary, onOpen, children }: {
  title: string; icon: Icon; summary?: string; onOpen: () => void; children?: ReactNode;
}) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.section}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} style={({pressed}) => [styles.heading, pressed && styles.pressed]} onPress={onOpen}>
        <Feather size={16} color={palette.brand} name={icon} />
        <Text style={styles.label}>{title}</Text>
        {summary && <Text style={styles.small}>{summary}</Text>}
        <Feather name="chevron-right" size={15} color={palette.ink3} />
      </Pressable>
      {children}
    </View>
  );
}

export function TabletSessionContextPanel(props: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const { session, tasks, changes, messages } = props;
  const plan = session?.current_plan;
  const { done, total, percent } = planProgress(plan);
  const { used, window, sample } = describeSessionContext(props.context, session?.context_window_k);
  const selected = props.knowledgeBases.filter(k => !k.deleted && session?.rag?.knowledge_base_ids?.includes(k.id));
  const citations: ChatItem[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "user") break;
    if (message.role === "tool" && message.toolName === "knowledge_search" && !message.toolError) citations.push(message);
  }
  const value = (label: string, text: string) => (
    <View style={styles.valueRow}>
      <Text style={styles.small}>{label}</Text>
      <Text style={styles.value} numberOfLines={2}>{text}</Text>
    </View>
  );
  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>会话详情</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭详情" style={styles.close} onPress={props.onClose}>
          <Feather name="x" size={19} color={palette.ink2}/>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Section title="执行计划" icon="check-square" onOpen={props.onPlan} summary={plan ? planStatusLabel(plan.status) : "暂无"}>
          {plan && <>
            <Text numberOfLines={3} style={styles.bodyText}>{plan.goal || plan.steps?.[0]?.title || "未命名计划"}</Text>
            {total > 0 && <>
              <View style={styles.track}><View style={[styles.fill, {width: `${percent}%`}]} /></View>
              {value("步骤进度", `${done} / ${total}`)}
              {plan.steps?.map(step => {
                const icon = step.status === "done" ? "check-circle" : step.status === "failed" ? "x-circle" :
                  step.status === "running" ? "loader" : step.status === "skipped" ? "skip-forward" : "circle";
                return (
                  <View key={step.id || step.order} style={styles.step}>
                    <Feather name={icon} size={14} color={icon === "x-circle" ? palette.err : icon === "circle" ? palette.ink4 : palette.ok} />
                    <Text numberOfLines={2} style={styles.stepTitle}>{step.title}</Text>
                  </View>
                );
              })}
            </>}
          </>}
        </Section>
        <Section title="子代理任务" icon="users" summary={String(tasks.length)} onOpen={props.onTasks}>
          {tasks.slice(0, 4).map(task => (
            <Pressable key={task.id} accessibilityRole="button" onPress={() => props.onInspect(task.id)} style={({pressed}) => [styles.listItem, pressed && styles.pressed]}>
              <View style={styles.agent}><Feather name="cpu" size={15} color={palette.info} /></View>
              <View style={styles.task}>
                <Text numberOfLines={1} style={styles.bodyText}>{task.title || task.agent_nickname || "子代理"}</Text>
                <Text numberOfLines={1} style={styles.small}>{subagentStatusLabel(task.status)}{task.change_set?.status === "pending" ? " · 变更待审阅" : ""}</Text>
              </View>
              <Feather name="arrow-up-right" size={14} color={palette.ink3} />
            </Pressable>
          ))}
        </Section>
        <Section title="工作区变更" icon="git-pull-request" summary={changes.length ? String(changes.length) : undefined} onOpen={props.onChanges}>
          {changes.length === 0 && <Text style={styles.small}>{props.changesStatus}</Text>}
          {changes.slice(0, 5).map(entry => (
            <Pressable key={entry.path} accessibilityRole="button" accessibilityLabel={`查看差异 ${entry.path}`}
              onPress={() => props.onDiff(entry.path)} style={({pressed}) => [styles.listItem, pressed && styles.pressed]}>
              <Feather name="file-text" size={15} color={palette.ink3} />
              <Text style={styles.stepTitle} numberOfLines={1}>{baseName(entry.path)}</Text>
              {!!entry.added_lines && <Text style={[styles.small, {color: palette.ok}]}>+{entry.added_lines}</Text>}
              {!!entry.removed_lines && <Text style={[styles.small, {color: palette.err}]}>−{entry.removed_lines}</Text>}
            </Pressable>
          ))}
        </Section>
        <Section title="会话知识库" icon="book-open" summary={String(selected.length)} onOpen={props.onKnowledge}>
          {selected.map(base => <Text key={base.id} numberOfLines={1} style={styles.bodyText}>{base.name}</Text>)}
          {!!session && citations.map(item => <KnowledgeToolCitations key={item.id} result={item.text} sessionID={session.id} />)}
        </Section>
        <Section title="模型与权限" icon="sliders" onOpen={props.onSession}>
          {value("会话选择", props.model)}
          {sample?.model && value("最近调用", sample.model)}
          {value("工具权限", permissionLabel(session?.permission_mode))}
        </Section>
        <Section title="上下文" icon="pie-chart" onOpen={props.onContext}>
          {value("已用 / 窗口", formatContextUsage(used, window))}
          {props.usage && <View style={styles.meter}><CacheUsageMeter usage={props.usage} /></View>}
        </Section>
      </ScrollView>
    </View>
  );
}

const makeStyles = ({ palette, font }: AppTheme) => StyleSheet.create({
  panel: { flex: 1, backgroundColor: palette.surface2 },
  header: { minHeight: 68, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 20, paddingRight: 8 },
  title: { color: palette.ink1, fontSize: font.title, fontWeight: weight.semibold },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  body: { paddingHorizontal: 13, paddingBottom: 20, gap: 12 },
  section: { borderWidth: 1, borderColor: palette.hairline, borderRadius: radius.lg, backgroundColor: palette.surface1, paddingHorizontal: 14, paddingTop: 2, paddingBottom: 12 },
  heading: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  label: { flex: 1, color: palette.ink1, fontWeight: weight.semibold, fontSize: font.label + 1 },
  small: { color: palette.ink3, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] },
  bodyText: { color: palette.ink2, fontSize: font.label, lineHeight: 20 },
  step: { flexDirection: "row", gap: 9, alignItems: "center", marginTop: 10 },
  stepTitle: { color: palette.ink2, flex: 1, fontSize: font.caption, lineHeight: 18 },
  listItem: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 42, borderTopWidth: 1, borderTopColor: palette.hairlineSoft },
  task: { flex: 1, gap: 2, paddingVertical: 6 },
  agent: { width: 30, height: 30, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: palette.infoWash },
  valueRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4, gap: 12 },
  value: { color: palette.ink1, flexShrink: 1, fontWeight: weight.medium, fontSize: font.caption, textAlign: "right" },
  track: { marginTop: 11, height: 5, borderRadius: 3, backgroundColor: palette.well, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: palette.ok },
  meter: { marginTop: 10 },
  pressed: { opacity: 0.64 },
});

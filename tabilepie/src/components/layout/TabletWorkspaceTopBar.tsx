import { Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import type { AgentActivity } from "../../utils/agentActivity";
import { activityStatusLabel, activityToMotionSlot } from "../../utils/motionRegistry";
import { CharacterAvatar } from "../common/CharacterAvatar";
import { PulseDot } from "../common/MotionEffects";
import { HeaderIconButton } from "./ScreenHeader";

type Props = {
  title: string;
  activity: AgentActivity;
  permission: string;
  planMode: boolean;
  connected: boolean;
  connectionLabel: string;
  sessionsOpen: boolean;
  inspectorOpen: boolean;
  compact: boolean;
  onSession: () => void;
  onToggleSessions: () => void;
  onToggleInspector: () => void;
  onNew: () => void;
  onOpenSubagents?: () => void;
  subagentCount?: number;
  activeAgents?: number;
};

export function TabletWorkspaceTopBar(props: Props) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useAppTheme();
  const state = props.connected ? activityStatusLabel(props.activity) : props.connectionLabel;
  const statusColor = !props.connected ? palette.err : props.activity === "permission" ? palette.warn : palette.ok;
  return (
    <View style={styles.bar}>
      <HeaderIconButton accessibilityLabel={props.sessionsOpen ? "收起会话栏" : "展开会话栏"}
        icon={props.sessionsOpen ? "sidebar" : "menu"} onPress={props.onToggleSessions} />
      <Pressable accessibilityRole="button" accessibilityLabel={`管理会话，${props.title}`} onPress={props.onSession}
        style={({pressed}) => [styles.heading, pressed && styles.pressed]}>
        {!props.compact && <CharacterAvatar slot={activityToMotionSlot(props.activity)} size={36} circular variant="avatar" />}
        <View style={styles.copy}>
          <View style={styles.line}>
            <Text style={styles.title} numberOfLines={1}>{props.title}</Text>
            <Feather name="chevron-down" size={15} color={palette.ink3} />
          </View>
          <View style={styles.line}>
            <View style={[styles.dot, { backgroundColor: statusColor }]} />
            <Text numberOfLines={1} style={styles.meta}>{state} · {props.planMode ? "规划" : "对话"} · {props.permission}</Text>
          </View>
        </View>
      </Pressable>
      {!props.sessionsOpen && <HeaderIconButton accessibilityLabel="新对话" icon="edit" disabled={!props.connected} onPress={props.onNew} />}
      {props.subagentCount && props.subagentCount > 0 && props.onOpenSubagents ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`子智能体任务 ${props.subagentCount} 个${props.activeAgents ? `，${props.activeAgents} 个执行中` : ""}`}
          onPress={props.onOpenSubagents}
          style={({ pressed }) => [styles.agentButton, props.activeAgents ? styles.agentButtonActive : null, pressed && styles.pressed]}
        >
          {props.activeAgents ? <PulseDot color={palette.brand} pulse size={6} /> : null}
          <Feather name="users" color={props.activeAgents ? palette.brand : palette.ink2} size={17} />
          <Text style={styles.agentCount}>{props.subagentCount}</Text>
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={props.inspectorOpen ? "收起会话详情" : "展开会话详情"}
        onPress={props.onToggleInspector} style={({ pressed }) => [styles.control, props.inspectorOpen && styles.active, pressed && styles.pressed]}>
        <Feather name="columns" color={props.inspectorOpen ? palette.brand : palette.ink2} size={19}/>
      </Pressable>
    </View>
  );
}

const makeStyles = ({ palette, font }: AppTheme) => StyleSheet.create({
  bar: { minHeight: 68, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 5, backgroundColor: palette.canvas, borderBottomColor: palette.hairline, borderBottomWidth: 1 },
  heading: { minHeight: 56, flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  copy: { flex: 1, gap: 4, minWidth: 0 },
  line: { flexDirection: "row", gap: 6, alignItems: "center" },
  title: { color: palette.ink1, fontSize: font.title, fontWeight: weight.semibold, flexShrink: 1 },
  meta: { color: palette.ink3, fontSize: 12, flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  control: { width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  agentButton: { minWidth: 42, height: 42, borderRadius: 13, paddingHorizontal: 8, flexDirection: "row", gap: 4, alignItems: "center", justifyContent: "center" },
  agentButtonActive: { backgroundColor: palette.brandWash },
  agentCount: { color: palette.ink2, fontSize: 12, fontWeight: weight.semibold },
  active: { backgroundColor: palette.brandWash },
  pressed: { opacity: 0.68 },
});

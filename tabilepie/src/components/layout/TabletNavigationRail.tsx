import { useMemo, useState, type ComponentProps } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { radius, weight } from "../../constants/theme";
import type { SessionSummary } from "../../protocol";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import type { ViewMode } from "../../types/app";
import { groupSessionsByDate } from "../../utils/session";
import { railWidth } from "../../utils/tabletLayout";

type Destination = Exclude<ViewMode, "changeDetail"> | "subagent";
type Link = { id: Destination; label: string; short?: string; icon: ComponentProps<typeof Feather>["name"] };
const work: Link[] = [
  { id: "chat", label: "对话", icon: "message-square" },
  { id: "files", label: "文件", icon: "folder" },
  { id: "changes", label: "变更", icon: "git-pull-request" },
  { id: "knowledge", label: "知识库与记忆", short: "知识", icon: "book-open" },
  { id: "plan", label: "当前计划", short: "计划", icon: "check-square" },
  { id: "subagent", label: "子代理", icon: "users" },
];
const management: Link[] = [
  { id: "sessions", label: "全部对话", short: "会话", icon: "layers" },
  { id: "trash", label: "回收站", icon: "trash-2" },
  { id: "settings", label: "设置", icon: "settings" },
];

type Props = {
  mode: ViewMode;
  subagentOpen: boolean;
  changesCount: number;
  activeAgents: number;
  onNavigate: (mode: ViewMode) => void;
  onSubagents: () => void;
};

export function TabletNavigationRail({ mode, subagentOpen, changesCount, activeAgents, onNavigate, onSubagents }: Props) {
  const styles = useThemedStyles(makeStyles);
  const { height } = useWindowDimensions();
  const shortScreen = height < 670;
  const current = subagentOpen ? "subagent" : mode === "changeDetail" ? "changes" : mode;
  const item = ({ id, icon, label, short }: Link) => {
    const active = current === id;
    const badge = id === "changes" ? changesCount : id === "subagent" ? activeAgents : 0;
    return (
      <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={label}
        key={id} onPress={id === "subagent" ? onSubagents : () => onNavigate(id)}
        style={({pressed}) => [styles.item, shortScreen && styles.shortItem, active && styles.selected, pressed && styles.pressed]}>
        <Feather color={active ? "#173A2C" : "#DAE8DF"} name={icon} size={19} />
        <Text style={[styles.itemTitle, active && styles.selectedTitle]}>{short || label}</Text>
        {badge > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{badge > 99 ? "99+" : badge}</Text></View>}
      </Pressable>
    );
  };
  return (
    <View style={styles.rail}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.navList}>
        <Image accessibilityLabel="MyAI Tablet" style={[styles.logo, shortScreen && styles.shortLogo]} source={require("../../../assets/tablet-icon.png")} />
        {work.map(item)}
        <View style={styles.spacer} />
        {management.map(item)}
      </ScrollView>
    </View>
  );
}

type SessionProps = {
  width: number;
  activeSessionID: string;
  connected: boolean;
  deviceID: string;
  status: string;
  sessions: SessionSummary[];
  unread: Record<string, boolean>;
  isBusy: (id: string) => boolean;
  onNew: () => void;
  onSelect: (sessionID: string) => void;
  onAll: () => void;
  onConnection: () => void;
};

export function TabletSessions(props: SessionProps) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useAppTheme();
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groupSessionsByDate(props.sessions.filter(s => !s.deleted && (s.title || "未命名对话").toLowerCase().includes(q)));
  }, [props.sessions, query]);
  return (
    <View style={[styles.sessions, { width: props.width }]}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>我的工作区</Text>
        <Pressable accessibilityLabel="管理全部对话" accessibilityRole="button" onPress={props.onAll} style={styles.icon}>
          <Feather name="more-horizontal" size={20} color={palette.ink2}/>
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" disabled={!props.connected} onPress={() => { setQuery(""); props.onNew(); }}
        style={({pressed}) => [styles.create, (pressed || !props.connected) && styles.pressed]}>
        <Feather name="plus" size={18} color={palette.inkInverse} /><Text style={styles.createText}>新对话</Text>
      </Pressable>
      <View style={styles.search}>
        <Feather name="search" size={16} color={palette.ink3} />
        <TextInput autoCorrect={false} accessibilityLabel="搜索对话" placeholder="搜索对话" placeholderTextColor={palette.ink3}
          onChangeText={setQuery} value={query} style={styles.input} />
        {!!query && <Pressable accessibilityLabel="清空搜索" onPress={() => setQuery("")} hitSlop={8}>
          <Feather name="x" size={17} color={palette.ink2} />
        </Pressable>}
      </View>
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {groups.map(group => (
          <View key={group.label}>
            <Text style={styles.group}>{group.label}</Text>
            {group.sessions.map(session => {
              const active = props.activeSessionID === session.id;
              const busy = props.isBusy(session.id);
              const title = session.title?.trim() || "未命名对话";
              return (
                <Pressable key={session.id} onPress={() => props.onSelect(session.id)} accessibilityRole="button"
                  accessibilityLabel={title + (busy ? "，运行中" : props.unread[session.id] ? "，未读" : "")}
                  accessibilityState={{selected: active}}
                  style={({pressed}) => [styles.conversation, active && styles.active, pressed && styles.pressed]}>
                  <Feather name={busy ? "loader" : "message-circle"} size={15} color={active || busy ? palette.brand : palette.ink3} />
                  <Text numberOfLines={1} style={[styles.name, active && styles.activeName]}>{title}</Text>
                  {!!props.unread[session.id] && !active && <View style={styles.dot} />}
                </Pressable>
              );
            })}
          </View>
        ))}
        {!groups.length && <Text style={styles.group}>{query ? "没有匹配的对话" : "暂无对话"}</Text>}
      </ScrollView>
      <Pressable accessibilityRole="button" accessibilityLabel="连接与配对" style={styles.connection} onPress={props.onConnection}>
        <Feather name="monitor" size={18} color={palette.ink2}/>
        <View style={styles.deviceText}>
          <Text numberOfLines={1} style={styles.device}>{props.deviceID || "电脑"}</Text>
          <Text numberOfLines={1} style={styles.state}>{props.connected ? "中继已连接" : props.status}</Text>
        </View>
        <View style={[styles.dot, {backgroundColor: props.connected ? palette.ok : palette.err}]} />
      </Pressable>
    </View>
  );
}

const makeStyles = ({ palette, font, isDark }: AppTheme) => StyleSheet.create({
  rail: { width: railWidth, backgroundColor: "#18392E" },
  navList: { flexGrow: 1, alignItems: "center", paddingVertical: 11, gap: 4 },
  logo: { width: 44, height: 44, marginBottom: 10 },
  item: { minHeight: 55, width: 54, borderRadius: 15, alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 6 },
  shortLogo: { width: 36, height: 36, marginBottom: 2 },
  shortItem: { minHeight: 49, paddingVertical: 4 },
  itemTitle: { color: "#C7D9CF", fontSize: 11, fontWeight: weight.medium },
  selected: { backgroundColor: "#D0F39C" },
  selectedTitle: { color: "#173A2C", fontWeight: weight.bold },
  badge: { position: "absolute", right: 1, top: 0, minWidth: 16, paddingHorizontal: 3, borderRadius: 10, backgroundColor: "#FFCFA6", alignItems: "center" },
  badgeText: { color: "#593B21", fontWeight: weight.bold, fontSize: 10, lineHeight: 16 },
  spacer: { flex: 1, minHeight: 12 },
  pressed: { opacity: 0.65 },
  sessions: { backgroundColor: palette.surface2, borderRightWidth: 1, borderColor: palette.hairline, paddingHorizontal: 14 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 68, paddingLeft: 4 },
  title: { color: palette.ink1, fontWeight: weight.bold, fontSize: 18, flexShrink: 1 },
  icon: { alignItems: "center", justifyContent: "center", width: 42, height: 44 },
  create: { backgroundColor: palette.brand, borderRadius: radius.md, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44 },
  createText: { color: palette.inkInverse, fontSize: font.body, fontWeight: weight.semibold },
  search: { backgroundColor: palette.surface1, marginTop: 12, paddingHorizontal: 12, minHeight: 42, alignItems: "center", flexDirection: "row", gap: 8, borderColor: palette.hairline, borderWidth: 1, borderRadius: radius.md },
  input: { flex: 1, minWidth: 0, color: palette.ink1, fontSize: font.label, padding: 0, height: 40 },
  list: { flex: 1, minHeight: 0, marginTop: 4 },
  group: { fontSize: font.caption, color: palette.ink3, marginTop: 18, marginBottom: 7, marginLeft: 9, fontWeight: weight.medium },
  conversation: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 10, minHeight: 44, marginBottom: 2, borderRadius: 11 },
  active: { backgroundColor: isDark ? palette.brandWash : palette.brandWashStrong },
  name: { color: palette.ink2, fontSize: font.label, flex: 1, minWidth: 0 },
  activeName: { fontWeight: weight.semibold, color: palette.ink1 },
  connection: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 9, minHeight: 66, borderTopWidth: 1, borderColor: palette.hairlineStrong },
  deviceText: { flex: 1, gap: 3 },
  device: { fontSize: font.label, color: palette.ink1, fontWeight: weight.semibold },
  state: { fontSize: 12, color: palette.ink3 },
  dot: { width: 8, height: 8, backgroundColor: palette.brand, borderRadius: 5 },
});

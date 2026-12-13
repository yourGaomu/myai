import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import type { SubagentTask } from "../../../protocol";
import type { ButtonFeedback } from "../../../types/ui";
import type { ToolCallStep } from "../../../utils/chatRenderItems";
import { subagentLaunchLabel, subagentLaunchState } from "../../../utils/subagentLaunch";
import { isAssistantAssetTool, mergeSharedAssets, parseSharedAssets } from "../../../utils/toolAssets";
import { parseToolArgs, toolCommand, toolIcon, toolKind, toolTarget, toolVerb } from "../../../utils/toolDisplay";
import { fontFamily, font, radius, weight } from "../../../constants/theme";
import { useAppTheme, useThemedStyles } from "../../../theme/ThemeProvider";
import { Spinner } from "../../common/Spinner";
import { KnowledgeToolCitations } from "../../knowledge/KnowledgeCitation";
import { SharedAssetCard } from "../SharedAssetCard";
import { SubagentSummary } from "./SubagentSummary";

type Props = {
  buttonFeedback: ButtonFeedback;
  onInspectSubagent?: (taskID: string) => void;
  sessionID?: string;
  task?: SubagentTask;
  tool: ToolCallStep;
  turnRunning: boolean;
};

// 时间线里的一次工具调用：图标 + 动词 + 对象，点开看请求参数和返回内容。
export function ToolStepRow({ buttonFeedback, onInspectSubagent, sessionID, task, tool, turnRunning }: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const kind = toolKind(tool.name);
  const launch = kind === "subagent_spawn" ? subagentLaunchState(tool, task, turnRunning) : undefined;
  const failed = launch ? launch === "failed" : Boolean(tool.error || tool.status === "error");
  const running = launch ? launch === "starting" : tool.status === "running";
  const [open, setOpen] = useState(failed);
  const target = useMemo(() => toolTarget(tool.name, tool.arguments), [tool.arguments, tool.name]);
  const request = useMemo(() => requestText(tool), [tool]);
  const sharedAssets = isAssistantAssetTool(tool.name) ? [] : mergeSharedAssets(parseSharedAssets(tool.name, tool.result));
  const output = tool.error || tool.result || "";
  const label = launch ? subagentLaunchLabel[launch] : toolVerb(kind, failed ? "error" : running ? "running" : "done");
  const verbStyle = failed ? styles.verbError : running ? styles.verbRunning : styles.verbDone;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <View style={[styles.icon, failed && styles.iconError]}>
          {running ? (
            <Spinner size={14} />
          ) : (
            <Feather color={failed ? palette.err : palette.ink3} name={toolIcon(kind)} size={15} />
          )}
        </View>
        <Text numberOfLines={1} style={styles.label}>
          <Text style={verbStyle}>{label}</Text>
          <Text style={kind === "other" ? null : styles.mono}> {target}</Text>
        </Text>
        {!running && tool.duration ? <Text style={styles.meta}>{tool.duration}</Text> : null}
        <Feather color={palette.ink4} name={open ? "chevron-down" : "chevron-right"} size={14} />
      </Pressable>

      {task ? (
        <SubagentSummary onInspect={onInspectSubagent} task={task} />
      ) : kind === "subagent_spawn" && running ? (
        <View style={styles.spawning}>
          <Spinner color={palette.info} size={12} />
          <Text style={styles.spawningText}>子代理启动中…</Text>
        </View>
      ) : null}

      {open ? (
        <View style={styles.detail}>
          <Text style={styles.detailLabel}>请求 · {tool.name}</Text>
          <Text selectable style={styles.code}>
            {request || (tool.name === "ask_user" ? "（提问参数已隐藏）" : "（无请求参数）")}
          </Text>
          <View style={styles.divider} />
          <Text style={[styles.detailLabel, failed && styles.detailLabelError]}>
            {failed ? `执行异常${tool.errorCode ? ` · ${tool.errorCode}` : ""}` : running ? "执行中" : launch && tool.result === undefined ? "启动状态" : "返回"}
            {tool.truncated ? " · 已截断" : ""}
          </Text>
          {tool.name === "knowledge_search" && !failed ? <KnowledgeToolCitations sessionID={sessionID} result={tool.result} /> : null}
          {sharedAssets.length > 0 && !failed ? (
            sharedAssets.map((asset) => <SharedAssetCard key={asset.assetID} asset={asset} buttonFeedback={buttonFeedback} />)
          ) : (
            <ScrollView nestedScrollEnabled showsVerticalScrollIndicator style={styles.outputScroll}>
              <Text selectable style={[styles.code, failed && styles.codeError]}>
                {output || (running ? "正在等待工具返回…" : "（无返回内容）")}
              </Text>
            </ScrollView>
          )}
        </View>
      ) : null}
    </View>
  );
}

function requestText(tool: ToolCallStep) {
  const command = toolKind(tool.name) === "shell" ? toolCommand(tool.arguments) : "";
  if (command) {
    return `$ ${command}`;
  }
  const args = parseToolArgs(tool.arguments);
  if (typeof args === "string") return args;
  return args ? JSON.stringify(args, null, 2) : String(tool.arguments || "").trim();
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    row: { alignItems: "center", borderRadius: radius.xs + 2, flexDirection: "row", gap: 8, minHeight: 36, paddingVertical: 4 },
    rowPressed: { backgroundColor: palette.pressed },
    icon: {
      alignItems: "center",
      backgroundColor: palette.canvas,
      borderRadius: radius.xs + 2,
      height: 27,
      justifyContent: "center",
      width: 27,
    },
    iconError: { backgroundColor: palette.errWash },
    label: { color: palette.ink2, flex: 1, fontSize: font.reading - 2, minWidth: 0 },
    verbDone: { color: palette.ink1 },
    verbRunning: { color: palette.brandLight },
    verbError: { color: palette.err },
    mono: { fontFamily: fontFamily.mono, fontSize: font.label - 0.5 },
    meta: { color: palette.ink3, fontSize: font.caption },
    spawning: { alignItems: "center", flexDirection: "row", gap: 8, marginLeft: 35, paddingVertical: 6 },
    spawningText: { color: palette.info, fontSize: font.label },
    detail: {
      backgroundColor: palette.well,
      borderRadius: radius.md - 2,
      gap: 6,
      marginBottom: 8,
      marginLeft: 35,
      marginTop: 2,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    detailLabel: { color: palette.ink3, fontSize: font.caption, fontWeight: weight.medium },
    detailLabelError: { color: palette.err },
    divider: { backgroundColor: palette.hairline, height: 1, marginVertical: 2 },
    code: { color: palette.ink1, fontFamily: fontFamily.mono, fontSize: font.caption, lineHeight: 19 },
    codeError: { color: palette.err },
    outputScroll: { maxHeight: 240 },
  });

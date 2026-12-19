import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { font } from "../../constants/theme";
import type { IntentTracePayload } from "../../protocol";
import type { ButtonFeedback } from "../../types/ui";
import { intentActionLabel, intentChoiceLabel, intentPlanStatusLabel, intentTraceErrorLabel, intentTraceStatusLabel, summarizeJevRequest, summarizeJevResponse } from "../../utils/intentTrace";
import { useAppTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { useChatStyles } from "./styles";

type DetailSource = {
  details: Record<string, IntentTracePayload>;
  errors: Record<string, string>;
  loadingID: string;
  request: (traceID: string) => boolean;
};

export const IntentTraceDetailContext = createContext<DetailSource | null>(null);

export function IntentTraceCard({ buttonFeedback, trace: summary }: { buttonFeedback: ButtonFeedback; trace: IntentTracePayload }) {
  const { palette } = useAppTheme();
  const styles = useChatStyles();
  const local = useThemedStyles(makeStyles);
  const source = useContext(IntentTraceDetailContext);
  const [expanded, setExpanded] = useState(false);
  const record = source?.details[summary.trace_id];
  const detail = record?.session_id === summary.session_id ? record : undefined;
  const trace = summary.status === "started" && detail?.status !== "started" ? detail ?? summary : summary;
  const started = trace.status === "started";
  const succeeded = trace.status === "succeeded";
  const failed = !started && !succeeded;
  const requestBody = trace.request_body ?? detail?.request_body;
  const responseBody = trace.response_body ?? detail?.response_body;
  const requestView = summarizeJevRequest(requestBody);
  const responseView = summarizeJevResponse(responseBody);
  const choice = trace.choice || responseView.choice;
  const confidence = typeof trace.confidence === "number" ? trace.confidence : responseView.confidence;
  const needsDetails = !requestBody || (!started && !responseBody && detail?.status !== trace.status);
  const request = source?.request;
  const requested = useRef("");
  const requestKey = `${trace.trace_id}:${trace.status}`;
  const error = source?.errors[trace.trace_id];
  const loading = source?.loadingID === trace.trace_id;
  const input = requestView.input;

  useEffect(() => {
    if (!expanded || !needsDetails || loading || !request || requested.current === requestKey) return;
    requested.current = requestKey;
    request(trace.trace_id);
  }, [expanded, loading, needsDetails, request, requestKey, trace.trace_id]);

  const status = intentTraceStatusLabel(trace.status);
  return (
    <View style={[styles.message, styles.toolMessage]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => buttonFeedback(styles.toolHeader, pressed)}
      >
        {started ? <ActivityIndicator color={palette.brand} size="small" /> : (
          <Feather color={failed ? palette.err : palette.brand} name={failed ? "alert-circle" : "cpu"} size={16} />
        )}
        <View style={local.heading}>
          <Text style={styles.toolTitle}>Jev 意图判断</Text>
          {input ? <Text numberOfLines={1} style={local.caption}>{input}</Text> : null}
        </View>
        <Text style={[styles.toolSubtitle, failed && styles.toolErrorText]}>{status}</Text>
        <Feather color={palette.ink4} name={expanded ? "chevron-down" : "chevron-right"} size={14} />
      </Pressable>
      {choice ? (
        <Text style={local.outcome}>
          {intentChoiceLabel(choice)}
          {typeof confidence === "number" ? ` · 置信度 ${(confidence * 100).toFixed(0)}%` : ""}
          {` · ${intentActionLabel(trace.route || trace.action)}`}
        </Text>
      ) : null}
      {expanded ? (
        <View style={styles.toolBody}>
          <Text style={styles.toolSectionTitle}>
            {trace.response_model || trace.requested_model || requestView.model || "Jev"}
            {!started ? ` · ${trace.duration_ms} ms` : ""}
            {trace.http_status ? ` · HTTP ${trace.http_status}` : ""}
          </Text>
          {needsDetails && loading ? <Text style={local.caption}>正在读取判断详情…</Text> : null}
          {needsDetails && error ? (
            <Pressable accessibilityRole="button" onPress={() => request?.(trace.trace_id)}>
              <Text style={styles.toolErrorText}>{error} · 点击重试</Text>
            </Pressable>
          ) : null}

          <View style={local.section}>
            <Text style={local.sectionLabel}>本轮用户请求</Text>
            <Text selectable style={local.body}>{input || (loading ? "正在读取请求内容…" : "没有可显示的请求内容")}</Text>
          </View>

          {requestView.recentMessages.length > 0 ? (
            <View style={local.section}>
              <Text style={local.sectionLabel}>作为参考的近期对话</Text>
              {requestView.recentMessages.map((message, index) => (
                <Text key={`${index}-${message.slice(0, 24)}`} selectable style={local.contextText}>{message}</Text>
              ))}
            </View>
          ) : null}

          {requestView.currentPlan ? (
            <View style={local.section}>
              <Text style={local.sectionLabel}>当前计划状态</Text>
              <Text style={local.body}>
                {requestView.currentPlan.exists ? `存在可继续计划 · ${intentPlanStatusLabel(requestView.currentPlan.status)}` : "当前没有可继续的计划"}
                {requestView.currentPlan.exists && typeof requestView.currentPlan.remainingSteps === "number"
                  ? ` · 剩余 ${requestView.currentPlan.remainingSteps} 步` : ""}
              </Text>
              {requestView.currentPlan.goal ? <Text style={local.contextText}>计划目标：{requestView.currentPlan.goal}</Text> : null}
            </View>
          ) : null}

          <View style={local.resultCard}>
            <Text style={local.sectionLabel}>判断结果</Text>
            {choice ? (
              <>
                <Text style={local.resultTitle}>{intentChoiceLabel(choice)}</Text>
                <Text style={local.body}>
                  {typeof confidence === "number" ? `置信度 ${(confidence * 100).toFixed(0)}%` : "服务未返回置信度"}
                </Text>
                <Text style={local.contextText}>后续处理：{intentActionLabel(trace.route || trace.action)}</Text>
              </>
            ) : (
              <Text style={[local.body, failed && local.errorText]}>
                {failed ? intentTraceErrorLabel(trace.status, trace.error_code, responseBody) : started ? "等待 Jev 返回判断结果…" : responseView.message || "没有可显示的判断结果"}
              </Text>
            )}
            {responseView.message && choice ? <Text style={local.contextText}>{responseView.message}</Text> : null}
            {failed && choice ? <Text style={local.errorText}>{intentTraceErrorLabel(trace.status, trace.error_code, responseBody)}</Text> : null}
            {trace.response_truncated ? <Text style={local.contextText}>服务响应较长，已安全截断。</Text> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  heading: { flex: 1, gap: 2, minWidth: 0 },
  caption: { color: palette.ink3, fontSize: font.caption, lineHeight: 17 },
  outcome: { color: palette.ink2, fontSize: font.caption, lineHeight: 18, marginLeft: 24 },
  section: { backgroundColor: palette.well, borderRadius: 10, gap: 6, padding: 10 },
  sectionLabel: { color: palette.ink3, fontSize: font.caption, fontWeight: "600" },
  body: { color: palette.ink1, fontSize: font.label, lineHeight: 20 },
  contextText: { color: palette.ink2, fontSize: font.caption, lineHeight: 18 },
  resultCard: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep, borderRadius: 12, borderWidth: 1, gap: 5, padding: 11 },
  resultTitle: { color: palette.ink1, fontSize: font.title, fontWeight: "700" },
  errorText: { color: palette.err },
});

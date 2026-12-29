import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { ResponsiveFormModal } from "../common/ResponsiveFormModal";
import { font, fontFamily, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import type { ButtonFeedback } from "../../types/ui";
import { copyToClipboard } from "../../utils/clipboard";
import { formatRawJsonPayload, formatReadableID } from "../../utils/intentTrace";

export type JevRawPayloadModalProps = {
  buttonFeedback: ButtonFeedback;
  onClose: () => void;
  requestBody?: string;
  responseBody?: string;
  traceID: string;
  truncated?: boolean;
  visible: boolean;
};

export function JevRawPayloadModal({
  buttonFeedback,
  onClose,
  requestBody,
  responseBody,
  traceID,
  truncated = false,
  visible,
}: JevRawPayloadModalProps) {
  const styles = useThemedStyles(createStyles);
  const [tab, setTab] = useState<"request" | "response">(() => (requestBody ? "request" : "response"));
  const [wrapLines, setWrapLines] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setTab(requestBody ? "request" : "response");
    setCopied(false);
  }, [requestBody, traceID, visible]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeRaw = tab === "request" ? requestBody : responseBody;
  const formatted = useMemo(() => formatRawJsonPayload(activeRaw), [activeRaw]);

  const handleCopy = async () => {
    if (!formatted) {
      return;
    }
    const ok = await copyToClipboard(formatted);
    if (!ok) {
      return;
    }
    setCopied(true);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 1500);
  };

  return (
    <ResponsiveFormModal
      buttonFeedback={buttonFeedback}
      footer={
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => buttonFeedback(styles.footerCloseButton, pressed)}
        >
          <Text style={styles.footerCloseText}>关闭</Text>
        </Pressable>
      }
      onClose={onClose}
      title={traceID ? `原始 JSON · #${formatReadableID(traceID)}` : "原始 JSON"}
      visible={visible}
    >
      <View style={styles.toolbar}>
        <View style={styles.tabGroup}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === "request" }}
            onPress={() => {
              setTab("request");
              setCopied(false);
            }}
            style={({ pressed }) =>
              buttonFeedback([styles.tabButton, tab === "request" && styles.tabButtonActive], pressed)
            }
          >
            <Text style={[styles.tabText, tab === "request" && styles.tabTextActive]}>请求体</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === "response" }}
            onPress={() => {
              setTab("response");
              setCopied(false);
            }}
            style={({ pressed }) =>
              buttonFeedback([styles.tabButton, tab === "response" && styles.tabButtonActive], pressed)
            }
          >
            <Text style={[styles.tabText, tab === "response" && styles.tabTextActive]}>响应体</Text>
          </Pressable>
        </View>

        <View style={styles.actionGroup}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setWrapLines((prev) => !prev)}
            style={({ pressed }) => buttonFeedback(styles.toolAction, pressed)}
          >
            <Text style={styles.toolActionText}>{wrapLines ? "横向滚动" : "自动换行"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!formatted}
            onPress={() => void handleCopy()}
            style={({ pressed }) =>
              buttonFeedback([styles.toolAction, !formatted && styles.disabled], pressed)
            }
          >
            <Text style={styles.toolActionText}>{copied ? "已复制" : "复制"}</Text>
          </Pressable>
        </View>
      </View>

      {tab === "response" && truncated ? (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>响应内容较长，服务端已安全截断，下方为已保留片段。</Text>
        </View>
      ) : null}

      <View style={styles.codeBox}>
        {formatted ? (
          wrapLines ? (
            <Text selectable style={[styles.codeText, styles.codeTextWrap]}>
              {formatted}
            </Text>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator>
              <View style={styles.codeHorizontalInner}>
                <Text selectable style={styles.codeText}>
                  {formatted}
                </Text>
              </View>
            </ScrollView>
          )
        ) : (
          <Text style={styles.emptyText}>
            {tab === "request" ? "当前记录没有可显示的原始请求体。" : "当前记录没有可显示的原始响应体。"}
          </Text>
        )}
      </View>
    </ResponsiveFormModal>
  );
}

const createStyles = ({ font: themeFont, palette }: AppTheme) =>
  StyleSheet.create({
    toolbar: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
    },
    tabGroup: {
      flexDirection: "row",
      gap: 6,
    },
    tabButton: {
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.sm,
      borderWidth: 1,
      minHeight: 34,
      justifyContent: "center",
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    tabButtonActive: {
      backgroundColor: palette.brandWash,
      borderColor: palette.brandDeep,
    },
    tabText: {
      color: palette.ink2,
      fontSize: themeFont.label,
      fontWeight: weight.semibold,
    },
    tabTextActive: {
      color: palette.brandLight,
    },
    actionGroup: {
      flexDirection: "row",
      gap: 6,
    },
    toolAction: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.sm,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 34,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    toolActionText: {
      color: palette.ink1,
      fontSize: themeFont.caption,
      fontWeight: weight.semibold,
    },
    disabled: {
      opacity: 0.45,
    },
    noticeBox: {
      backgroundColor: palette.warnWash,
      borderColor: palette.warn,
      borderRadius: radius.sm,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noticeText: {
      color: palette.ink1,
      fontSize: themeFont.caption,
      lineHeight: 18,
    },
    codeBox: {
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      padding: 12,
    },
    codeHorizontalInner: {
      minWidth: "100%",
    },
    codeText: {
      color: palette.ink1,
      fontFamily: fontFamily.mono || "monospace",
      fontSize: font.caption,
      lineHeight: 19,
    },
    codeTextWrap: {
      flexShrink: 1,
    },
    emptyText: {
      color: palette.ink3,
      fontSize: themeFont.label,
      lineHeight: 20,
    },
    footerCloseButton: {
      alignItems: "center",
      backgroundColor: palette.surface1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.sm,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 40,
      minWidth: 88,
      paddingHorizontal: 16,
    },
    footerCloseText: {
      color: palette.ink1,
      fontSize: themeFont.body,
      fontWeight: weight.semibold,
    },
  });

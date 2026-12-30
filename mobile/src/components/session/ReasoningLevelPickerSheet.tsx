import { useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import { font, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { BottomSheet } from "../common/BottomSheet";

const levelLabels: Record<string, string> = {
  "": "默认（跟随模型）",
  off: "关闭思考",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
};

const shortLabels: Record<string, string> = {
  "": "默认",
  off: "关闭",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
};

const levelDescriptions: Record<string, string> = {
  "": "不覆盖模型默认思考策略",
  off: "尽量关闭扩展思考，加快回复速度",
  low: "轻量推理，适合简单问答与改写",
  medium: "速度与推理深度均衡",
  high: "深度思考，适合复杂排障与架构设计",
  xhigh: "超深度推理，耗时与 token 消耗更高",
  max: "使用模型允许的最大推理强度",
};

export function reasoningLevelLabel(level?: string): string {
  const key = (level || "").trim().toLowerCase();
  return levelLabels[key] || level || "默认";
}

export function reasoningLevelShortLabel(level?: string): string {
  const key = (level || "").trim().toLowerCase();
  return shortLabels[key] || level || "默认";
}

type Props = {
  disabled: boolean;
  levels: string[];
  onClose: () => void;
  onSelect: (level: string | null) => void;
  value: string;
  visible: boolean;
};

// 轻量思考程度切换弹层：点选即生效并自动关闭。
export function ReasoningLevelPickerSheet({ disabled, levels, onClose, onSelect, value, visible }: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const current = (value || "").trim().toLowerCase();

  const options = useMemo(() => {
    const normalizedDeclared: string[] = [];
    const seen = new Set<string>(["", "off"]);
    for (const raw of levels) {
      const key = raw.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      normalizedDeclared.push(key);
    }
    return [
      { key: "", value: null as string | null },
      { key: "off", value: "off" as string | null },
      ...normalizedDeclared.map((key) => ({ key, value: key as string | null })),
    ];
  }, [levels]);

  const handleSelect = (nextValue: string | null, nextKey: string) => {
    if (Platform.OS !== "web") {
      void Haptics.selectionAsync().catch(() => {});
    }
    if (nextKey !== current) {
      onSelect(nextValue);
    }
    onClose();
  };

  return (
    <BottomSheet accessibilityLabel="思考程度" onDismiss={onClose} visible={visible}>
      <View style={styles.header}>
        <Text style={styles.title}>思考程度</Text>
        <Pressable
          accessibilityLabel="关闭"
          hitSlop={8}
          onPress={onClose}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
        >
          <Feather color={palette.ink2} name="x" size={20} />
        </Pressable>
      </View>

      <Text style={styles.note}>按当前会话记忆；仅对声明了思考档位的模型生效。</Text>

      <View style={styles.group}>
        {options.map((opt, index) => {
          const checked = opt.key === current;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              key={opt.key || "default"}
              onPress={() => handleSelect(opt.value, opt.key)}
              style={({ pressed }) => [
                styles.row,
                index > 0 && styles.rowDivider,
                checked && styles.rowActive,
                disabled && styles.dimmed,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, checked && styles.rowTitleActive]}>
                  {reasoningLevelLabel(opt.key)}
                </Text>
                <Text style={styles.rowSub}>
                  {levelDescriptions[opt.key] || `使用模型档位：${opt.key}`}
                </Text>
              </View>
              {checked ? <Feather color={palette.brandLight} name="check" size={18} /> : null}
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}

const makeStyles = ({ palette }: AppTheme) =>
  StyleSheet.create({
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    title: {
      color: palette.ink1,
      flex: 1,
      fontSize: font.title,
      fontWeight: weight.semibold,
    },
    closeBtn: {
      alignItems: "center",
      borderRadius: radius.pill,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    pressed: { opacity: 0.72 },
    dimmed: { opacity: 0.45 },
    note: {
      color: palette.ink3,
      fontSize: font.caption,
      marginBottom: 10,
    },
    group: {
      backgroundColor: palette.well,
      borderRadius: radius.lg,
      overflow: "hidden",
    },
    row: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    rowDivider: {
      borderTopColor: palette.hairline,
      borderTopWidth: 1,
    },
    rowActive: {
      backgroundColor: palette.brandWash,
    },
    rowPressed: {
      backgroundColor: palette.pressed,
    },
    rowText: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    rowTitle: {
      color: palette.ink1,
      fontSize: font.body,
      fontWeight: weight.semibold,
    },
    rowTitleActive: {
      color: palette.brandLight,
    },
    rowSub: {
      color: palette.ink3,
      fontSize: font.caption,
      lineHeight: 17,
    },
  });

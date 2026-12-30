import type { ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import type { SessionPermissionMode } from "../../types/app";
import { font, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { BottomSheet } from "../common/BottomSheet";

type FeatherName = ComponentProps<typeof Feather>["name"];

export type PermissionModeOption = {
  hint: string;
  icon: FeatherName;
  key: SessionPermissionMode;
  label: string;
  shortLabel: string;
  tone: "info" | "normal" | "warn";
};

export const permissionModeOptions: PermissionModeOption[] = [
  {
    key: "readonly",
    label: "只读",
    shortLabel: "只读",
    icon: "lock",
    hint: "仅允许读取与检索，严禁写入或执行命令",
    tone: "info",
  },
  {
    key: "ask",
    label: "谨慎询问",
    shortLabel: "询问",
    icon: "shield",
    hint: "读写和命令行等变更操作前先征询你",
    tone: "normal",
  },
  {
    key: "read_write",
    label: "仅读写",
    shortLabel: "仅读写",
    icon: "edit-3",
    hint: "允许读写文件，执行终端命令仍需你授权",
    tone: "normal",
  },
  {
    key: "execute",
    label: "允许执行",
    shortLabel: "可执行",
    icon: "terminal",
    hint: "允许执行命令，高危边界仍受系统校验",
    tone: "normal",
  },
  {
    key: "full",
    label: "完全开放",
    shortLabel: "全开放",
    icon: "zap",
    hint: "所有工具调用自动执行，不再弹窗中断",
    tone: "warn",
  },
];

type Props = {
  disabled: boolean;
  onClose: () => void;
  onSelect: (mode: SessionPermissionMode) => void;
  value: SessionPermissionMode;
  visible: boolean;
};

// 轻量工具权限切换弹层：点选即生效并自动关闭。
export function PermissionModePickerSheet({ disabled, onClose, onSelect, value, visible }: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);

  const handleSelect = (mode: SessionPermissionMode) => {
    if (Platform.OS !== "web") {
      void Haptics.selectionAsync().catch(() => {});
    }
    if (mode !== value) {
      onSelect(mode);
    }
    onClose();
  };

  return (
    <BottomSheet accessibilityLabel="工具权限" onDismiss={onClose} visible={visible}>
      <View style={styles.header}>
        <Text style={styles.title}>工具权限</Text>
        <Pressable
          accessibilityLabel="关闭"
          hitSlop={8}
          onPress={onClose}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
        >
          <Feather color={palette.ink2} name="x" size={20} />
        </Pressable>
      </View>

      <Text style={styles.note}>切换至「谨慎询问 / 只读」会清除本会话临时免询规则。</Text>

      <View style={styles.group}>
        {permissionModeOptions.map((item, index) => {
          const checked = item.key === value;
          const accentColor = item.tone === "warn" ? palette.warn : item.tone === "info" ? palette.cyan : palette.brandLight;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              key={item.key}
              onPress={() => handleSelect(item.key)}
              style={({ pressed }) => [
                styles.row,
                index > 0 && styles.rowDivider,
                checked && (item.tone === "warn" ? styles.rowWarn : item.tone === "info" ? styles.rowInfo : styles.rowActive),
                disabled && styles.dimmed,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.iconBox}>
                <Feather color={checked ? accentColor : palette.ink2} name={item.icon} size={17} />
              </View>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, checked && { color: accentColor }]}>{item.label}</Text>
                <Text style={styles.rowSub}>{item.hint}</Text>
              </View>
              {checked ? <Feather color={accentColor} name="check" size={18} /> : null}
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
      minHeight: 58,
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
    rowInfo: {
      backgroundColor: palette.cyanWash,
    },
    rowWarn: {
      backgroundColor: palette.warnWash,
    },
    rowPressed: {
      backgroundColor: palette.pressed,
    },
    iconBox: {
      alignItems: "center",
      height: 28,
      justifyContent: "center",
      width: 28,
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
    rowSub: {
      color: palette.ink3,
      fontSize: font.caption,
      lineHeight: 17,
    },
  });

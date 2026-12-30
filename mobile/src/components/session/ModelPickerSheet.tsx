import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";

import type { ModelSummary } from "../../protocol";
import {
  duplicateModelDisplayNames,
  modelDisambiguator,
  modelDisplayName,
  modelProviderLabel,
} from "../../utils/session";
import { font, fontFamily, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { BottomSheet } from "../common/BottomSheet";

type Props = {
  connected: boolean;
  currentModelID: string;
  models: ModelSummary[];
  onClose: () => void;
  onOpenSettings?: () => void;
  onSelectModel: (modelID: string) => void;
  pendingModels: boolean;
  visible: boolean;
};

// 轻量模型切换弹层：点选即切换并自动关闭，区分路由组与同名模型。
export function ModelPickerSheet({
  connected,
  currentModelID,
  models,
  onClose,
  onOpenSettings,
  onSelectModel,
  pendingModels,
  visible,
}: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!visible) {
      setQuery("");
    }
  }, [visible]);

  const enabledModels = useMemo(() => models.filter((model) => model.enabled !== false), [models]);
  const duplicatedNames = useMemo(() => duplicateModelDisplayNames(enabledModels), [enabledModels]);
  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return enabledModels;
    return enabledModels.filter((model) =>
      [
        modelDisplayName(model),
        model.id,
        model.provider || "",
        model.model_name || "",
        model.base_url || "",
        modelProviderLabel(model),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [enabledModels, query]);

  const routeGroups = useMemo(() => filteredModels.filter((m) => Boolean(m.is_route_group)), [filteredModels]);
  const regularModels = useMemo(() => filteredModels.filter((m) => !m.is_route_group), [filteredModels]);
  const showSectionHeaders = routeGroups.length > 0 && regularModels.length > 0;

  const handleSelect = (modelID: string) => {
    if (Platform.OS !== "web") {
      void Haptics.selectionAsync().catch(() => {});
    }
    if (modelID !== currentModelID) {
      onSelectModel(modelID);
    }
    onClose();
  };

  const renderSection = (title: string, items: ModelSummary[]) => {
    if (items.length === 0) return null;
    return (
      <View style={styles.section}>
        {showSectionHeaders ? <Text style={styles.sectionLabel}>{title}</Text> : null}
        <View style={styles.group}>
          {items.map((model, index) => {
            const checked = model.id === currentModelID;
            const displayName = modelDisplayName(model);
            const duplicated = duplicatedNames.has(displayName);
            const disambiguator = modelDisambiguator(model, duplicated);
            const providerText = model.is_route_group ? "路由组" : modelProviderLabel(model);
            const sub = (
              duplicated
                ? [disambiguator, providerText, model.is_default ? "默认" : ""]
                : [providerText, disambiguator, model.is_default ? "默认" : ""]
            )
              .filter(Boolean)
              .join(" · ");
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled: pendingModels || !connected }}
                disabled={pendingModels || !connected}
                key={model.id}
                onPress={() => handleSelect(model.id)}
                style={({ pressed }) => [
                  styles.row,
                  index > 0 && styles.rowDivider,
                  checked && styles.rowChecked,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.rowText}>
                  <View style={styles.titleRow}>
                    <Text numberOfLines={1} style={[styles.rowTitle, checked && styles.rowTitleChecked]}>
                      {displayName}
                    </Text>
                    {duplicated ? <Text numberOfLines={1} style={styles.idTag}>ID: {model.id}</Text> : null}
                  </View>
                  {sub ? <Text numberOfLines={1} style={styles.rowSub}>{sub}</Text> : null}
                </View>
                {checked ? (
                  pendingModels ? (
                    <ActivityIndicator color={palette.brand} size="small" />
                  ) : (
                    <Feather color={palette.brandLight} name="check" size={18} />
                  )
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  };

  return (
    <BottomSheet accessibilityLabel="切换模型" onDismiss={onClose} visible={visible}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={styles.title}>切换模型</Text>
        <View style={styles.headerActions}>
          {onOpenSettings ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={onOpenSettings}
              style={({ pressed }) => [styles.manageBtn, pressed && styles.pressed]}
            >
              <Text style={styles.manageText}>管理</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel="关闭"
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Feather color={palette.ink2} name="x" size={20} />
          </Pressable>
        </View>
      </View>

      {enabledModels.length > 5 ? (
        <View style={styles.search}>
          <Feather color={palette.ink3} name="search" size={15} />
          <TextInput
            accessibilityLabel="搜索模型"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setQuery}
            placeholder="搜索模型名称、配置 ID 或服务商…"
            placeholderTextColor={palette.ink3}
            style={styles.searchInput}
            value={query}
          />
          {query ? (
            <Pressable accessibilityLabel="清空模型搜索" hitSlop={8} onPress={() => setQuery("")}>
              <Feather color={palette.ink3} name="x" size={14} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {!connected ? (
        <Text style={styles.offlineHint}>当前未连接到 Agent，连接后可切换模型。</Text>
      ) : null}

      {enabledModels.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>还没有可用模型，点击右上角「管理」添加。</Text>
        </View>
      ) : filteredModels.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>没有匹配的模型。</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {renderSection("路由组", routeGroups)}
          {renderSection("聊天模型", regularModels)}
        </View>
      )}
    </BottomSheet>
  );
}

const makeStyles = ({ palette }: AppTheme) =>
  StyleSheet.create({
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      marginBottom: 10,
    },
    title: {
      color: palette.ink1,
      flex: 1,
      fontSize: font.title,
      fontWeight: weight.semibold,
    },
    headerActions: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
    },
    manageBtn: {
      borderRadius: radius.sm,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    manageText: {
      color: palette.brandLight,
      fontSize: font.label,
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
    search: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      marginBottom: 10,
      minHeight: 40,
      paddingHorizontal: 11,
    },
    searchInput: {
      color: palette.ink1,
      flex: 1,
      fontSize: font.label,
      includeFontPadding: false,
      paddingVertical: 6,
      textAlignVertical: "center",
    },
    offlineHint: {
      color: palette.warn,
      fontSize: font.caption,
      marginBottom: 8,
    },
    list: { gap: 12 },
    section: { gap: 6 },
    sectionLabel: {
      color: palette.ink3,
      fontSize: font.caption,
      fontWeight: weight.semibold,
      marginLeft: 2,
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
      minHeight: 54,
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    rowDivider: {
      borderTopColor: palette.hairline,
      borderTopWidth: 1,
    },
    rowChecked: {
      backgroundColor: palette.brandWash,
    },
    rowPressed: {
      backgroundColor: palette.pressed,
    },
    rowText: {
      flex: 1,
      minWidth: 0,
    },
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
      minWidth: 0,
    },
    rowTitle: {
      color: palette.ink1,
      flexShrink: 1,
      fontSize: font.body,
    },
    rowTitleChecked: {
      color: palette.brandLight,
      fontWeight: weight.semibold,
    },
    idTag: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.xs,
      borderWidth: 1,
      color: palette.ink2,
      flexShrink: 0,
      fontFamily: fontFamily.mono,
      fontSize: font.micro,
      overflow: "hidden",
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    rowSub: {
      color: palette.ink3,
      fontSize: font.caption - 0.5,
      marginTop: 1,
    },
    emptyBox: {
      backgroundColor: palette.well,
      borderRadius: radius.lg,
      padding: 16,
    },
    emptyText: {
      color: palette.ink3,
      fontSize: font.label,
    },
  });

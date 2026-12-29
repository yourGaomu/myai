import { useMemo, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { ButtonContent } from "../common/ButtonContent";
import { ResponsiveFormModal } from "../common/ResponsiveFormModal";
import { font, radius, weight } from "../../constants/theme";
import type {
  ModelRouteGroup,
  ModelRouteIntentGroup,
  ModelRouteRule,
  ModelRouteRuleCondition,
  ModelSummary,
} from "../../protocol";
import { useMobileScrollShell } from "../../screens/MobileScreenShell";
import { useAppTheme, useThemedStyles } from "../../theme/ThemeProvider";
import type { ButtonFeedback } from "../../types/ui";
import {
  duplicateModelDisplayNames,
  modelCompactUniqueLabel,
  modelDisambiguator,
  modelDisplayName,
} from "../../utils/session";

type Props = {
  buttonFeedback?: ButtonFeedback;
  connected: boolean;
  groups: ModelRouteGroup[];
  models: ModelSummary[];
  pending: boolean;
  onSave: (group: ModelRouteGroup) => void;
  onDelete: (id: string) => void;
};

const defaultButtonFeedback: ButtonFeedback = (style) => style;
const candidatePreviewLimit = 6;

const strategyLabel: Record<ModelRouteGroup["strategy"], string> = {
  per_turn_fixed: "每轮固定",
  session_preferred: "会话优先",
  staged: "分阶段",
};

const ruleConditionOptions: ReadonlyArray<readonly [ModelRouteRuleCondition["type"], string]> = [
  ["image", "图片"],
  ["input_tokens_gte", "输入至少"],
  ["input_tokens_lte", "输入至多"],
  ["agent_mode", "Chat / Plan"],
  ["intent_group", "意图类别"],
];

function modelMatchesQuery(model: ModelSummary, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    modelDisplayName(model),
    model.id,
    model.provider || "",
    model.model_name || "",
    model.base_url || "",
  ]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

export function ModelRouteGroupsSection({
  buttonFeedback = defaultButtonFeedback,
  connected,
  groups,
  models,
  pending,
  onSave,
  onDelete,
}: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const { scrollToTop } = useMobileScrollShell();
  const concreteModels = useMemo(() => models.filter((model) => !model.is_route_group), [models]);
  const enabledModels = useMemo(() => concreteModels.filter((model) => model.enabled !== false), [concreteModels]);
  const duplicatedNames = useMemo(() => duplicateModelDisplayNames(concreteModels), [concreteModels]);
  const modelByID = useMemo(() => new Map(concreteModels.map((model) => [model.id, model])), [concreteModels]);

  const [formOpen, setFormOpen] = useState(false);
  const [editingID, setEditingID] = useState("");
  const [id, setID] = useState("");
  const [name, setName] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [strategy, setStrategy] = useState<ModelRouteGroup["strategy"]>("per_turn_fixed");
  const [fallbackEnabled, setFallbackEnabled] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [plannerModelID, setPlannerModelID] = useState("");
  const [plannerFallbacks, setPlannerFallbacks] = useState<string[]>([]);
  const [executorModelID, setExecutorModelID] = useState("");
  const [executorFallbacks, setExecutorFallbacks] = useState<string[]>([]);
  const [intentModelID, setIntentModelID] = useState("");
  const [intentConfidence, setIntentConfidence] = useState("0.65");
  const [intentGroups, setIntentGroups] = useState<ModelRouteIntentGroup[]>([]);
  const [intentIDDraft, setIntentIDDraft] = useState("");
  const [intentNameDraft, setIntentNameDraft] = useState("");
  const [intentDescriptionDraft, setIntentDescriptionDraft] = useState("");
  const [rules, setRules] = useState<ModelRouteRule[]>([]);
  const [ruleNameDraft, setRuleNameDraft] = useState("");
  const [ruleTargetModelID, setRuleTargetModelID] = useState("");
  const [ruleMatchMode, setRuleMatchMode] = useState<"all" | "any">("all");
  const [ruleConditionType, setRuleConditionType] = useState<ModelRouteRuleCondition["type"]>("image");
  const [ruleConditionValue, setRuleConditionValue] = useState("true");

  // 编辑器视图状态：默认收起次要高级区域与过长候选列表
  const [modelSearch, setModelSearch] = useState("");
  const [showAllCandidates, setShowAllCandidates] = useState(false);
  const [intentExpanded, setIntentExpanded] = useState(false);
  const [intentModelSearch, setIntentModelSearch] = useState("");
  const [rulesExpanded, setRulesExpanded] = useState(false);

  const labelForModelID = (modelID: string) => {
    const model = modelByID.get(modelID);
    return model ? modelCompactUniqueLabel(model, duplicatedNames) : modelID;
  };
  const subForModel = (model: ModelSummary | undefined) => {
    if (!model) return "";
    return modelDisambiguator(model, duplicatedNames.has(modelDisplayName(model)));
  };

  const reset = () => {
    setFormOpen(false);
    setEditingID(""); setID(""); setName(""); setMembers([]);
    setStrategy("per_turn_fixed"); setFallbackEnabled(true); setEnabled(true);
    setPlannerModelID(""); setPlannerFallbacks([]); setExecutorModelID(""); setExecutorFallbacks([]);
    setIntentModelID(""); setIntentConfidence("0.65"); setIntentGroups([]);
    setIntentIDDraft(""); setIntentNameDraft(""); setIntentDescriptionDraft(""); setRules([]);
    setRuleNameDraft(""); setRuleTargetModelID(""); setRuleMatchMode("all");
    setRuleConditionType("image"); setRuleConditionValue("true");
    setModelSearch(""); setShowAllCandidates(false);
    setIntentExpanded(false); setIntentModelSearch("");
    setRulesExpanded(false);
  };
  const edit = (group: ModelRouteGroup) => {
    setEditingID(group.id); setID(group.id); setName(group.name);
    setMembers([...group.members]); setStrategy(group.strategy);
    setFallbackEnabled(group.fallback_enabled); setEnabled(group.enabled);
    setPlannerModelID(group.planner_model_id || ""); setPlannerFallbacks([...(group.planner_fallbacks || [])]);
    setExecutorModelID(group.executor_model_id || ""); setExecutorFallbacks([...(group.executor_fallbacks || [])]);
    setIntentModelID(group.intent_model_id || ""); setIntentConfidence(String(group.intent_confidence ?? 0.65));
    setIntentGroups([...(group.intent_groups || [])]); setRules([...(group.rules || [])]);
    setModelSearch(""); setShowAllCandidates(false);
    setIntentExpanded(false); setIntentModelSearch("");
    setRulesExpanded(false);
    setFormOpen(true);
  };
  const startNew = () => {
    reset();
    setFormOpen(true);
  };
  const collapseForm = () => {
    reset();
    scrollToTop(true);
  };
  const toggleMember = (modelID: string) => {
    if (members.includes(modelID)) {
      setMembers((current) => current.filter((member) => member !== modelID));
      if (plannerModelID === modelID) setPlannerModelID("");
      if (executorModelID === modelID) setExecutorModelID("");
      setPlannerFallbacks((current) => current.filter((member) => member !== modelID));
      setExecutorFallbacks((current) => current.filter((member) => member !== modelID));
      return;
    }
    setMembers((current) => [...current, modelID]);
  };
  const moveMember = (index: number, offset: -1 | 1) => {
    setMembers((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  const moveBackup = (
    values: string[],
    setValues: (next: string[] | ((current: string[]) => string[])) => void,
    index: number,
    offset: -1 | 1,
  ) => {
    setValues((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  const save = () => {
    const cleanID = id.trim();
    const cleanName = name.trim();
    if (!cleanID || !cleanName || members.length === 0) return;
    onSave({
      id: cleanID,
      name: cleanName,
      members: [...members],
      strategy,
      fallback_enabled: fallbackEnabled,
      enabled,
      ...(strategy === "staged"
        ? {
            planner_model_id: plannerModelID,
            planner_fallbacks: plannerFallbacks,
            executor_model_id: executorModelID,
            executor_fallbacks: executorFallbacks,
          }
        : {}),
      intent_model_id: intentModelID,
      intent_confidence: Number(intentConfidence) || 0.65,
      intent_groups: intentGroups,
      rules,
    });
    reset();
  };
  const validRoleModels = strategy !== "staged" || Boolean(plannerModelID && executorModelID);
  const canSave = connected && !pending && Boolean(id.trim() && name.trim()) && members.length > 0 && validRoleModels;
  const validationHint = !connected
    ? "请先连接 Agent 后再保存路由组。"
    : !id.trim() || !name.trim()
      ? "请填写路由组 ID 和名称。"
      : members.length === 0
        ? "至少选择一个成员模型。"
        : !validRoleModels
          ? "分阶段策略需要分别指定 Planner 和 Executor 首选模型。"
          : "";

  const addIntentGroup = () => {
    const cleanID = intentIDDraft.trim();
    const cleanName = intentNameDraft.trim();
    if (!cleanID || !cleanName || intentGroups.some((group) => group.id === cleanID)) return;
    setIntentGroups((current) => [...current, { id: cleanID, name: cleanName, description: intentDescriptionDraft.trim() }]);
    setIntentIDDraft(""); setIntentNameDraft(""); setIntentDescriptionDraft("");
  };
  const addRule = () => {
    const target = ruleTargetModelID || members[0] || "";
    if (!ruleNameDraft.trim() || !target) return;
    const condition: ModelRouteRuleCondition = { type: ruleConditionType, value: ruleConditionValue.trim() };
    if (condition.type === "intent_group" && !intentGroups.some((group) => group.id === condition.value)) return;
    const rule: ModelRouteRule = {
      id: `rule-${Date.now()}`,
      name: ruleNameDraft.trim(),
      priority: rules.length,
      match_mode: ruleMatchMode,
      target_model_id: target,
      conditions: [condition],
    };
    setRules((current) => [...current, rule].sort((left, right) => right.priority - left.priority));
    setRuleNameDraft("");
  };
  const remove = (group: ModelRouteGroup) => {
    const run = () => onDelete(group.id);
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.confirm(`删除路由组「${group.name}」？正在使用它的会话需要先切换模型。`)) run();
      return;
    }
    Alert.alert("删除路由组？", `「${group.name}」仍被会话使用时，服务端会拒绝删除。`, [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: run },
    ]);
  };

  const filteredCandidates = useMemo(
    () => enabledModels.filter((model) => modelMatchesQuery(model, modelSearch)),
    [enabledModels, modelSearch],
  );
  const candidateListTruncated = !modelSearch.trim() && !showAllCandidates && filteredCandidates.length > candidatePreviewLimit;
  const visibleCandidates = candidateListTruncated
    ? filteredCandidates.slice(0, candidatePreviewLimit)
    : filteredCandidates;

  const filteredIntentModels = useMemo(
    () => enabledModels.filter((model) => modelMatchesQuery(model, intentModelSearch)),
    [enabledModels, intentModelSearch],
  );

  const intentSummaryText = intentModelID
    ? `${labelForModelID(intentModelID)} · ${intentGroups.length} 个类别`
    : "未启用";

  return (
    <View style={styles.root}>
      <View style={styles.intro}>
        <View style={styles.introHeader}>
          <Text style={styles.title}>模型路由组</Text>
          <Pressable accessibilityRole="button" onPress={formOpen ? collapseForm : startNew} style={styles.secondary}>
            <Text style={styles.actionText}>{formOpen ? "收起" : "新建路由组"}</Text>
          </Pressable>
        </View>
        <Text style={styles.note}>把多个已配置模型组合成一个会话可选项。成员顺序决定首选和备用顺序。</Text>
      </View>

      {groups.map((group) => (
        <View key={group.id} style={styles.card}>
          <View style={styles.groupHeader}>
            <View style={styles.flex}>
              <Text style={styles.groupName}>{group.name}{group.enabled ? "" : " · 已停用"}</Text>
              <Text style={styles.note}>
                {strategyLabel[group.strategy]} · {group.members.length} 个成员 · {group.fallback_enabled ? "允许备用切换" : "关闭备用切换"}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={`编辑路由组 ${group.name}`}
              disabled={pending}
              onPress={() => edit(group)}
              style={styles.iconButton}
            >
              <Feather color={palette.ink2} name="edit-2" size={16} />
            </Pressable>
            <Pressable
              accessibilityLabel={`删除路由组 ${group.name}`}
              disabled={pending}
              onPress={() => remove(group)}
              style={styles.iconButton}
            >
              <Feather color={palette.err} name="trash-2" size={16} />
            </Pressable>
          </View>
          <Text style={styles.memberSummary}>
            {group.members.map((memberID, index) => `${index + 1}. ${labelForModelID(memberID)}`).join("  →  ")}
          </Text>
        </View>
      ))}

      <ResponsiveFormModal
        buttonFeedback={buttonFeedback}
        footer={(
          <>
            <Pressable disabled={pending} onPress={collapseForm} style={styles.secondary}>
              <Text style={styles.actionText}>取消</Text>
            </Pressable>
            <Pressable
              disabled={!canSave}
              onPress={save}
              style={[styles.primary, !canSave && styles.disabled]}
            >
              <ButtonContent color={palette.inkInverse} loading={pending} text={editingID ? "保存路由组" : "创建路由组"} />
            </Pressable>
          </>
        )}
        footerBanner={validationHint ? (
          <View style={styles.bannerRow}>
            <Feather color={palette.warn} name="alert-circle" size={14} />
            <Text numberOfLines={2} style={styles.bannerText}>{validationHint}</Text>
          </View>
        ) : undefined}
        onClose={collapseForm}
        title={editingID ? "编辑路由组" : "新建路由组"}
        visible={formOpen}
      >
        {/* 1. 基本信息 */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>基本信息</Text>
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>路由组 ID *</Text>
            <TextInput
              accessibilityLabel="路由组 ID"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!editingID}
              onChangeText={setID}
              placeholder="例如 coding"
              placeholderTextColor={palette.ink3}
              style={[styles.input, Boolean(editingID) && styles.inputDisabled]}
              value={id}
            />
          </View>
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>路由组名称 *</Text>
            <TextInput
              accessibilityLabel="路由组名称"
              onChangeText={setName}
              placeholder="例如 日常开发"
              placeholderTextColor={palette.ink3}
              style={styles.input}
              value={name}
            />
          </View>
        </View>

        {/* 2. 成员与顺序（已选置顶 + 可搜索 + 默认收起过长列表） */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeadRow}>
            <Text style={styles.sectionTitle}>成员与顺序 *</Text>
            <Text style={styles.sectionCount}>已选 {members.length} 个</Text>
          </View>

          {members.length > 0 ? (
            <View style={styles.selectedStack}>
              <Text style={styles.fieldLabel}>已选顺序（靠前优先）</Text>
              {members.map((memberID, index) => {
                const model = modelByID.get(memberID);
                const sub = subForModel(model);
                return (
                  <View key={`selected-${memberID}`} style={[styles.memberRow, styles.memberRowSelected]}>
                    <Text style={styles.order}>{index + 1}</Text>
                    <View style={styles.memberTextWrap}>
                      <Text numberOfLines={1} style={[styles.memberName, styles.memberNameSelected]}>
                        {model ? modelDisplayName(model) : memberID}
                      </Text>
                      {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                    </View>
                    <View style={styles.reorder}>
                      <Pressable
                        accessibilityLabel="上移模型"
                        disabled={index === 0}
                        onPress={() => moveMember(index, -1)}
                        style={styles.iconButton}
                      >
                        <Feather color={index === 0 ? palette.ink4 : palette.ink1} name="arrow-up" size={15} />
                      </Pressable>
                      <Pressable
                        accessibilityLabel="下移模型"
                        disabled={index === members.length - 1}
                        onPress={() => moveMember(index, 1)}
                        style={styles.iconButton}
                      >
                        <Feather color={index === members.length - 1 ? palette.ink4 : palette.ink1} name="arrow-down" size={15} />
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`移除模型 ${labelForModelID(memberID)}`}
                        onPress={() => toggleMember(memberID)}
                        style={styles.iconButton}
                      >
                        <Feather color={palette.err} name="x" size={15} />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text style={styles.note}>请从下方候选模型中勾选至少一个成员。</Text>
          )}

          {enabledModels.length > candidatePreviewLimit ? (
            <View style={styles.searchBox}>
              <Feather color={palette.ink3} name="search" size={15} />
              <TextInput
                accessibilityLabel="搜索候选模型"
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setModelSearch}
                placeholder="搜索候选模型名称、配置 ID 或域名…"
                placeholderTextColor={palette.ink3}
                style={styles.searchInput}
                value={modelSearch}
              />
              {modelSearch ? (
                <Pressable accessibilityLabel="清空候选模型搜索" hitSlop={8} onPress={() => setModelSearch("")}>
                  <Feather color={palette.ink3} name="x" size={14} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {filteredCandidates.length === 0 ? (
            <Text style={styles.note}>没有匹配的候选模型。</Text>
          ) : (
            <View style={styles.memberList}>
              {visibleCandidates.map((model) => {
                const index = members.indexOf(model.id);
                const selected = index >= 0;
                const sub = subForModel(model);
                return (
                  <Pressable
                    key={model.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    onPress={() => toggleMember(model.id)}
                    style={[styles.memberRow, selected && styles.memberRowSelected]}
                  >
                    <Feather
                      color={selected ? palette.brandLight : palette.ink3}
                      name={selected ? "check-square" : "square"}
                      size={17}
                    />
                    <View style={styles.memberTextWrap}>
                      <Text numberOfLines={1} style={[styles.memberName, selected && styles.memberNameSelected]}>
                        {modelDisplayName(model)}
                      </Text>
                      {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                    </View>
                    {selected ? <Text style={styles.order}>{index + 1}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          )}

          {!modelSearch.trim() && filteredCandidates.length > candidatePreviewLimit ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAllCandidates((value) => !value)}
              style={styles.expandBtn}
            >
              <Text style={styles.expandBtnText}>
                {showAllCandidates
                  ? "收起候选列表"
                  : `展开全部 ${filteredCandidates.length} 个候选模型`}
              </Text>
              <Feather
                color={palette.brandLight}
                name={showAllCandidates ? "chevron-up" : "chevron-down"}
                size={15}
              />
            </Pressable>
          ) : null}
        </View>

        {/* 3. 选模策略（3 等分单行） */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>选模策略</Text>
          <View style={styles.segmentRow}>
            {(["per_turn_fixed", "session_preferred", "staged"] as const).map((item) => {
              const active = strategy === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  onPress={() => setStrategy(item)}
                  style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                >
                  <Text numberOfLines={1} style={[styles.segmentText, active && styles.segmentTextActive]}>
                    {strategyLabel[item]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.note}>
            {strategy === "per_turn_fixed"
              ? "每轮从首选成员开始，本轮 ReAct 持续使用当前成员。"
              : strategy === "session_preferred"
                ? "新一轮优先复用本组最近成功的成员，未命中时按列表首选。"
                : "自动计划与恢复规划使用 Planner；计划步骤使用 Executor。每个角色可有独立备用顺序。"}
          </Text>

          {strategy === "staged" ? (
            members.length === 0 ? (
              <Text style={styles.note}>请先在上方选择成员模型，再指定 Planner 与 Executor 首选。</Text>
            ) : (
              <View style={styles.roleStack}>
                {([
                  {
                    key: "planner" as const,
                    title: "Planner",
                    selected: plannerModelID,
                    setSelected: setPlannerModelID,
                    backups: plannerFallbacks,
                    setBackups: setPlannerFallbacks,
                  },
                  {
                    key: "executor" as const,
                    title: "Executor",
                    selected: executorModelID,
                    setSelected: setExecutorModelID,
                    backups: executorFallbacks,
                    setBackups: setExecutorFallbacks,
                  },
                ]).map((role) => (
                  <View key={role.key} style={styles.roleCard}>
                    <Text style={styles.label}>{role.title} 首选模型</Text>
                    {members.map((memberID) => {
                      const model = modelByID.get(memberID);
                      const sub = subForModel(model);
                      const active = role.selected === memberID;
                      return (
                        <Pressable
                          key={memberID}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: active }}
                          onPress={() => role.setSelected(memberID)}
                          style={[styles.memberPick, active && styles.memberPickSelected]}
                        >
                          <Feather
                            color={active ? palette.brandLight : palette.ink3}
                            name={active ? "check-circle" : "circle"}
                            size={16}
                          />
                          <View style={styles.memberTextWrap}>
                            <Text numberOfLines={1} style={[styles.body, active && styles.memberNameSelected]}>
                              {model ? modelDisplayName(model) : memberID}
                            </Text>
                            {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                          </View>
                        </Pressable>
                      );
                    })}
                    <Text style={styles.label}>{role.title} 备用顺序</Text>
                    {members.filter((memberID) => memberID !== role.selected).map((memberID) => {
                      const selected = role.backups.includes(memberID);
                      const model = modelByID.get(memberID);
                      const sub = subForModel(model);
                      return (
                        <Pressable
                          key={memberID}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                          onPress={() => role.setBackups((current) => selected ? current.filter((item) => item !== memberID) : [...current, memberID])}
                          style={[styles.memberPick, selected && styles.memberPickSelected]}
                        >
                          <Feather
                            color={selected ? palette.brandLight : palette.ink3}
                            name={selected ? "check-square" : "square"}
                            size={16}
                          />
                          <View style={styles.memberTextWrap}>
                            <Text numberOfLines={1} style={[styles.body, selected && styles.memberNameSelected]}>
                              {model ? modelDisplayName(model) : memberID}
                            </Text>
                            {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                          </View>
                          {selected ? (
                            <View style={styles.reorder}>
                              <Text style={styles.order}>{role.backups.indexOf(memberID) + 1}</Text>
                              <Pressable
                                accessibilityLabel={`上移${role.title}备用模型`}
                                disabled={role.backups.indexOf(memberID) === 0}
                                onPress={() => moveBackup(role.backups, role.setBackups, role.backups.indexOf(memberID), -1)}
                                style={styles.iconButton}
                              >
                                <Feather color={role.backups.indexOf(memberID) === 0 ? palette.ink4 : palette.ink1} name="arrow-up" size={14} />
                              </Pressable>
                              <Pressable
                                accessibilityLabel={`下移${role.title}备用模型`}
                                disabled={role.backups.indexOf(memberID) === role.backups.length - 1}
                                onPress={() => moveBackup(role.backups, role.setBackups, role.backups.indexOf(memberID), 1)}
                                style={styles.iconButton}
                              >
                                <Feather color={role.backups.indexOf(memberID) === role.backups.length - 1 ? palette.ink4 : palette.ink1} name="arrow-down" size={14} />
                              </Pressable>
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            )
          ) : null}
        </View>

        {/* 4. 意图分组（默认折叠，展开后使用等宽单列模型列表） */}
        <View style={styles.sectionCard}>
          <Pressable
            accessibilityRole="button"
            aria-expanded={intentExpanded}
            onPress={() => setIntentExpanded((value) => !value)}
            style={styles.collapseHeader}
          >
            <View style={styles.collapseLead}>
              <Text style={styles.sectionTitle}>意图分组（可选）</Text>
              <Text numberOfLines={1} style={styles.note}>{intentSummaryText}</Text>
            </View>
            <Feather color={palette.ink2} name={intentExpanded ? "chevron-up" : "chevron-down"} size={18} />
          </Pressable>

          {intentExpanded ? (
            <View style={styles.collapseBody}>
              <Text style={styles.note}>仅在规则需要判断意图时，使用此模型进行一次独立分类；分类不运行工具。</Text>
              <View style={styles.memberList}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: !intentModelID }}
                  onPress={() => setIntentModelID("")}
                  style={[styles.memberRow, !intentModelID && styles.memberRowSelected]}
                >
                  <Feather color={!intentModelID ? palette.brandLight : palette.ink3} name={!intentModelID ? "check-circle" : "circle"} size={16} />
                  <Text style={[styles.memberName, !intentModelID && styles.memberNameSelected]}>关闭分类</Text>
                </Pressable>
                {enabledModels.length > candidatePreviewLimit ? (
                  <View style={styles.searchBox}>
                    <Feather color={palette.ink3} name="search" size={15} />
                    <TextInput
                      accessibilityLabel="搜索意图分类模型"
                      autoCapitalize="none"
                      autoCorrect={false}
                      onChangeText={setIntentModelSearch}
                      placeholder="搜索分类模型名称或配置 ID…"
                      placeholderTextColor={palette.ink3}
                      style={styles.searchInput}
                      value={intentModelSearch}
                    />
                    {intentModelSearch ? (
                      <Pressable accessibilityLabel="清空分类模型搜索" hitSlop={8} onPress={() => setIntentModelSearch("")}>
                        <Feather color={palette.ink3} name="x" size={14} />
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                {filteredIntentModels.map((model) => {
                  const active = intentModelID === model.id;
                  const sub = subForModel(model);
                  return (
                    <Pressable
                      key={`intent-${model.id}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => setIntentModelID(model.id)}
                      style={[styles.memberRow, active && styles.memberRowSelected]}
                    >
                      <Feather color={active ? palette.brandLight : palette.ink3} name={active ? "check-circle" : "circle"} size={16} />
                      <View style={styles.memberTextWrap}>
                        <Text numberOfLines={1} style={[styles.memberName, active && styles.memberNameSelected]}>
                          {modelDisplayName(model)}
                        </Text>
                        {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              {intentModelID ? (
                <View style={styles.collapseBody}>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.fieldLabel}>置信度阈值 (0 - 1)</Text>
                    <TextInput
                      accessibilityLabel="意图置信度阈值"
                      keyboardType="decimal-pad"
                      onChangeText={setIntentConfidence}
                      placeholder="例如 0.65"
                      placeholderTextColor={palette.ink3}
                      style={styles.input}
                      value={intentConfidence}
                    />
                  </View>
                  <Text style={styles.label}>意图类别</Text>
                  {intentGroups.map((intent) => (
                    <View key={intent.id} style={styles.groupHeader}>
                      <View style={styles.flex}>
                        <Text style={styles.body}>{intent.name} · {intent.id}</Text>
                        {intent.description ? <Text style={styles.note}>{intent.description}</Text> : null}
                      </View>
                      <Pressable
                        accessibilityLabel={`删除意图类别 ${intent.name}`}
                        onPress={() => {
                          setIntentGroups((current) => current.filter((item) => item.id !== intent.id));
                          setRules((current) => current.filter((rule) => !rule.conditions.some((condition) => condition.type === "intent_group" && condition.value === intent.id)));
                        }}
                        style={styles.iconButton}
                      >
                        <Feather color={palette.err} name="x" size={16} />
                      </Pressable>
                    </View>
                  ))}
                  <TextInput
                    accessibilityLabel="意图 ID"
                    autoCapitalize="none"
                    onChangeText={setIntentIDDraft}
                    placeholder="意图 ID，例如 tests"
                    placeholderTextColor={palette.ink3}
                    style={styles.input}
                    value={intentIDDraft}
                  />
                  <TextInput
                    accessibilityLabel="意图名称"
                    onChangeText={setIntentNameDraft}
                    placeholder="意图名称，例如 编写测试"
                    placeholderTextColor={palette.ink3}
                    style={styles.input}
                    value={intentNameDraft}
                  />
                  <TextInput
                    accessibilityLabel="意图描述和示例"
                    onChangeText={setIntentDescriptionDraft}
                    placeholder="简短描述或示例"
                    placeholderTextColor={palette.ink3}
                    style={styles.input}
                    value={intentDescriptionDraft}
                  />
                  <Pressable
                    disabled={!intentIDDraft.trim() || !intentNameDraft.trim()}
                    onPress={addIntentGroup}
                    style={[styles.secondary, (!intentIDDraft.trim() || !intentNameDraft.trim()) && styles.disabled]}
                  >
                    <Text style={styles.actionText}>添加意图类别</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* 5. 路由规则（默认折叠） */}
        <View style={styles.sectionCard}>
          <Pressable
            accessibilityRole="button"
            aria-expanded={rulesExpanded}
            onPress={() => setRulesExpanded((value) => !value)}
            style={styles.collapseHeader}
          >
            <View style={styles.collapseLead}>
              <Text style={styles.sectionTitle}>路由规则（可选）</Text>
              <Text style={styles.note}>{rules.length > 0 ? `${rules.length} 条规则（按优先级顺序）` : "暂无规则"}</Text>
            </View>
            <Feather color={palette.ink2} name={rulesExpanded ? "chevron-up" : "chevron-down"} size={18} />
          </Pressable>

          {rulesExpanded ? (
            <View style={styles.collapseBody}>
              <Text style={styles.note}>条件仅从当前请求、会话模式和单次意图分类求值。无条件规则无效。</Text>
              {rules.map((rule, index) => (
                <View key={rule.id} style={styles.groupHeader}>
                  <View style={styles.flex}>
                    <Text style={styles.body}>
                      {index + 1}. {rule.name} → {labelForModelID(rule.target_model_id)}
                    </Text>
                    <Text style={styles.note}>
                      {rule.match_mode === "all" ? "满足全部" : "满足任一"} · {rule.conditions.map((condition) => `${condition.type}: ${condition.value}`).join("; ")}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel={`删除路由规则 ${rule.name}`}
                    onPress={() => setRules((current) => current.filter((item) => item.id !== rule.id))}
                    style={styles.iconButton}
                  >
                    <Feather color={palette.err} name="x" size={16} />
                  </Pressable>
                </View>
              ))}
              <TextInput
                accessibilityLabel="规则名称"
                onChangeText={setRuleNameDraft}
                placeholder="规则名称，例如 带图请求"
                placeholderTextColor={palette.ink3}
                style={styles.input}
                value={ruleNameDraft}
              />
              <Text style={styles.label}>目标模型</Text>
              {members.length === 0 ? (
                <Text style={styles.note}>请先在「成员与顺序」中选择成员模型。</Text>
              ) : (
                <View style={styles.memberList}>
                  {members.map((memberID) => {
                    const model = modelByID.get(memberID);
                    const sub = subForModel(model);
                    const selected = ruleTargetModelID === memberID;
                    return (
                      <Pressable
                        key={`rule-target-${memberID}`}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        onPress={() => setRuleTargetModelID(memberID)}
                        style={[styles.memberRow, selected && styles.memberRowSelected]}
                      >
                        <Feather color={selected ? palette.brandLight : palette.ink3} name={selected ? "check-circle" : "circle"} size={16} />
                        <View style={styles.memberTextWrap}>
                          <Text numberOfLines={1} style={[styles.memberName, selected && styles.memberNameSelected]}>
                            {model ? modelDisplayName(model) : memberID}
                          </Text>
                          {sub ? <Text numberOfLines={1} style={styles.memberSub}>{sub}</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <Text style={styles.label}>条件匹配</Text>
              <View style={styles.segmentRow}>
                {(["all", "any"] as const).map((mode) => {
                  const active = ruleMatchMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => setRuleMatchMode(mode)}
                      style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    >
                      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                        {mode === "all" ? "满足全部" : "满足任一"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.label}>条件类型</Text>
              <View style={styles.gridTwo}>
                {ruleConditionOptions.map(([type, label]) => {
                  const active = ruleConditionType === type;
                  return (
                    <Pressable
                      key={type}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => {
                        setRuleConditionType(type);
                        setRuleConditionValue(
                          type === "image"
                            ? "true"
                            : type === "agent_mode"
                              ? "chat"
                              : type === "intent_group"
                                ? (intentGroups[0]?.id || "")
                                : "1000",
                        );
                      }}
                      style={[styles.gridTwoItem, active && styles.segmentBtnActive]}
                    >
                      <Text numberOfLines={1} style={[styles.segmentText, active && styles.segmentTextActive]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {ruleConditionType === "image" || ruleConditionType === "agent_mode" || ruleConditionType === "intent_group" ? (
                <View style={styles.segmentRow}>
                  {(ruleConditionType === "image"
                    ? [["true", "带图片"], ["false", "无图片"]]
                    : ruleConditionType === "agent_mode"
                      ? [["chat", "Chat"], ["plan", "Plan"]]
                      : intentGroups.map((intent) => [intent.id, intent.name])
                  ).map(([value, label]) => {
                    const active = ruleConditionValue === value;
                    return (
                      <Pressable
                        key={value}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: active }}
                        onPress={() => setRuleConditionValue(value)}
                        style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                      >
                        <Text numberOfLines={1} style={[styles.segmentText, active && styles.segmentTextActive]}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <TextInput
                  accessibilityLabel="输入 Token 阈值"
                  keyboardType="number-pad"
                  onChangeText={setRuleConditionValue}
                  placeholder="输入 Token 阈值"
                  placeholderTextColor={palette.ink3}
                  style={styles.input}
                  value={ruleConditionValue}
                />
              )}
              {ruleConditionType === "intent_group" && !intentModelID ? (
                <Text style={styles.error}>意图规则需要启用意图分类模型。</Text>
              ) : null}
              <Pressable
                disabled={
                  !ruleNameDraft.trim() ||
                  members.length === 0 ||
                  (ruleConditionType === "intent_group" && (!intentModelID || !ruleConditionValue))
                }
                onPress={addRule}
                style={[
                  styles.secondary,
                  (!ruleNameDraft.trim() ||
                    members.length === 0 ||
                    (ruleConditionType === "intent_group" && (!intentModelID || !ruleConditionValue))) &&
                    styles.disabled,
                ]}
              >
                <Text style={styles.actionText}>添加规则</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* 6. 运行开关 */}
        <View style={styles.sectionCard}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: fallbackEnabled }}
            onPress={() => setFallbackEnabled((value) => !value)}
            style={styles.checkRow}
          >
            <Feather color={fallbackEnabled ? palette.brandLight : palette.ink3} name={fallbackEnabled ? "check-square" : "square"} size={17} />
            <Text style={styles.body}>模型请求未输出内容时，允许切到下一个合格成员重试</Text>
          </Pressable>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: enabled }}
            onPress={() => setEnabled((value) => !value)}
            style={styles.checkRow}
          >
            <Feather color={enabled ? palette.brandLight : palette.ink3} name={enabled ? "check-square" : "square"} size={17} />
            <Text style={styles.body}>启用此路由组</Text>
          </Pressable>
        </View>
      </ResponsiveFormModal>
    </View>
  );
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    root: { gap: 10 },
    intro: { gap: 4, paddingBottom: 2 },
    introHeader: { alignItems: "center", flexDirection: "row", gap: 8, justifyContent: "space-between" },
    card: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.lg,
      borderWidth: 1,
      gap: 10,
      padding: 14,
    },
    sectionCard: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.lg,
      borderWidth: 1,
      gap: 10,
      padding: 12,
    },
    sectionHeadRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
    sectionTitle: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
    sectionCount: { color: palette.brandLight, fontSize: font.caption, fontWeight: weight.semibold },
    title: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
    groupHeader: { alignItems: "center", flexDirection: "row", gap: 6 },
    flex: { flex: 1, minWidth: 0 },
    groupName: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
    note: { color: palette.ink3, fontSize: font.caption, lineHeight: 18 },
    body: { color: palette.ink1, flex: 1, fontSize: font.label },
    memberSummary: { color: palette.ink2, fontSize: font.caption, lineHeight: 19 },
    fieldGroup: { gap: 5 },
    fieldLabel: { color: palette.ink2, fontSize: font.caption, fontWeight: weight.semibold },
    input: {
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md,
      borderWidth: 1,
      color: palette.ink1,
      minHeight: 42,
      paddingHorizontal: 11,
    },
    inputDisabled: { opacity: 0.65 },
    label: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold, marginTop: 2 },
    selectedStack: { gap: 6 },
    memberList: { gap: 6 },
    memberRow: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: "row",
      gap: 9,
      minHeight: 48,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    memberRowSelected: {
      backgroundColor: palette.brandWash,
      borderColor: palette.brandDeep,
    },
    memberTextWrap: { flex: 1, gap: 1, minWidth: 0 },
    memberName: { color: palette.ink1, fontSize: font.body },
    memberNameSelected: { color: palette.ink1, fontWeight: weight.semibold },
    memberSub: { color: palette.ink3, fontSize: font.caption - 0.5 },
    memberPick: {
      alignItems: "center",
      borderRadius: radius.sm,
      flexDirection: "row",
      gap: 9,
      minHeight: 44,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    memberPickSelected: { backgroundColor: palette.brandWash },
    order: {
      backgroundColor: palette.brandWashStrong,
      borderRadius: radius.pill,
      color: palette.brandLight,
      fontSize: font.caption,
      fontWeight: weight.semibold,
      minWidth: 22,
      overflow: "hidden",
      paddingHorizontal: 6,
      paddingVertical: 2,
      textAlign: "center",
    },
    reorder: { alignItems: "center", flexDirection: "row", flexShrink: 0 },
    iconButton: {
      alignItems: "center",
      borderRadius: radius.sm,
      justifyContent: "center",
      minHeight: 32,
      minWidth: 32,
    },
    searchBox: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      minHeight: 40,
      paddingHorizontal: 11,
    },
    searchInput: { color: palette.ink1, flex: 1, fontSize: font.label, paddingVertical: 6 },
    expandBtn: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      justifyContent: "center",
      minHeight: 38,
      paddingHorizontal: 12,
    },
    expandBtnText: { color: palette.brandLight, fontSize: font.caption, fontWeight: weight.semibold },
    segmentRow: { flexDirection: "row", gap: 8 },
    segmentBtn: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 40,
      minWidth: 0,
      paddingHorizontal: 8,
    },
    segmentBtnActive: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep },
    segmentText: { color: palette.ink2, fontSize: font.label, textAlign: "center" },
    segmentTextActive: { color: palette.brandLight, fontWeight: weight.semibold },
    gridTwo: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    gridTwoItem: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flexBasis: "48%",
      flexGrow: 1,
      justifyContent: "center",
      minHeight: 38,
      paddingHorizontal: 8,
    },
    collapseHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      minHeight: 36,
    },
    collapseLead: { flex: 1, gap: 2, minWidth: 0 },
    collapseBody: { borderTopColor: palette.hairline, borderTopWidth: 1, gap: 8, paddingTop: 10 },
    roleStack: { gap: 8 },
    roleCard: {
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 5,
      padding: 10,
    },
    checkRow: { alignItems: "center", flexDirection: "row", gap: 9, minHeight: 36 },
    bannerRow: {
      alignItems: "center",
      backgroundColor: palette.warnWash,
      borderColor: palette.warn,
      borderRadius: radius.sm,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    bannerText: { color: palette.ink1, flex: 1, fontSize: font.caption },
    error: { color: palette.err, fontSize: font.caption },
    primary: {
      alignItems: "center",
      backgroundColor: palette.brand,
      borderRadius: radius.md,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 14,
    },
    secondary: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 14,
    },
    actionText: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold },
    disabled: { opacity: 0.45 },
  });

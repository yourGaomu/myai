import { useMemo, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import { ButtonContent } from "../common/ButtonContent";
import { font, radius, weight } from "../../constants/theme";
import type { ModelRouteGroup, ModelRouteIntentGroup, ModelRouteRule, ModelRouteRuleCondition, ModelSummary } from "../../protocol";
import { useMobileScrollShell } from "../../screens/MobileScreenShell";
import { useAppTheme, useThemedStyles } from "../../theme/ThemeProvider";

type Props = {
  connected: boolean;
  groups: ModelRouteGroup[];
  models: ModelSummary[];
  pending: boolean;
  onSave: (group: ModelRouteGroup) => void;
  onDelete: (id: string) => void;
};

const strategyLabel: Record<ModelRouteGroup["strategy"], string> = {
  per_turn_fixed: "每轮固定",
  session_preferred: "会话优先",
  staged: "分阶段",
};

export function ModelRouteGroupsSection({ connected, groups, models, pending, onSave, onDelete }: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const { scrollToTop } = useMobileScrollShell();
  const concreteModels = useMemo(() => models.filter((model) => !model.is_route_group), [models]);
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

  const reset = () => {
    setFormOpen(false);
    setEditingID(""); setID(""); setName(""); setMembers([]);
    setStrategy("per_turn_fixed"); setFallbackEnabled(true); setEnabled(true);
    setPlannerModelID(""); setPlannerFallbacks([]); setExecutorModelID(""); setExecutorFallbacks([]);
    setIntentModelID(""); setIntentConfidence("0.65"); setIntentGroups([]);
    setIntentIDDraft(""); setIntentNameDraft(""); setIntentDescriptionDraft(""); setRules([]);
    setRuleNameDraft(""); setRuleTargetModelID(""); setRuleMatchMode("all");
    setRuleConditionType("image"); setRuleConditionValue("true");
  };
  const edit = (group: ModelRouteGroup) => {
    setFormOpen(true);
    setEditingID(group.id); setID(group.id); setName(group.name);
    setMembers([...group.members]); setStrategy(group.strategy);
    setFallbackEnabled(group.fallback_enabled); setEnabled(group.enabled);
    setPlannerModelID(group.planner_model_id || ""); setPlannerFallbacks([...(group.planner_fallbacks || [])]);
    setExecutorModelID(group.executor_model_id || ""); setExecutorFallbacks([...(group.executor_fallbacks || [])]);
    setIntentModelID(group.intent_model_id || ""); setIntentConfidence(String(group.intent_confidence ?? 0.65));
    setIntentGroups([...(group.intent_groups || [])]); setRules([...(group.rules || [])]);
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
  const moveBackup = (values: string[], setValues: (next: string[] | ((current: string[]) => string[])) => void, index: number, offset: -1 | 1) => {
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
    onSave({ id: cleanID, name: cleanName, members: [...members], strategy, fallback_enabled: fallbackEnabled, enabled,
      ...(strategy === "staged" ? { planner_model_id: plannerModelID, planner_fallbacks: plannerFallbacks, executor_model_id: executorModelID, executor_fallbacks: executorFallbacks } : {}),
      intent_model_id: intentModelID,
      intent_confidence: Number(intentConfidence) || 0.65,
      intent_groups: intentGroups,
      rules,
    });
    reset();
  };
  const validRoleModels = strategy !== "staged" || Boolean(plannerModelID && executorModelID);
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
      id: `rule-${Date.now()}`, name: ruleNameDraft.trim(), priority: rules.length,
      match_mode: ruleMatchMode, target_model_id: target, conditions: [condition],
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
      { text: "取消", style: "cancel" }, { text: "删除", style: "destructive", onPress: run },
    ]);
  };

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
              <Text style={styles.note}>{strategyLabel[group.strategy]} · {group.members.length} 个成员 · {group.fallback_enabled ? "允许备用切换" : "关闭备用切换"}</Text>
            </View>
            <Pressable accessibilityLabel={`编辑路由组 ${group.name}`} disabled={pending} onPress={() => edit(group)} style={styles.iconButton}>
              <Feather color={palette.ink2} name="edit-2" size={16} />
            </Pressable>
            <Pressable accessibilityLabel={`删除路由组 ${group.name}`} disabled={pending} onPress={() => remove(group)} style={styles.iconButton}>
              <Feather color={palette.err} name="trash-2" size={16} />
            </Pressable>
          </View>
          <Text style={styles.memberSummary}>{group.members.map((memberID, index) => `${index + 1}. ${concreteModels.find((model) => model.id === memberID)?.name || memberID}`).join("  →  ")}</Text>
        </View>
      ))}
      {formOpen ? <View style={styles.card}>
        <Text style={styles.title}>{editingID ? "编辑路由组" : "新建路由组"}</Text>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>路由组 ID</Text>
          <TextInput accessibilityLabel="路由组 ID" autoCapitalize="none" autoCorrect={false} editable={!editingID} onChangeText={setID} placeholder="例如 coding" placeholderTextColor={palette.ink3} style={styles.input} value={id} />
        </View>
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>路由组名称</Text>
          <TextInput accessibilityLabel="路由组名称" onChangeText={setName} placeholder="例如 日常开发" placeholderTextColor={palette.ink3} style={styles.input} value={name} />
        </View>
        <Text style={styles.label}>成员顺序</Text>
        {concreteModels.filter((model) => model.enabled !== false).map((model) => {
          const index = members.indexOf(model.id);
          const selected = index >= 0;
          return (
            <View key={model.id} style={[styles.memberRow, selected && styles.memberRowSelected]}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => toggleMember(model.id)} style={styles.memberPick}>
                <Feather color={selected ? palette.brandLight : palette.ink3} name={selected ? "check-square" : "square"} size={17} />
                <Text numberOfLines={1} style={[styles.memberName, selected && styles.memberNameSelected]}>{model.name || model.model_name || model.id}</Text>
                {selected ? <Text style={styles.order}>{index + 1}</Text> : null}
              </Pressable>
              {selected ? (
                <View style={styles.reorder}>
                  <Pressable accessibilityLabel="上移模型" disabled={index === 0} onPress={() => moveMember(index, -1)} style={styles.iconButton}><Feather color={index === 0 ? palette.ink4 : palette.ink1} name="arrow-up" size={15} /></Pressable>
                  <Pressable accessibilityLabel="下移模型" disabled={index === members.length - 1} onPress={() => moveMember(index, 1)} style={styles.iconButton}><Feather color={index === members.length - 1 ? palette.ink4 : palette.ink1} name="arrow-down" size={15} /></Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
        <Text style={styles.label}>选模策略</Text>
        <View style={styles.options}>
          {(["per_turn_fixed", "session_preferred", "staged"] as const).map((item) => (
            <Pressable key={item} accessibilityRole="radio" accessibilityState={{ checked: strategy === item }} onPress={() => setStrategy(item)} style={[styles.option, strategy === item && styles.optionActive]}>
              <Text style={[styles.optionText, strategy === item && styles.optionTextActive]}>{strategyLabel[item]}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.note}>{strategy === "per_turn_fixed" ? "每轮从首选成员开始，本轮 ReAct 持续使用当前成员。" : strategy === "session_preferred" ? "新一轮优先复用本组最近成功的成员，未命中时按列表首选。" : "自动计划与恢复规划使用 Planner；计划步骤使用 Executor。每个角色可有独立备用顺序。"}</Text>
        {strategy === "staged" ? (
          <View style={styles.roleStack}>
            {([
              { key: "planner" as const, title: "Planner", selected: plannerModelID, setSelected: setPlannerModelID, backups: plannerFallbacks, setBackups: setPlannerFallbacks },
              { key: "executor" as const, title: "Executor", selected: executorModelID, setSelected: setExecutorModelID, backups: executorFallbacks, setBackups: setExecutorFallbacks },
            ]).map((role) => (
              <View key={role.key} style={styles.roleCard}>
                <Text style={styles.label}>{role.title} 首选模型</Text>
                {members.map((memberID) => {
                  const model = concreteModels.find((item) => item.id === memberID);
                  return (
                    <Pressable key={memberID} accessibilityRole="radio" accessibilityState={{ checked: role.selected === memberID }} onPress={() => role.setSelected(memberID)} style={[styles.memberPick, role.selected === memberID && styles.memberPickSelected]}>
                      <Feather color={role.selected === memberID ? palette.brandLight : palette.ink3} name={role.selected === memberID ? "check-circle" : "circle"} size={16} />
                      <Text style={[styles.body, role.selected === memberID && styles.memberNameSelected]}>{model?.name || model?.model_name || memberID}</Text>
                    </Pressable>
                  );
                })}
                <Text style={styles.label}>{role.title} 备用顺序</Text>
                {members.filter((memberID) => memberID !== role.selected).map((memberID) => {
                  const selected = role.backups.includes(memberID);
                  const model = concreteModels.find((item) => item.id === memberID);
                  return (
                    <Pressable key={memberID} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => role.setBackups((current) => selected ? current.filter((item) => item !== memberID) : [...current, memberID])} style={[styles.memberPick, selected && styles.memberPickSelected]}>
                      <Feather color={selected ? palette.brandLight : palette.ink3} name={selected ? "check-square" : "square"} size={16} />
                      <Text style={[styles.body, selected && styles.memberNameSelected]}>{model?.name || model?.model_name || memberID}</Text>
                      {selected ? (
                        <View style={styles.reorder}>
                          <Text style={styles.order}>{role.backups.indexOf(memberID) + 1}</Text>
                          <Pressable accessibilityLabel={`上移${role.title}备用模型`} disabled={role.backups.indexOf(memberID) === 0} onPress={() => moveBackup(role.backups, role.setBackups, role.backups.indexOf(memberID), -1)} style={styles.iconButton}>
                            <Feather color={role.backups.indexOf(memberID) === 0 ? palette.ink4 : palette.ink1} name="arrow-up" size={14} />
                          </Pressable>
                          <Pressable accessibilityLabel={`下移${role.title}备用模型`} disabled={role.backups.indexOf(memberID) === role.backups.length - 1} onPress={() => moveBackup(role.backups, role.setBackups, role.backups.indexOf(memberID), 1)} style={styles.iconButton}>
                            <Feather color={role.backups.indexOf(memberID) === role.backups.length - 1 ? palette.ink4 : palette.ink1} name="arrow-down" size={14} />
                          </Pressable>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
                {role.backups.length > 0 ? <Text style={styles.note}>可用右侧箭头调整备用顺序。</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
        <View style={styles.roleCard}>
          <Text style={styles.label}>意图分组（可选）</Text>
          <Text style={styles.note}>仅在规则需要判断意图时，使用此模型进行一次独立分类；分类不运行工具。</Text>
          <View style={styles.options}>
            <Pressable accessibilityRole="radio" accessibilityState={{ checked: !intentModelID }} onPress={() => setIntentModelID("")} style={[styles.option, !intentModelID && styles.optionActive]}>
              <Text style={[styles.optionText, !intentModelID && styles.optionTextActive]}>关闭分类</Text>
            </Pressable>
            {concreteModels.filter((model) => model.enabled !== false).map((model) => (
              <Pressable key={model.id} accessibilityRole="radio" accessibilityState={{ checked: intentModelID === model.id }} onPress={() => setIntentModelID(model.id)} style={[styles.option, intentModelID === model.id && styles.optionActive]}>
                <Text numberOfLines={1} style={[styles.optionText, intentModelID === model.id && styles.optionTextActive]}>{model.name || model.model_name || model.id}</Text>
              </Pressable>
            ))}
          </View>
          {intentModelID ? (
            <>
              <TextInput accessibilityLabel="意图置信度阈值" keyboardType="decimal-pad" onChangeText={setIntentConfidence} placeholder="置信度阈值 0 到 1" placeholderTextColor={palette.ink3} style={styles.input} value={intentConfidence} />
              <Text style={styles.label}>意图类别</Text>
              {intentGroups.map((intent) => (
                <View key={intent.id} style={styles.groupHeader}>
                  <View style={styles.flex}><Text style={styles.body}>{intent.name} · {intent.id}</Text>{intent.description ? <Text style={styles.note}>{intent.description}</Text> : null}</View>
                  <Pressable accessibilityLabel={`删除意图类别 ${intent.name}`} onPress={() => {
                    setIntentGroups((current) => current.filter((item) => item.id !== intent.id));
                    setRules((current) => current.filter((rule) => !rule.conditions.some((condition) => condition.type === "intent_group" && condition.value === intent.id)));
                  }} style={styles.iconButton}><Feather color={palette.err} name="x" size={16} /></Pressable>
                </View>
              ))}
              <TextInput accessibilityLabel="意图 ID" autoCapitalize="none" onChangeText={setIntentIDDraft} placeholder="意图 ID，例如 tests" placeholderTextColor={palette.ink3} style={styles.input} value={intentIDDraft} />
              <TextInput accessibilityLabel="意图名称" onChangeText={setIntentNameDraft} placeholder="意图名称，例如 编写测试" placeholderTextColor={palette.ink3} style={styles.input} value={intentNameDraft} />
              <TextInput accessibilityLabel="意图描述和示例" onChangeText={setIntentDescriptionDraft} placeholder="简短描述或示例" placeholderTextColor={palette.ink3} style={styles.input} value={intentDescriptionDraft} />
              <Pressable disabled={!intentIDDraft.trim() || !intentNameDraft.trim()} onPress={addIntentGroup} style={[styles.secondary, (!intentIDDraft.trim() || !intentNameDraft.trim()) && styles.disabled]}><Text style={styles.actionText}>添加意图类别</Text></Pressable>
            </>
          ) : null}
        </View>
        <View style={styles.roleCard}>
          <Text style={styles.label}>路由规则（按优先级顺序）</Text>
          <Text style={styles.note}>条件仅从当前请求、会话模式和单次意图分类求值。无条件规则无效。</Text>
          {rules.map((rule, index) => (
            <View key={rule.id} style={styles.groupHeader}>
              <View style={styles.flex}>
                <Text style={styles.body}>{index + 1}. {rule.name} → {concreteModels.find((model) => model.id === rule.target_model_id)?.name || rule.target_model_id}</Text>
                <Text style={styles.note}>{rule.match_mode === "all" ? "满足全部" : "满足任一"} · {rule.conditions.map((condition) => `${condition.type}: ${condition.value}`).join("; ")}</Text>
              </View>
              <Pressable accessibilityLabel={`删除路由规则 ${rule.name}`} onPress={() => setRules((current) => current.filter((item) => item.id !== rule.id))} style={styles.iconButton}><Feather color={palette.err} name="x" size={16} /></Pressable>
            </View>
          ))}
          <TextInput accessibilityLabel="规则名称" onChangeText={setRuleNameDraft} placeholder="规则名称，例如 带图请求" placeholderTextColor={palette.ink3} style={styles.input} value={ruleNameDraft} />
          <Text style={styles.label}>目标模型</Text>
          <View style={styles.options}>
            {members.map((memberID) => {
              const model = concreteModels.find((item) => item.id === memberID);
              const selected = ruleTargetModelID === memberID;
              return <Pressable key={memberID} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => setRuleTargetModelID(memberID)} style={[styles.option, selected && styles.optionActive]}><Text numberOfLines={1} style={[styles.optionText, selected && styles.optionTextActive]}>{model?.name || model?.model_name || memberID}</Text></Pressable>;
            })}
          </View>
          <Text style={styles.label}>条件匹配</Text>
          <View style={styles.options}>
            {(["all", "any"] as const).map((mode) => <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ checked: ruleMatchMode === mode }} onPress={() => setRuleMatchMode(mode)} style={[styles.option, ruleMatchMode === mode && styles.optionActive]}><Text style={[styles.optionText, ruleMatchMode === mode && styles.optionTextActive]}>{mode === "all" ? "满足全部" : "满足任一"}</Text></Pressable>)}
          </View>
          <Text style={styles.label}>条件类型</Text>
          <View style={styles.options}>
            {([
              ["image", "图片"], ["input_tokens_gte", "输入长度至少"], ["input_tokens_lte", "输入长度至多"], ["agent_mode", "Chat / Plan"], ["intent_group", "意图类别"],
            ] as const).map(([type, label]) => <Pressable key={type} accessibilityRole="radio" accessibilityState={{ checked: ruleConditionType === type }} onPress={() => { setRuleConditionType(type); setRuleConditionValue(type === "image" ? "true" : type === "agent_mode" ? "chat" : type === "intent_group" ? (intentGroups[0]?.id || "") : "1000"); }} style={[styles.option, ruleConditionType === type && styles.optionActive]}><Text style={[styles.optionText, ruleConditionType === type && styles.optionTextActive]}>{label}</Text></Pressable>)}
          </View>
          {ruleConditionType === "image" || ruleConditionType === "agent_mode" || ruleConditionType === "intent_group" ? (
            <View style={styles.options}>
              {(ruleConditionType === "image" ? [["true", "带图片"], ["false", "无图片"]] : ruleConditionType === "agent_mode" ? [["chat", "Chat"], ["plan", "Plan"]] : intentGroups.map((intent) => [intent.id, intent.name])).map(([value, label]) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: ruleConditionValue === value }} onPress={() => setRuleConditionValue(value)} style={[styles.option, ruleConditionValue === value && styles.optionActive]}><Text style={[styles.optionText, ruleConditionValue === value && styles.optionTextActive]}>{label}</Text></Pressable>)}
            </View>
          ) : <TextInput accessibilityLabel="输入 Token 阈值" keyboardType="number-pad" onChangeText={setRuleConditionValue} placeholder="输入 Token 阈值" placeholderTextColor={palette.ink3} style={styles.input} value={ruleConditionValue} />}
          {ruleConditionType === "intent_group" && !intentModelID ? <Text style={styles.error}>意图规则需要启用意图分类模型。</Text> : null}
          <Pressable disabled={!ruleNameDraft.trim() || !ruleTargetModelID && members.length === 0 || ruleConditionType === "intent_group" && (!intentModelID || !ruleConditionValue)} onPress={addRule} style={[styles.secondary, (!ruleNameDraft.trim() || !members.length || ruleConditionType === "intent_group" && (!intentModelID || !ruleConditionValue)) && styles.disabled]}><Text style={styles.actionText}>添加规则</Text></Pressable>
        </View>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: fallbackEnabled }} onPress={() => setFallbackEnabled((value) => !value)} style={styles.checkRow}>
          <Feather color={fallbackEnabled ? palette.brandLight : palette.ink3} name={fallbackEnabled ? "check-square" : "square"} size={17} />
          <Text style={styles.body}>模型请求未输出内容时，允许切到下一个合格成员重试</Text>
        </Pressable>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: enabled }} onPress={() => setEnabled((value) => !value)} style={styles.checkRow}>
          <Feather color={enabled ? palette.brandLight : palette.ink3} name={enabled ? "check-square" : "square"} size={17} />
          <Text style={styles.body}>启用此路由组</Text>
        </Pressable>
        {members.length === 0 ? <Text style={styles.error}>至少选择一个模型。</Text> : null}
        {!validRoleModels ? <Text style={styles.error}>分阶段策略需要分别指定 Planner 和 Executor 首选模型。</Text> : null}
        <View style={styles.actions}>
          {editingID ? <Pressable disabled={pending} onPress={collapseForm} style={styles.secondary}><Text style={styles.actionText}>取消</Text></Pressable> : null}
          <Pressable disabled={!connected || pending || !id.trim() || !name.trim() || members.length === 0 || !validRoleModels} onPress={save} style={[styles.primary, (!connected || pending || !id.trim() || !name.trim() || members.length === 0 || !validRoleModels) && styles.disabled]}>
            <ButtonContent color={palette.inkInverse} loading={pending} text={editingID ? "保存路由组" : "创建路由组"} />
          </Pressable>
        </View>
      </View> : null}
    </View>
  );
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  root: { gap: 10 },
  intro: { gap: 4, paddingBottom: 2 },
  card: { backgroundColor: palette.surface1, borderColor: palette.hairline, borderRadius: radius.lg, borderWidth: 1, gap: 10, padding: 14 },
  title: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
  groupHeader: { alignItems: "center", flexDirection: "row", gap: 6 },
  flex: { flex: 1, minWidth: 0 },
  groupName: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
  note: { color: palette.ink3, fontSize: font.caption, lineHeight: 18 },
  body: { color: palette.ink1, flex: 1, fontSize: font.label },
  memberSummary: { color: palette.ink2, fontSize: font.caption, lineHeight: 19 },
  fieldGroup: { gap: 5 },
  fieldLabel: { color: palette.ink2, fontSize: font.caption, fontWeight: weight.semibold },
  input: { backgroundColor: palette.well, borderColor: palette.hairlineStrong, borderRadius: radius.md, borderWidth: 1, color: palette.ink1, minHeight: 42, paddingHorizontal: 11 },
  label: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold, marginTop: 2 },
  memberRow: { alignItems: "center", borderColor: palette.hairline, borderRadius: radius.md, borderWidth: 1, flexDirection: "row", minHeight: 44, paddingHorizontal: 10 },
  memberRowSelected: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep },
  memberPick: { alignItems: "center", borderRadius: radius.sm, flex: 1, flexDirection: "row", gap: 9, minHeight: 40, paddingHorizontal: 2 },
  memberPickSelected: { backgroundColor: palette.brandWash, paddingHorizontal: 8 },
  memberName: { color: palette.ink1, flex: 1, fontSize: font.body, minWidth: 0 },
  memberNameSelected: { color: palette.ink1, fontWeight: weight.semibold },
  order: { backgroundColor: palette.brandWashStrong, borderRadius: radius.pill, color: palette.brandLight, fontSize: font.caption, fontWeight: weight.semibold, minWidth: 22, overflow: "hidden", paddingHorizontal: 6, paddingVertical: 2, textAlign: "center" },
  reorder: { flexDirection: "row" },
  iconButton: { alignItems: "center", borderRadius: radius.sm, justifyContent: "center", minHeight: 34, minWidth: 34 },
  introHeader: { alignItems: "center", flexDirection: "row", gap: 8, justifyContent: "space-between" },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: { backgroundColor: palette.well, borderColor: palette.hairline, borderRadius: radius.md, borderWidth: 1, flexGrow: 1, minWidth: 112, padding: 10 },
  optionActive: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep },
  optionText: { color: palette.ink2, fontSize: font.label, textAlign: "center" },
  optionTextActive: { color: palette.brandLight, fontWeight: weight.semibold },
  roleStack: { gap: 8 },
  roleCard: { backgroundColor: palette.well, borderColor: palette.hairline, borderRadius: radius.md, borderWidth: 1, gap: 5, padding: 10 },
  checkRow: { alignItems: "center", flexDirection: "row", gap: 9, minHeight: 36 },
  error: { color: palette.err, fontSize: font.caption },
  actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end", paddingTop: 4 },
  primary: { alignItems: "center", backgroundColor: palette.brand, borderRadius: radius.md, justifyContent: "center", minHeight: 42, paddingHorizontal: 14 },
  secondary: { alignItems: "center", backgroundColor: palette.well, borderRadius: radius.md, justifyContent: "center", minHeight: 42, paddingHorizontal: 14 },
  actionText: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold },
  disabled: { opacity: 0.45 },
});

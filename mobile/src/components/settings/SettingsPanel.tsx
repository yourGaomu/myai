import type { ComponentProps, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Updates from "expo-updates";

import { ButtonContent } from "../common/ButtonContent";
import { ResponsiveFormModal } from "../common/ResponsiveFormModal";
import { Segmented } from "../common/Segmented";
import { SettingsHome, type SettingsSection } from "./SettingsHome";
import { AppearanceSettings } from "./sections/AppearanceSettings";
import { MCPCatalogSection, type MCPCatalogControls } from "./sections/MCPCatalogSection";
import { MotionSettings } from "./sections/MotionSettings";
import { ImageModelSettingsSection } from "./ImageModelSettingsSection";
import { ModelRouteGroupsSection } from "./ModelRouteGroupsSection";
import { JevRawPayloadModal } from "./JevRawPayloadModal";
import {
  createEmptyModelForm,
  modelCapabilitiesForEditor,
  ThirdPartyModelFormModal,
  validateModelForm,
  type ModelFormDraft,
  type ModelFormErrorField,
  type ModelProtocol,
} from "./ThirdPartyModelFormModal";
import { SubagentPanel } from "../subagents/SubagentPanel";
import { PluginPanel } from "../plugins/PluginPanel";
import { mobileAndroidVersionCode, mobileAppVersion } from "../../constants/app";
import { accentOptions } from "../../constants/theme";
import { useMotion } from "../../hooks/useMotionConfig";
import { createPairingInvite, fetchClientAuthorizations, revokePairingAuthorization, type RelayAuthorizationInfo } from "../../services/pairing";
import { copyToClipboard } from "../../utils/clipboard";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { defaultIntentConfig, normalizeIntentStrategy } from "../../hooks/useIntentSettings";
import type {
  CompactInfo,
  ContextInfo,
  GenerationSettings,
  IntentConfigPayload,
  IntentConfigResultPayload,
  IntentConfigTestResultPayload,
  IntentStrategy,
  IntentTracePayload,
  ImageModelConfigAddPayload,
  ImageModelConfigTestPayload,
  ImageModelConfigUpdatePayload,
  ImageModelSummary,
  ModelCapabilities,
  ModelInputType,
  ModelRouteGroup,
  ModelSummary,
  PluginInfo,
  SessionGenerationPreferences,
  SessionSummary,
  SkillSummary,
  SubagentDefinition,
  SubagentTask,
  SubagentTaskEvent,
} from "../../protocol";
import type { PendingAction, SessionAgentMode, SessionPermissionMode } from "../../types/app";
import type { ButtonFeedback } from "../../types/ui";
import type { ModelConfigDraft } from "../../hooks/useSessionModelActions";
import { shortID } from "../../utils/ids";
import type { ModelDeleteFeedback } from "../../utils/modelDelete";
import { websocketURL } from "../../utils/relay";
import { imageModelSummaryValue, modelDisplayName, normalizePermission, permissionLabel } from "../../utils/session";
import { formatTokenCount } from "../../utils/tokenUsage";
import {
  buildAutoPlanOverviewItems,
  formatReadableBaseURL,
  formatReadableID,
  intentActionLabel,
  intentChoiceLabel,
  intentPlanStatusLabel,
  intentTraceErrorLabel,
  intentTraceStatusLabel,
  summarizeJevRequest,
  summarizeJevResponse,
} from "../../utils/intentTrace";
import { fontFamily, radius, weight } from "../../constants/theme";

function PairingAuthorizationID({ relayURL, userID, deviceID, clientToken, buttonFeedback }: {
  relayURL: string; userID: string; deviceID: string; clientToken: string; buttonFeedback: ButtonFeedback;
}) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  const [authorizationID, setAuthorizationID] = useState("");
  const [authorizations, setAuthorizations] = useState<RelayAuthorizationInfo[]>([]);
  const [invite, setInvite] = useState<{ bindCode: string; expiresAt: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function refresh() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    setMessage("");
    setLoading(true);
    try {
      const entries = await fetchClientAuthorizations({ relayURL, userID, deviceID, clientToken }, controller.signal);
      if (!controller.signal.aborted) {
        setAuthorizations(entries);
        const current = entries.find((entry) => entry.current);
        if (current) setAuthorizationID(current.id);
      }
    } catch {
      if (!controller.signal.aborted) setMessage("无法读取设备授权，请检查中继后重试。");
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
      setLoading(false);
    }
  }

  async function createInvite(role: "admin" | "device" = "device") {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setMessage("");
    try {
      const next = await createPairingInvite({ relayURL, userID, deviceID, clientToken }, controller.signal, role);
      if (!controller.signal.aborted) setInvite(next);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "生成配对码失败。");
    } finally {
      if (pending.current === controller) pending.current = null;
      setLoading(false);
    }
  }

  async function revoke(id: string) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setMessage("");
    try {
      await revokePairingAuthorization({ relayURL, userID, deviceID, clientToken }, id, controller.signal);
      if (!controller.signal.aborted) {
        const entries = await fetchClientAuthorizations({ relayURL, userID, deviceID, clientToken }, controller.signal);
        if (!controller.signal.aborted) setAuthorizations(entries);
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "撤销设备失败。");
    } finally {
      if (pending.current === controller) pending.current = null;
      setLoading(false);
    }
  }


  useEffect(() => { void refresh(); }, [relayURL, userID, deviceID, clientToken]);
  useEffect(() => {
    if (!invite) return;
    const timer = setInterval(() => {
      const nextNow = Date.now();
      setNow(nextNow);
      if (nextNow >= Date.parse(invite.expiresAt)) setInvite(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [invite]);

  const current = authorizations.find((entry) => entry.current);
  const isAdmin = current?.role === "admin";
  const remainingSeconds = invite ? Math.max(0, Math.ceil((Date.parse(invite.expiresAt) - now) / 1000)) : 0;

  return (
    <View style={styles.sectionStack}>
      <Text style={styles.settingTitle}>设备授权</Text>
      <Text style={styles.settingMeta}>本设备：{current?.role === "admin" ? "管理员" : current?.role === "device" ? "普通设备" : "读取中"}</Text>
      <Text style={styles.settingMeta}>授权 ID 用于电脑端开启本机的 MCP 信任审批，不会显示配对令牌。</Text>
      {!relayURL.startsWith("https://") ? <Text style={styles.settingMeta}>仅支持通过 HTTPS 管理设备授权。</Text> : (
        <>
          {authorizationID ? <Text selectable style={styles.settingMeta}>{authorizationID}</Text> : null}
          <View style={styles.rowCompact}>
            <Pressable accessibilityRole="button" disabled={loading} onPress={() => {
              if (!authorizationID) void refresh();
              else void copyToClipboard(authorizationID).then((copied) => setMessage(copied ? "授权 ID 已复制。" : "复制失败，可长按 ID 选择并复制。"));
            }} style={({ pressed }) => buttonFeedback([styles.secondaryButton, loading && styles.disabledButton], pressed)}>
              <ButtonContent color={palette.ink1} loading={loading} text={authorizationID ? "复制授权 ID" : "刷新设备"} />
            </Pressable>
            {isAdmin ? (
              <>
                <Pressable accessibilityRole="button" disabled={loading} onPress={() => void createInvite("device")} style={({ pressed }) => buttonFeedback([styles.secondaryButton, loading && styles.disabledButton], pressed)}>
                  <ButtonContent color={palette.ink1} loading={loading} text="添加设备" />
                </Pressable>
                <Pressable accessibilityRole="button" disabled={loading} onPress={() => Alert.alert("创建管理员邀请？", "管理员可以继续添加和撤销设备。请只发给可信任的人。", [
                  { text: "取消", style: "cancel" },
                  { text: "继续", onPress: () => void createInvite("admin") },
                ])} style={({ pressed }) => buttonFeedback([styles.settingAction, loading && styles.disabledButton], pressed)}>
                  <ButtonContent color={palette.ink1} text="添加管理员" />
                </Pressable>
              </>
            ) : null}
          </View>
          {invite ? (
            <View style={styles.settingCard}>
              <Text style={styles.settingTitle}>在新设备输入此配对码</Text>
              <Text selectable style={styles.settingMeta}>{invite.bindCode}</Text>
              <Text style={styles.settingMeta}>剩余 {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")} · 仅可使用一次</Text>
              <Pressable accessibilityRole="button" onPress={() => void copyToClipboard(invite.bindCode).then((copied) => setMessage(copied ? "配对码已复制。" : "复制失败，可长按配对码选择并复制。"))} style={({ pressed }) => buttonFeedback(styles.secondaryButton, pressed)}>
                <ButtonContent color={palette.ink1} text="复制配对码" />
              </Pressable>
            </View>
          ) : null}
          {isAdmin ? authorizations.map((entry) => (
            <View key={entry.id} style={styles.settingCard}>
              <View style={styles.flex}>
                <Text style={styles.settingTitle}>{entry.client_name || "设备"}{entry.current ? " · 本机" : ""}</Text>
                <Text style={styles.settingMeta}>{entry.role === "admin" ? "管理员" : "普通设备"} · 最近活动 {new Date(entry.last_seen_at).toLocaleString()}</Text>
                <Text selectable style={styles.settingMeta}>{entry.id}</Text>
              </View>
              {!entry.current ? (
                <Pressable accessibilityRole="button" disabled={loading} onPress={() => Alert.alert("撤销设备授权？", `将断开 ${entry.client_name || "该设备"}，其他设备和正在运行的任务不受影响。`, [
                  { text: "取消", style: "cancel" },
                  { text: "撤销", style: "destructive", onPress: () => void revoke(entry.id) },
                ])} style={({ pressed }) => buttonFeedback([styles.settingAction, loading && styles.disabledButton], pressed)}>
                  <ButtonContent color={palette.ink1} text="撤销" />
                </Pressable>
              ) : null}
            </View>
          )) : null}
          {message ? <Text accessibilityLiveRegion="polite" style={styles.settingMeta}>{message}</Text> : null}
        </>
      )}
    </View>
  );
}

type Props = {
  activeSection: SettingsSection | null;
  onSelectSection: (section: SettingsSection | null) => void;
  activeModel?: ModelSummary;
  activeSession?: SessionSummary;
  bindCode: string;
  buttonFeedback: ButtonFeedback;
  canRenameSessions: boolean;
  onRenameSession: (sessionID: string) => void;
  clientToken: string;
  compact?: CompactInfo;
  connected: boolean;
  context?: ContextInfo;
  generation?: SessionGenerationPreferences;
  generationStatus?: { error: boolean; message: string };
  intentConfig: IntentConfigResultPayload | null;
  intentConfigLoading: boolean;
  intentConfigSaving: boolean;
  intentConfigTesting: boolean;
  intentConfigMessage: string;
  intentConfigError: boolean;
  intentTestResult: IntentConfigTestResultPayload | null;
  intentTraces: IntentTracePayload[];
  intentTraceDetails: Record<string, IntentTracePayload>;
  intentTraceDetailErrors: Record<string, string>;
  intentTraceListLoading: boolean;
  intentTraceClearing: boolean;
  intentTraceDetailLoadingID: string;
  intentTraceMessage: string;
  intentTraceError: boolean;
  currentModelID: string;
  modelDeleteFeedback: ModelDeleteFeedback | null;
  modelMessage: string;
  modelMessageError: boolean;
  deviceID: string;
  models: ModelSummary[];
  routeGroups: ModelRouteGroup[];
  imageModels: ImageModelSummary[];
  imageModelDefaultID: string;
  imageModelMessage: string;
  imageModelMessageError: boolean;
  imageModelTestResult: { ok: boolean; message: string; latency_ms: number; mime_type?: string } | null;
  onRefreshImageModels: () => boolean;
  onAddImageModel: (payload: ImageModelConfigAddPayload) => boolean;
  onUpdateImageModel: (payload: ImageModelConfigUpdatePayload) => boolean;
  onTestImageModel: (payload: ImageModelConfigTestPayload) => boolean;
  onDeleteImageModel: (id: string) => boolean;
  onSetImageModelEnabled: (id: string, enabled: boolean) => boolean;
  onSetDefaultImageModel: (id: string) => boolean;
  onClearImageModelMessage: () => void;
  imageModelLoaded?: boolean;
  imageModelLoading: boolean;
  normalizedRelayURL: string;
  connectionStatus: string;
  pairedRelayURL: string;
  pairingError: string;
  pairingPending: boolean;
  onBindCodeChange: (value: string) => void;
  onClose: () => void;
  onCompactSession: () => void;
  onConnect: () => void;
  onDeleteSession: (sessionID: string) => void;
  onExecutePlan: () => void;
  onLoadSession: (sessionID: string) => void;
  onNewSession: () => void;
  onOpenPlan: () => void;
  onPair: () => void;
  onRefreshModels: () => void;
  onSaveModelRouteGroup: (group: ModelRouteGroup) => void;
  onDeleteModelRouteGroup: (id: string) => void;
  onAddModelConfig: (config: ModelConfigDraft) => void;
  onUpdateModelConfig: (config: ModelConfigDraft) => void;
  onDeleteModelConfig: (modelID: string) => void;
  onSetModelEnabled: (modelID: string, enabled: boolean) => void;
  onSetDefaultModel: (modelID: string) => void;
  onClearModelMessage: () => void;
  onTestModelConfig: (config: ModelConfigDraft) => void;
  onRequestIntentConfig: () => boolean;
  onSaveIntentConfig: (payload: IntentConfigPayload) => boolean;
  onTestIntentConfig: (payload: IntentConfigPayload) => boolean;
  onRequestIntentTraces: (sessionID?: string, limit?: number) => boolean;
  onRequestIntentTraceDetail: (traceID: string) => boolean;
  onClearIntentTraces: (sessionID?: string) => boolean;
  onClearIntentConfigFeedback: () => void;
  onClearIntentTraceFeedback: () => void;
  onRequestContextInfo: () => void;
  onRequestGenerationPreferences: () => void;
  onRefreshSessions: () => void;
  onRefreshSkills: () => void;
  onReloadSkills: () => void;
  onImportSkill: () => void;
  onDeleteSkill: (path: string) => void;
  skillImporting: boolean;
  onRefreshPlugins: () => void;
  onReloadPlugins: () => void;
  mcp: MCPCatalogControls;
  onSetPluginEnabled: (pluginID: string, enabled: boolean) => void;
  onRelayURLChange: (value: string) => void;
  onSetAgentMode: (mode: SessionAgentMode) => void;
  onSetContextWindowK: (windowK: number) => void;
  onSetGenerationSettings: (settings: GenerationSettings) => void;
  onSetPermissionMode: (mode: SessionPermissionMode) => void;
  onSetStyleInstruction: (instruction: string) => void;
  onSwitchModel: (modelID: string) => void;
  onApplySubagentTask: (taskID: string) => void;
  onCancelSubagentTask: (taskID: string) => void;
  onCheckSubagentTask: (taskID: string) => void;
  onWaitSubagentTask: (taskID: string) => void;
  onCreateSubagentDefinition: (definition: Omit<SubagentDefinition, "id"> & { id?: string }) => boolean;
  onDeleteSubagentDefinition: (definitionID: string) => void;
  onDiscardSubagentTask: (taskID: string) => void;
  onFollowupSubagentTask: (taskID: string, message: string) => boolean;
  onMessageSubagentTask: (taskID: string, message: string) => boolean;
  onResumeSubagentTask: (taskID: string) => void;
  onInspectSubagentTask?: (taskID: string) => void;
  onRefreshSubagents: () => void;
  onUpdateSubagentDefinition: (definition: SubagentDefinition) => boolean;
  pendingActions: Record<PendingAction, boolean>;
  plugins: PluginInfo[];
  pluginMessage: string;
  pluginRoot: string;
  relayURL: string;
  sessionID: string;
  sessions: SessionSummary[];
  skillMessage: string;
  skillRoot: string;
  skills: SkillSummary[];
  subagentDefinitions: SubagentDefinition[];
  subagentEvents: Record<string, SubagentTaskEvent[]>;
  subagentMessage: string;
  subagentTasks: SubagentTask[];
  unreadSessionIDs?: Record<string, boolean>;
  userID: string;
};

const permissionModes: Array<{ icon: FeatherIconName; label: string; mode: SessionPermissionMode; meta: string }> = [
  { icon: "lock", label: "只读", mode: "readonly", meta: "禁止写文件和执行命令类工具。" },
  { icon: "shield", label: "谨慎询问", mode: "ask", meta: "工作区内安全查询自动执行，写操作与高风险命令逐次确认。" },
  { icon: "edit-3", label: "仅读写", mode: "read_write", meta: "允许读取和修改工作区文件，运行命令等危险操作仍需确认。" },
  { icon: "terminal", label: "允许执行", mode: "execute", meta: "允许读写文件与在工作区内执行命令，外部高风险动作仍需确认。" },
  { icon: "zap", label: "完全开放", mode: "full", meta: "会话内全部工具调用自动放行，不再逐次弹窗确认。" },
];
const agentModes: Array<{ label: string; mode: SessionAgentMode; meta: string }> = [
  { label: "对话", mode: "chat", meta: "正常对话与执行" },
  { label: "计划", mode: "plan", meta: "只读规划" },
];
const contextPresets = [8, 16, 32, 64, 128];

type FeatherIconName = ComponentProps<typeof Feather>["name"];

const intentStrategies: Array<{
  strategy: IntentStrategy;
  icon: FeatherIconName;
  label: string;
  badge: string;
  meta: string;
}> = [
  {
    strategy: "system",
    icon: "sliders",
    label: "内置判断 (system)",
    badge: "内置规则+聊天模型",
    meta: "先使用内置关键词规则匹配，必要时调用当前聊天模型做分类（并非纯离线）。",
  },
  {
    strategy: "jev",
    icon: "crosshair",
    label: "Jev 远程判断 (jev)",
    badge: "远程意图分类",
    meta: "发送当前用户消息与最近几条用户历史到 Jev 服务，按置信度阈值选择普通对话、生成计划或恢复已有计划。",
  },
  {
    strategy: "off",
    icon: "pause-circle",
    label: "关闭自动判断 (off)",
    badge: "仅手动开关",
    meta: "关闭自动触发规划，仅在你手动把会话切换为 Plan 模式时才进行规划。",
  },
];

export function SettingsPanel({
  activeSection: selectedSection,
  onSelectSection,
  activeModel,
  activeSession,
  bindCode,
  buttonFeedback,
  canRenameSessions,
  onRenameSession,
  clientToken,
  compact,
  connected,
  context,
  generation,
  generationStatus,
  intentConfig,
  intentConfigLoading,
  intentConfigSaving,
  intentConfigTesting,
  intentConfigMessage,
  intentConfigError,
  intentTestResult,
  intentTraces,
  intentTraceDetails,
  intentTraceDetailErrors,
  intentTraceListLoading,
  intentTraceClearing,
  intentTraceDetailLoadingID,
  intentTraceMessage,
  intentTraceError,
  currentModelID,
  modelDeleteFeedback,
  modelMessage,
  modelMessageError,
  deviceID,
  models,
  routeGroups,
  imageModels,
  imageModelDefaultID,
  imageModelMessage,
  imageModelMessageError,
  imageModelTestResult,
  onRefreshImageModels,
  onAddImageModel,
  onUpdateImageModel,
  onTestImageModel,
  onDeleteImageModel,
  onSetImageModelEnabled,
  onSetDefaultImageModel,
  onClearImageModelMessage,
  imageModelLoaded = true,
  imageModelLoading,
  normalizedRelayURL,
  connectionStatus,
  pairedRelayURL,
  pairingError,
  pairingPending,
  onBindCodeChange,
  onClose,
  onCompactSession,
  onConnect,
  onDeleteSession,
  onExecutePlan,
  onLoadSession,
  onNewSession,
  onOpenPlan,
  onPair,
  onRefreshModels,
  onSaveModelRouteGroup,
  onDeleteModelRouteGroup,
  onAddModelConfig,
  onUpdateModelConfig,
  onDeleteModelConfig,
  onSetModelEnabled,
  onSetDefaultModel,
  onClearModelMessage,
  onTestModelConfig,
  onRequestIntentConfig,
  onSaveIntentConfig,
  onTestIntentConfig,
  onRequestIntentTraces,
  onRequestIntentTraceDetail,
  onClearIntentTraces,
  onClearIntentConfigFeedback,
  onClearIntentTraceFeedback,
  onRequestContextInfo,
  onRequestGenerationPreferences,
  onRefreshSessions,
  onRefreshSkills,
  onReloadSkills,
  onImportSkill,
  onDeleteSkill,
  skillImporting,
  onRefreshPlugins,
  onReloadPlugins,
  onSetPluginEnabled,
  onRelayURLChange,
  onSetAgentMode,
  onSetContextWindowK,
  onSetGenerationSettings,
  onSetPermissionMode,
  onSetStyleInstruction,
  onSwitchModel,
  onApplySubagentTask,
  onCancelSubagentTask,
  onCheckSubagentTask,
  onWaitSubagentTask,
  onCreateSubagentDefinition,
  onDeleteSubagentDefinition,
  onDiscardSubagentTask,
  onFollowupSubagentTask,
  onMessageSubagentTask,
  onResumeSubagentTask,
  onInspectSubagentTask,
  onRefreshSubagents,
  onUpdateSubagentDefinition,
  pendingActions,
  mcp,
  plugins,
  pluginMessage,
  pluginRoot,
  relayURL,
  sessionID,
  sessions,
  skillMessage,
  skillRoot,
  skills,
  subagentDefinitions,
  subagentEvents,
  subagentMessage,
  subagentTasks,
  unreadSessionIDs,
  userID,
}: Props) {
  const { width } = useWindowDimensions();
  const appTheme = useAppTheme();
  const { palette } = appTheme;
  const styles = useThemedStyles(createStyles);
  const activePermission = normalizePermissionMode(activeSession?.permission_mode);
  const activeAgentMode = normalizeAgentMode(activeSession?.agent_mode);
  const activePlan = activeSession?.current_plan;
  const currentWindowK = context?.window_k || activeSession?.context_window_k || 16;
  const [windowInput, setWindowInput] = useState(String(currentWindowK));
  const [temperatureInput, setTemperatureInput] = useState("");
  const [topPInput, setTopPInput] = useState("");
  const [maxTokensInput, setMaxTokensInput] = useState("");
  const [styleInput, setStyleInput] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [expandedSkill, setExpandedSkill] = useState<string>();
  const [modelFormOpen, setModelFormOpen] = useState(false);
  const [editingModelID, setEditingModelID] = useState("");
  const [modelFormSubmitting, setModelFormSubmitting] = useState(false);
  const [modelFormError, setModelFormError] = useState("");
  const [modelFormFieldErrors, setModelFormFieldErrors] = useState<Partial<Record<ModelFormErrorField, string>>>({});
  const [modelForm, setModelForm] = useState<ModelFormDraft>(() => createEmptyModelForm());
  const effectiveIntentConfig = intentConfig || defaultIntentConfig;
  const [intentStrategy, setIntentStrategy] = useState<IntentStrategy>(effectiveIntentConfig.strategy);
  const [intentBaseURL, setIntentBaseURL] = useState(effectiveIntentConfig.base_url);
  const [intentAPIKey, setIntentAPIKey] = useState("");
  const [intentClearAPIKey, setIntentClearAPIKey] = useState(false);
  const [intentModel, setIntentModel] = useState(effectiveIntentConfig.model);
  const [intentPlanConfidence, setIntentPlanConfidence] = useState(String(effectiveIntentConfig.plan_confidence));
  const [intentExecuteConfidence, setIntentExecuteConfidence] = useState(String(effectiveIntentConfig.execute_confidence));
  const [intentFormError, setIntentFormError] = useState("");
  const [traceFilterMode, setTraceFilterMode] = useState<"all" | "current" | "custom">("all");
  const [traceCustomSessionID, setTraceCustomSessionID] = useState("");
  const [traceFilterFocused, setTraceFilterFocused] = useState(false);
  const [selectedTraceID, setSelectedTraceID] = useState("");
  const [expandedTraceInputs, setExpandedTraceInputs] = useState<Record<string, boolean>>({});
  const [rawPayloadTrace, setRawPayloadTrace] = useState<IntentTracePayload | null>(null);
  const [autoPlanTab, setAutoPlanTab] = useState<"config" | "traces">("config");
  const [jevConfigExpanded, setJevConfigExpanded] = useState(false);

  // 列表页时没有选中分区；各分区的数据加载副作用只在对应详情页打开时触发
  const activeSection: SettingsSection | null = selectedSection;
  const requestContextInfoRef = useRef(onRequestContextInfo);
  const requestGenerationPreferencesRef = useRef(onRequestGenerationPreferences);
  const requestIntentConfigRef = useRef(onRequestIntentConfig);
  const requestIntentTracesRef = useRef(onRequestIntentTraces);
  const refreshImageModelsRef = useRef(onRefreshImageModels);

  const effectiveTraceSessionID =
    traceFilterMode === "current"
      ? sessionID.trim()
      : traceFilterMode === "custom"
        ? traceCustomSessionID.trim()
        : "";

  useEffect(() => {
    setWindowInput(String(currentWindowK));
  }, [currentWindowK]);

  useEffect(() => {
    requestContextInfoRef.current = onRequestContextInfo;
  }, [onRequestContextInfo]);

  useEffect(() => {
    requestGenerationPreferencesRef.current = onRequestGenerationPreferences;
  }, [onRequestGenerationPreferences]);

  useEffect(() => {
    requestIntentConfigRef.current = onRequestIntentConfig;
  }, [onRequestIntentConfig]);

  useEffect(() => {
    requestIntentTracesRef.current = onRequestIntentTraces;
  }, [onRequestIntentTraces]);

  useEffect(() => {
    refreshImageModelsRef.current = onRefreshImageModels;
  }, [onRefreshImageModels]);

  useEffect(() => {
    if (!activeSection && connected && !imageModelLoaded && !imageModelLoading) {
      refreshImageModelsRef.current();
    }
  }, [activeSection, connected, imageModelLoaded, imageModelLoading]);

  useEffect(() => {
    if (!intentConfig) {
      return;
    }
    setIntentStrategy(normalizeIntentStrategy(intentConfig.strategy));
    setIntentBaseURL(intentConfig.base_url || defaultIntentConfig.base_url);
    setIntentAPIKey("");
    setIntentClearAPIKey(false);
    setIntentModel(intentConfig.model || defaultIntentConfig.model);
    setIntentPlanConfidence(String(intentConfig.plan_confidence ?? defaultIntentConfig.plan_confidence));
    setIntentExecuteConfidence(String(intentConfig.execute_confidence ?? defaultIntentConfig.execute_confidence));
    setIntentFormError("");
  }, [intentConfig]);

  useEffect(() => {
    if (activeSection === "autoplan" && connected && clientToken) {
      requestIntentConfigRef.current();
      requestIntentTracesRef.current(effectiveTraceSessionID);
    }
  }, [activeSection, clientToken, connected, effectiveTraceSessionID]);

  useEffect(() => {
    if (activeSection === "autoplan" && intentTestResult && connected && clientToken) {
      requestIntentTracesRef.current(effectiveTraceSessionID);
    }
  }, [activeSection, clientToken, connected, effectiveTraceSessionID, intentTestResult]);

  useEffect(() => {
    if (activeSection === "context" && connected && clientToken && sessionID) {
      requestContextInfoRef.current();
    }
  }, [activeSection, clientToken, connected, sessionID]);

  useEffect(() => {
    if (activeSection === "generation" && connected && clientToken && sessionID) {
      requestGenerationPreferencesRef.current();
    }
  }, [activeSection, activeSession?.model, clientToken, connected, sessionID]);

  useEffect(() => {
    setTemperatureInput(formatOverride(generation?.session_overrides.temperature));
    setTopPInput(formatOverride(generation?.session_overrides.top_p));
    setMaxTokensInput(formatOverride(generation?.session_overrides.max_output_tokens));
    setStyleInput(generation?.style_instruction || "");
    setGenerationError("");
  }, [generation]);

  useEffect(() => {
    if (!modelFormSubmitting || !modelMessage) {
      return;
    }
    if (modelMessageError) {
      setModelFormSubmitting(false);
      return;
    }
    setModelFormSubmitting(false);
    setModelFormOpen(false);
    resetModelForm();
  }, [modelFormSubmitting, modelMessage, modelMessageError]);

  const settingsBusy = pendingActions.settings;
  const generationBusy = pendingActions.generation;
  const contextBusy = pendingActions.context;
  const planBusy = pendingActions.plan;
  const canUseSessionSettings = Boolean(clientToken && sessionID);
  const wideLayout = width >= 760;
  const versionLabel = `v${mobileAppVersion} · Android ${mobileAndroidVersionCode}`;
  const updateLabel = Updates.isEnabled
    ? `${Updates.channel || "本地"} · ${Updates.updateId ? shortID(Updates.updateId) : "嵌入包"}`
    : "开发模式 · OTA 未启用";
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateStatusMessage, setUpdateStatusMessage] = useState("");
  const [updateStatusError, setUpdateStatusError] = useState(false);
  const [updateReadyToReload, setUpdateReadyToReload] = useState(false);

  const notifyUpdateUser = (title: string, message: string, onConfirmReload?: () => void) => {
    if (onConfirmReload) {
      Alert.alert(title, message, [
        { text: "稍后重启", style: "cancel" },
        { text: "立即重启", onPress: onConfirmReload },
      ]);
      return;
    }
    Alert.alert(title, message);
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) {
      return;
    }
    if (!Updates.isEnabled) {
      const msg = `当前为开发/网页环境（${versionLabel}），OTA 热更新仅在独立构建的 Android 安装包中生效。`;
      setUpdateStatusError(false);
      setUpdateReadyToReload(false);
      setUpdateStatusMessage(msg);
      notifyUpdateUser("检查更新", msg);
      return;
    }

    setCheckingUpdate(true);
    setUpdateStatusError(false);
    setUpdateReadyToReload(false);
    setUpdateStatusMessage("正在连接服务器检查新版本...");

    try {
      const checkResult = await Updates.checkForUpdateAsync();
      if (!checkResult.isAvailable) {
        const msg = `当前已是最新版本（${versionLabel} · ${updateLabel}）`;
        setUpdateStatusMessage(msg);
        notifyUpdateUser("已是最新版本", msg);
        return;
      }

      setUpdateStatusMessage("发现新版本，正在下载热更新包...");
      const fetchResult = await Updates.fetchUpdateAsync();
      if (fetchResult.isNew) {
        const msg = "新版本已下载完成！点击“立即重启”即可应用最新界面与功能。";
        setUpdateReadyToReload(true);
        setUpdateStatusMessage(msg);
        notifyUpdateUser("更新准备就绪", msg, () => {
          void Updates.reloadAsync();
        });
      } else {
        const msg = "更新包校验完成，当前已是最新内容。";
        setUpdateStatusMessage(msg);
        notifyUpdateUser("检查更新", msg);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const msg = `检查更新失败：${reason}`;
      setUpdateStatusError(true);
      setUpdateStatusMessage(msg);
      notifyUpdateUser("检查更新失败", reason);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const submitWindow = () => {
    const nextWindowK = Number.parseInt(windowInput, 10);
    if (Number.isNaN(nextWindowK)) {
      return;
    }
    onSetContextWindowK(nextWindowK);
  };

  const resetModelForm = () => {
    setEditingModelID("");
    setModelFormError("");
    setModelFormFieldErrors({});
    setModelForm(createEmptyModelForm());
  };

  const openModelEditor = (model: ModelSummary) => {
    setEditingModelID(model.id);
    setModelForm({
      id: model.id,
      name: model.name || model.id,
      provider: model.provider || "custom",
      protocol: (model.protocol as ModelProtocol) || "openai-chat-completions",
      authType: model.auth_type || "bearer",
      baseURL: model.base_url || "",
      apiKey: "",
      modelName: model.model_name || model.id,
      defaultTemperature: formatOverride(model.defaults?.temperature),
      defaultTopP: formatOverride(model.defaults?.top_p),
      defaultMaxTokens: formatOverride(model.defaults?.max_output_tokens),
      capabilities: modelCapabilitiesForEditor((model.protocol as ModelProtocol) || "openai-chat-completions", model.capabilities),
    });
    setModelFormError("");
    setModelFormFieldErrors({});
    onClearModelMessage();
    setModelFormOpen(true);
  };

  const modelDeletePending = modelDeleteFeedback?.status === "pending";
  const modelMutationBusy = pendingActions.models || modelDeletePending;
  const selectedModelID = activeSession?.model || currentModelID;
  const selectedModel = activeModel?.id === selectedModelID ? activeModel : models.find((model) => model.id === selectedModelID);
  const concreteModels = models.filter((model) => !model.is_route_group);

  const closeModelForm = () => {
    if (modelMutationBusy) return;
    setModelFormOpen(false);
    setModelFormSubmitting(false);
    resetModelForm();
  };

  const saveModelForm = (scrollToField: (field: ModelFormErrorField) => void) => {
    const result = validateModelForm(modelForm, Boolean(editingModelID));
    setModelFormError(result.error);
    setModelFormFieldErrors(result.fieldErrors);
    if (!result.config) {
      if (result.firstErrorField) scrollToField(result.firstErrorField);
      return;
    }
    onClearModelMessage();
    setModelFormSubmitting(true);
    if (editingModelID) onUpdateModelConfig(result.config);
    else onAddModelConfig(result.config);
  };

  const testModelForm = (scrollToField: (field: ModelFormErrorField) => void) => {
    const result = validateModelForm(modelForm, Boolean(editingModelID));
    setModelFormError(result.error);
    setModelFormFieldErrors(result.fieldErrors);
    if (!result.config) {
      if (result.firstErrorField) scrollToField(result.firstErrorField);
      return;
    }
    onClearModelMessage();
    onTestModelConfig(result.config);
  };

  const confirmDeleteModel = (model: ModelSummary) => {
    const modelID = model.id;
    const title = "删除模型配置？";
    const message = `模型：${modelDisplayName(model)}\n配置 ID：${modelID}\n删除后无法恢复此配置。`;
    const runDelete = () => onDeleteModelConfig(modelID);
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.confirm(`${title}\n\n${message}`)) runDelete();
      return;
    }
    Alert.alert(title, message, [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: runDelete },
    ]);
  };

  const editingRelayAddress = normalizedRelayURL !== pairedRelayURL;
  const canPair = Boolean(normalizedRelayURL && bindCode.trim()) && !pairingPending;
  const relaySection = (
    <View style={styles.sectionStack}>
      <View style={[styles.settingCard, !wideLayout && styles.settingCardCompact]}>
        <IconBox label="WS" />
        <View style={[styles.flex, !wideLayout && styles.settingCardBody]}>
          <Text style={styles.settingTitle}>当前中继</Text>
          <Text numberOfLines={2} style={styles.settingMeta}>{websocketURL(pairedRelayURL)}</Text>
          {!connected ? <Text accessibilityLiveRegion="polite" style={styles.settingMeta}>{connectionStatus}</Text> : null}
        </View>
        <Pressable
          disabled={pendingActions.connect || connected}
          onPress={onConnect}
          style={({ pressed }) =>
            buttonFeedback(
              [
                styles.settingAction,
                connected ? styles.settingActionOnline : styles.settingActionWarn,
                pendingActions.connect && styles.disabledButton,
              ],
              pressed,
            )
          }
        >
          <ButtonContent
            color={connected ? palette.ink1 : palette.inkInverse}
            loading={pendingActions.connect}
            text={pendingActions.connect ? "连接中" : connected ? "在线" : "连接"}
          />
        </Pressable>
      </View>

      <TextInput
        accessibilityLabel="中继配对地址"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onChangeText={onRelayURLChange}
        placeholder="https://relay.example.com"
        placeholderTextColor={palette.ink4}
        style={styles.input}
        value={relayURL}
      />
      {editingRelayAddress ? (
        <Text style={styles.settingMeta}>
          {normalizedRelayURL ? "改用此地址需要重新配对。" : "请输入有效的中继地址。"}
        </Text>
      ) : null}
      <View style={styles.row}>
        <TextInput
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={8}
          onChangeText={(value) => onBindCodeChange(value.replace(/[\s-]/g, "").toUpperCase())}
          placeholder="8 位配对码"
          placeholderTextColor={palette.ink4}
          style={[styles.input, styles.flex]}
          value={bindCode}
        />
        <Pressable
          disabled={!canPair}
          onPress={onPair}
          style={({ pressed }) => buttonFeedback([styles.secondaryButton, !canPair && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pairingPending} text={pairingPending ? "配对中" : clientToken ? "切换此设备" : "配对"} />
        </Pressable>
      </View>
      {pairingError ? <Text accessibilityLiveRegion="polite" style={styles.settingMeta}>{pairingError}</Text> : null}
      <Text style={styles.settingMeta}>已配对设备 · {userID} / {deviceID}</Text>
      {activeSection === "connection" && clientToken ? (
        <PairingAuthorizationID relayURL={pairedRelayURL} userID={userID} deviceID={deviceID} clientToken={clientToken} buttonFeedback={buttonFeedback} />
      ) : null}
    </View>
  );

  const modelSection = (
    <View style={styles.sectionStack}>
      <View style={[styles.settingCard, !wideLayout && styles.settingCardCompact]}>
        <IconBox label="AI" />
        <View style={[styles.flex, !wideLayout && styles.settingCardBody]}>
          <Text style={styles.settingTitle}>模型</Text>
          <Text numberOfLines={2} style={styles.settingMeta}>
            {selectedModel ? modelDisplayName(selectedModel) : selectedModelID || "还没有加载模型"}
          </Text>
        </View>
        <Pressable
          disabled={pendingActions.models}
          onPress={onRefreshModels}
          style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.models && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pendingActions.models} text={pendingActions.models ? "加载中" : "刷新"} />
        </Pressable>
        <Pressable
          disabled={modelMutationBusy}
          onPress={() => {
            resetModelForm();
            setModelFormError("");
            setModelFormSubmitting(false);
            onClearModelMessage();
            setModelFormOpen(true);
          }}
          style={({ pressed }) => buttonFeedback([styles.settingAction, modelMutationBusy && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} text="添加第三方模型" />
        </Pressable>
      </View>

      <ModelRouteGroupsSection
        buttonFeedback={buttonFeedback}
        connected={connected}
        groups={routeGroups}
        models={concreteModels}
        onDelete={onDeleteModelRouteGroup}
        onSave={onSaveModelRouteGroup}
        pending={modelMutationBusy}
      />

      {modelDeleteFeedback ? (
        <Text
          accessibilityLiveRegion="polite"
          style={modelDeletePending ? styles.settingMeta : modelDeleteFeedback.status === "error" ? styles.generationMessage : styles.generationSuccess}
        >
          {modelDeleteFeedback.modelID} · {modelDeleteFeedback.message}
        </Text>
      ) : null}
      {modelMessage ? (
        <Text accessibilityLiveRegion="polite" style={modelMessageError ? styles.generationMessage : styles.generationSuccess}>{modelMessage}</Text>
      ) : null}

      <ThirdPartyModelFormModal
        busy={modelMutationBusy}
        buttonFeedback={buttonFeedback}
        editingModelID={editingModelID}
        error={modelFormError}
        fieldErrors={modelFormFieldErrors}
        form={modelForm}
        loading={pendingActions.models}
        onChange={(updater) => {
          setModelForm(updater);
          if (modelFormError) {
            setModelFormError("");
            setModelFormFieldErrors({});
          }
        }}
        onClose={closeModelForm}
        onSave={saveModelForm}
        onTest={testModelForm}
        serverError={modelMessageError ? modelMessage : ""}
        visible={modelFormOpen}
      />

      {concreteModels.length > 0 ? (
        <View style={styles.modelGrid}>
          {concreteModels.map((model) => {
            const selected = model.id === selectedModelID;
            const disabled = model.enabled === false;
            const deleting = modelDeletePending && modelDeleteFeedback.modelID === model.id;
            return (
              <View key={model.id} style={[styles.modelChip, selected && styles.modelChipActive, disabled && styles.disabledButton]}>
                <Pressable
                  disabled={disabled || selected || modelMutationBusy}
                  onPress={() => onSwitchModel(model.id)}
                  style={({ pressed }) => buttonFeedback([styles.modelInfoButton], pressed)}
                >
                  <Text style={styles.modelTitle}>{modelDisplayName(model)}{model.is_default ? " · 默认" : ""}</Text>
                  <Text style={styles.modelMeta}>配置 ID：{model.id}</Text>
                  <Text style={styles.modelMeta}>{model.provider || "服务商"} / {model.model_name || model.id}</Text>
                  <Text numberOfLines={1} style={styles.modelMeta}>
                    {(model.protocol || "openai-chat-completions")} · {(model.auth_type || "bearer")} · {model.has_api_key ? "已配置密钥" : "无密钥"}
                  </Text>
                  <Text numberOfLines={1} style={styles.modelMeta}>{modelCapabilitySummary(model.capabilities)}</Text>
                  <Text style={styles.modelMeta}>{disabled ? "已禁用" : selected ? "当前会话正在使用" : "点击切换会话模型"}</Text>
                  {model.base_url ? <Text numberOfLines={1} style={styles.modelMeta}>{model.base_url}</Text> : null}
                </Pressable>
                <View style={styles.modelActions}>
                  <Pressable disabled={modelMutationBusy} onPress={() => onSetDefaultModel(model.id)} style={({ pressed }) => buttonFeedback([styles.modelAction, model.is_default && styles.modelActionActive, modelMutationBusy && styles.disabledButton], pressed)}>
                    <Text style={styles.modelActionText}>{model.is_default ? "默认" : "设为默认"}</Text>
                  </Pressable>
                  <Pressable disabled={modelMutationBusy} onPress={() => onSetModelEnabled(model.id, disabled)} style={({ pressed }) => buttonFeedback([styles.modelAction, modelMutationBusy && styles.disabledButton], pressed)}>
                    <Text style={styles.modelActionText}>{disabled ? "启用" : "禁用"}</Text>
                  </Pressable>
                  <Pressable disabled={modelMutationBusy} onPress={() => openModelEditor(model)} style={({ pressed }) => buttonFeedback([styles.modelAction, modelMutationBusy && styles.disabledButton], pressed)}>
                    <Text style={styles.modelActionText}>编辑</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`删除模型配置 ${model.id}`}
                    disabled={modelMutationBusy}
                    onPress={() => confirmDeleteModel(model)}
                    style={({ pressed }) => buttonFeedback([styles.modelActionDanger, modelMutationBusy && styles.disabledButton], pressed)}
                  >
                    <Text style={styles.modelActionText}>{deleting ? "删除中…" : "删除"}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <EmptyBox text={clientToken ? "还没有加载模型，点击刷新试试" : "先完成配对，再加载模型"} />
      )}
    </View>
  );

  const submitGeneration = () => {
    const temperature = parseOptionalSetting(temperatureInput, "温度", 0, 2);
    const topP = parseOptionalSetting(topPInput, "核采样", 0, 1);
    const maxOutputTokens = parseOptionalInteger(maxTokensInput, "最大输出 Token", 1, 131072);
    const error = temperature.error || topP.error || maxOutputTokens.error;
    if (error) {
      setGenerationError(error);
      return;
    }
    setGenerationError("");
    onSetGenerationSettings({
      temperature: temperature.value,
      top_p: topP.value,
      max_output_tokens: maxOutputTokens.value,
    });
  };

  const resetGeneration = () => {
    setTemperatureInput("");
    setTopPInput("");
    setMaxTokensInput("");
    setGenerationError("");
    onSetGenerationSettings({ temperature: null, top_p: null, max_output_tokens: null });
  };

  const submitStyle = () => {
    if (Array.from(styleInput).length > 2000) {
      setGenerationError("回复风格不能超过 2000 个字符。");
      return;
    }
    setGenerationError("");
    onSetStyleInstruction(styleInput.trim());
  };

  const generationSection = (
    <View style={styles.sectionStack}>
      <View style={styles.controlBlock}>
        <View style={styles.controlHeader}>
          <View style={styles.flex}>
            <Text style={styles.controlTitle}>会话生成参数</Text>
            <Text style={styles.settingMeta}>空值表示继承模型默认值；最终生效值会包含系统兜底值。</Text>
          </View>
          {generationBusy ? <ButtonContent color={palette.ink2} loading text="保存中" /> : null}
        </View>
        {generation ? (
          <>
            <GenerationField
              effective={generation.effective.temperature}
              label="温度"
              modelDefault={generation.model_defaults.temperature}
              onChangeText={setTemperatureInput}
              onReset={() => setTemperatureInput("")}
              systemDefault={0.7}
              value={temperatureInput}
            />
            <GenerationField
              effective={generation.effective.top_p}
              label="核采样"
              modelDefault={generation.model_defaults.top_p}
              onChangeText={setTopPInput}
              onReset={() => setTopPInput("")}
              systemDefault={1}
              value={topPInput}
            />
            <GenerationField
              effective={generation.effective.max_output_tokens}
              integer
              label="最大输出令牌"
              modelDefault={generation.model_defaults.max_output_tokens}
              onChangeText={setMaxTokensInput}
              onReset={() => setMaxTokensInput("")}
              systemDefault={2048}
              value={maxTokensInput}
            />
            <View style={styles.row}>
              <Pressable
                disabled={!canUseSessionSettings || generationBusy}
                onPress={submitGeneration}
                style={({ pressed }) => buttonFeedback([styles.secondaryButton, (!canUseSessionSettings || generationBusy) && styles.disabledButton], pressed)}
              >
                <ButtonContent color={palette.ink1} loading={generationBusy} text="应用参数" />
              </Pressable>
              <Pressable
                disabled={!canUseSessionSettings || generationBusy}
                onPress={resetGeneration}
                style={({ pressed }) => buttonFeedback([styles.settingAction, (!canUseSessionSettings || generationBusy) && styles.disabledButton], pressed)}
              >
                <ButtonContent color={palette.ink1} loading={generationBusy} text="全部继承" />
              </Pressable>
            </View>
          </>
        ) : (
          <View style={styles.generationLoading}>
            <ButtonContent color={palette.ink2} loading={generationBusy} text={generationBusy ? "正在读取生成参数" : "连接后读取生成参数"} />
          </View>
        )}
      </View>

      <View style={styles.controlBlock}>
        <View style={styles.controlHeader}>
          <View style={styles.flex}>
            <Text style={styles.controlTitle}>回复风格</Text>
            <Text style={styles.settingMeta}>只影响表达方式，不覆盖模式、工具权限和安全规则。</Text>
          </View>
          <Text style={styles.generationCount}>{Array.from(styleInput).length}/2000</Text>
        </View>
        <TextInput
          multiline
          onChangeText={setStyleInput}
          placeholder="例如：使用简洁的中文，先给结论，再给必要细节。"
          placeholderTextColor={palette.ink4}
          style={[styles.input, styles.multilineInput]}
          textAlignVertical="top"
          value={styleInput}
        />
        <View style={styles.row}>
          <Pressable
            disabled={!canUseSessionSettings || generationBusy}
            onPress={submitStyle}
            style={({ pressed }) => buttonFeedback([styles.secondaryButton, (!canUseSessionSettings || generationBusy) && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={generationBusy} text="保存风格" />
          </Pressable>
          <Pressable
            disabled={!canUseSessionSettings || generationBusy}
            onPress={() => { setStyleInput(""); onSetStyleInstruction(""); }}
            style={({ pressed }) => buttonFeedback([styles.settingAction, (!canUseSessionSettings || generationBusy) && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={generationBusy} text="清除风格" />
          </Pressable>
        </View>
      </View>

      {generationError || generationStatus?.message ? (
        <Text style={generationError || generationStatus?.error ? styles.generationMessage : styles.generationSuccess}>
          {generationError || generationStatus?.message}
        </Text>
      ) : null}
    </View>
  );

  const confirmDeleteSkill = (item: SkillSummary) => {
    if (!item.path) return;
    const remove = () => onDeleteSkill(item.path!);
    const message = `确定删除“${item.name}”吗？这个技能目录会从 Agent 中移除。`;
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.confirm(message)) remove();
      return;
    }
    Alert.alert("删除 Skill", message, [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: remove },
    ]);
  };

  const skillSection = (
    <View style={styles.sectionStack}>
      <View style={[styles.settingCard, !wideLayout && styles.settingCardCompact]}>
        <IconBox label="SK" />
        <View style={[styles.flex, !wideLayout && styles.settingCardBody]}>
          <Text style={styles.settingTitle}>技能</Text>
          <Text style={styles.settingMeta}>{skills.length} 个技能已加载</Text>
          {skillRoot ? <Text numberOfLines={1} style={styles.skillPath}>{skillRoot}</Text> : null}
        </View>
        <View style={styles.rowCompact}>
          <Pressable
            disabled={pendingActions.skills || skillImporting}
            onPress={onImportSkill}
            style={({ pressed }) => buttonFeedback([styles.settingAction, (pendingActions.skills || skillImporting) && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={skillImporting} text={skillImporting ? "选择中" : "导入 ZIP"} />
          </Pressable>
          <Pressable
            disabled={pendingActions.skills}
            onPress={onRefreshSkills}
            style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.skills && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={pendingActions.skills} text={pendingActions.skills ? "加载中" : "刷新"} />
          </Pressable>
          <Pressable
            disabled={pendingActions.skills}
            onPress={onReloadSkills}
            style={({ pressed }) => buttonFeedback([styles.secondaryButton, pendingActions.skills && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={pendingActions.skills} text={pendingActions.skills ? "重载中" : "重载"} />
          </Pressable>
        </View>
      </View>

      {skillMessage ? <EmptyBox text={skillMessage} /> : null}

      {skills.length > 0 ? (
        <View style={styles.skillList}>
          {skills.map((item) => {
            const key = JSON.stringify([item.name, item.path]);
            const expanded = expandedSkill === key;
            const triggers = [...new Set(item.triggers)];
            return (
              <View key={key} style={[styles.skillCard, styles.skillDisclosure]}>
                <Pressable
                  accessibilityLabel={item.name}
                  accessibilityRole="button"
                  aria-expanded={expanded}
                  onPress={() => setExpandedSkill(expanded ? undefined : key)}
                  style={({ pressed }) => buttonFeedback(styles.skillDisclosureHeader, pressed)}
                >
                  <View style={styles.flex}>
                    <Text style={styles.skillName}>{item.name}</Text>
                    {item.description && !expanded ? (
                      <Text numberOfLines={3} style={styles.skillDescription}>{item.description}</Text>
                    ) : null}
                  </View>
                  <Feather color={palette.ink3} name={expanded ? "chevron-up" : "chevron-down"} size={18} />
                </Pressable>
                {expanded ? (
                  <View style={styles.skillDetails}>
                    {item.description ? <Text selectable style={styles.skillDescription}>{item.description}</Text> : null}
                    {triggers.length > 0 ? (
                      <View style={styles.skillDetailGroup}>
                        <Text style={styles.settingMeta}>触发词</Text>
                        <View style={styles.triggerRow}>
                          {triggers.map((trigger) => <Text key={trigger} style={styles.triggerChip}>{trigger}</Text>)}
                        </View>
                      </View>
                    ) : null}
                    {item.updated_at ? <Text style={styles.settingMeta}>更新于 {formatDate(item.updated_at)}</Text> : null}
                    {item.path ? <Text selectable style={styles.skillPath}>{item.path}</Text> : null}
                    {item.path ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={pendingActions.skills}
                        onPress={() => confirmDeleteSkill(item)}
                        style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.skills && styles.disabledButton], pressed)}
                      >
                        <View style={styles.rowCompact}>
                          <Feather color={palette.err} name="trash-2" size={15} />
                          <Text style={[styles.settingTitle, { color: palette.err }]}>删除技能</Text>
                        </View>
                      </Pressable>
                    ) : null}
                    {!item.description && !triggers.length && !item.updated_at && !item.path ? (
                      <Text style={styles.settingMeta}>没有更多技能信息</Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : (
        <EmptyBox text={clientToken ? "还没有本地技能。可以用 SkillHub 安装，或创建 skills/<name>/SKILL.md。" : "先连接 agent，再查看本地技能。"} />
      )}
    </View>
  );

  const pluginSection = (
    <View style={styles.sectionStack}>
      <MCPCatalogSection {...mcp} buttonFeedback={buttonFeedback} connected={connected} />
      {!mcp.detail ? (
        <PluginPanel
          buttonFeedback={buttonFeedback}
          message={pluginMessage}
          onRefresh={onRefreshPlugins}
          onReload={onReloadPlugins}
          onSetEnabled={onSetPluginEnabled}
          pending={pendingActions.plugins}
          plugins={plugins}
          root={pluginRoot}
        />
      ) : null}
    </View>
  );

  const renameButton = (session: SessionSummary | undefined) => {
    if (!session || session.deleted) return null;
    return (
      <Pressable
        accessibilityLabel={`重命名对话：${session.title?.trim() || "未命名对话"}`}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canRenameSessions }}
        disabled={!canRenameSessions}
        onPress={() => onRenameSession(session.id)}
        style={({ pressed }) => buttonFeedback([styles.sessionRenameButton, !canRenameSessions && styles.disabledButton], pressed)}
      >
        <Text style={styles.sessionRenameText}>重命名</Text>
      </Pressable>
    );
  };

  const sessionSection = (
    <View style={styles.sectionStack}>
      {/* 顶部标题与快捷操作 */}
      <View style={styles.sectionHeaderRow}>
        <View style={styles.flex}>
          <Text style={styles.sectionHeading}>会话管理</Text>
          <Text style={styles.sectionSubheading}>{sessions.length} 个活跃记录</Text>
        </View>
        <View style={styles.rowCompact}>
          <Pressable
            disabled={pendingActions.sessions}
            onPress={onNewSession}
            style={({ pressed }) => buttonFeedback([styles.primaryActionButton, pendingActions.sessions && styles.disabledButton], pressed)}
          >
            <ButtonContent loading={pendingActions.sessions} text={pendingActions.sessions ? "处理中" : "+ 新建会话"} />
          </Pressable>
          <Pressable
            disabled={pendingActions.sessions}
            onPress={onRefreshSessions}
            style={({ pressed }) => buttonFeedback([styles.secondaryActionButton, pendingActions.sessions && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={pendingActions.sessions} text={pendingActions.sessions ? "刷新中" : "刷新"} />
          </Pressable>
        </View>
      </View>

      {!canRenameSessions && (activeSession && !activeSession.deleted || sessions.some((session) => !session.deleted)) ? (
        <Text style={styles.sectionSubheading}>连接 Agent 后可重命名对话</Text>
      ) : null}

      {/* 当前激活会话 Hero 卡片 */}
      {sessionID ? (
        <View style={styles.activeHeroCard}>
          <View style={styles.activeHeroTopRow}>
            <View style={styles.activeTagRow}>
              <View style={styles.activePill}>
                <Text style={styles.activePillText}>当前会话</Text>
              </View>
              <Text style={styles.activeSessionId}>#{shortID(sessionID)}</Text>
            </View>
            <View style={styles.sessionRowActions}>
              {renameButton(activeSession)}
              <Pressable
                disabled={pendingActions.sessions}
                onPress={() => onDeleteSession(sessionID)}
                style={({ pressed }) => buttonFeedback([styles.heroDeleteBtn, pendingActions.sessions && styles.disabledButton], pressed)}
              >
                <Text style={styles.heroDeleteBtnText}>删除</Text>
              </Pressable>
            </View>
          </View>

          <Text numberOfLines={2} style={styles.activeHeroTitle}>
            {activeSession?.title || "未命名会话"}
          </Text>

          <Text style={styles.activeHeroMeta}>
            {activeModel ? modelDisplayName(activeModel) : activeSession?.model || "默认模型"} · {permissionModeLabel(activePermission)} · {activeSession?.context_window_k || currentWindowK}K 窗口
            {activeSession?.usage?.total_tokens !== undefined ? ` · ${formatTokenCount(activeSession.usage.total_tokens)} 令牌` : ""}
          </Text>

          {/* 会话执行模式分段选择器 */}
          <View style={styles.heroModeRow}>
            {agentModes.map((item) => {
              const selected = activeAgentMode === item.mode;
              return (
                <Pressable
                  key={item.mode}
                  disabled={!canUseSessionSettings || settingsBusy || selected}
                  onPress={() => onSetAgentMode(item.mode)}
                  style={({ pressed }) =>
                    buttonFeedback([
                      styles.heroModeBtn,
                      selected && styles.heroModeBtnActive,
                      (!canUseSessionSettings || settingsBusy) && styles.disabledButton,
                    ], pressed)
                  }
                >
                  <Feather
                    color={selected ? palette.inkInverse : palette.ink2}
                    name={item.mode === "chat" ? "message-circle" : "clipboard"}
                    size={13}
                  />
                  <Text style={[styles.heroModeBtnText, selected && styles.heroModeBtnTextActive]}>
                    {item.label}模式{selected ? " (激活)" : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {settingsBusy ? (
            <View style={styles.sessionBusyRow}>
              <ButtonContent color={palette.ink2} loading text="正在切换会话模式" />
            </View>
          ) : null}

          {/* 计划概览（若有活动计划） */}
          {activePlan ? (
            <View style={styles.planSummaryBox}>
              <View style={styles.planSummaryHeader}>
                <View style={styles.flex}>
                  <Text numberOfLines={1} style={styles.planSummaryTitle}>
                    计划 / {planStatusLabel(activePlan.status)} / {activePlan.steps?.length || 0} 个步骤
                  </Text>
                  <Text numberOfLines={2} style={styles.planSummaryMeta}>
                    {activePlan.goal || activePlan.steps?.[0]?.title || "结构化计划已准备好"}
                  </Text>
                </View>
                <View style={styles.planActionRow}>
                  <Pressable
                    disabled={!canUseSessionSettings}
                    onPress={onOpenPlan}
                    style={({ pressed }) => buttonFeedback([styles.planSmallButton, !canUseSessionSettings && styles.disabledButton], pressed)}
                  >
                    <Text style={styles.planSmallButtonText}>查看</Text>
                  </Pressable>
                  <Pressable
                    disabled={!canUseSessionSettings || planBusy || settingsBusy || activePlan.status === "done"}
                    onPress={onExecutePlan}
                    style={({ pressed }) =>
                      buttonFeedback(
                        [styles.planExecuteButton, (!canUseSessionSettings || planBusy || settingsBusy || activePlan.status === "done") && styles.disabledButton],
                        pressed,
                      )
                    }
                  >
                    <ButtonContent loading={planBusy} text={activePlan.status === "running" ? "执行中" : "执行"} />
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 单列流式历史会话卡片 */}
      <View style={styles.sessionStreamList}>
        {sessions.length === 0 ? (
          <EmptyBox text={clientToken ? "还没有会话，点击右上角新建开始" : "先配对后同步会话"} />
        ) : (
          sessions.map((session) => {
            const selected = session.id === sessionID;
            return (
              <View key={session.id} style={[styles.sessionStreamCard, selected && styles.sessionStreamCardActive]}>
                <Pressable
                  accessibilityRole="button"
                  disabled={pendingActions.sessions}
                  onPress={() => onLoadSession(session.id)}
                  style={({ pressed }) => buttonFeedback([styles.sessionStreamTopRow, pendingActions.sessions && styles.disabledButton], pressed)}
                >
                  <View style={[styles.sessionAvatarBox, selected && styles.sessionAvatarBoxActive]}>
                    <Feather
                      color={selected ? palette.inkInverse : palette.cyan}
                      name="message-circle"
                      size={16}
                    />
                    {unreadSessionIDs?.[session.id] ? <View style={styles.unreadDot} /> : null}
                  </View>
                  <View style={styles.sessionInfoBox}>
                    <Text numberOfLines={2} style={styles.sessionStreamTitle}>
                      {session.title || "新对话"}
                    </Text>
                    <Text numberOfLines={1} style={styles.sessionStreamMeta}>
                      {session.model || "默认模型"} · {session.agent_mode === "plan" ? "规划" : "对话"} · {session.context_window_k || 16}K
                    </Text>
                  </View>
                </Pressable>

                <View style={styles.sessionStreamFooterRow}>
                  <Text style={styles.sessionTimeText}>
                    {formatRelativeTime(session.updated_at)}
                  </Text>
                  <View style={styles.sessionRowActions}>
                    {renameButton(session)}
                    <Pressable
                      accessibilityRole="button"
                      disabled={pendingActions.sessions}
                      onPress={() => onDeleteSession(session.id)}
                      style={({ pressed }) =>
                        buttonFeedback([styles.streamDeleteBtn, pendingActions.sessions && styles.disabledButton], pressed)
                      }
                    >
                      <Text style={styles.streamDeleteBtnText}>删除</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </View>
    </View>
  );

  const permissionSection = (
    <View style={styles.sectionStack}>
      <View style={styles.sectionHeaderRow}>
        <View style={styles.flex}>
          <Text style={styles.sectionHeading}>会话工具调用权限策略</Text>
          <Text style={styles.sectionSubheading}>不同模式决定 Agent 调用系统工具时的确认级别</Text>
        </View>
        {settingsBusy ? <ButtonContent color={palette.ink2} loading text="保存中" /> : null}
      </View>

      <View style={styles.permissionStack}>
        {permissionModes.map((item) => {
          const selected = activePermission === item.mode;
          return (
            <Pressable
              key={item.mode}
              disabled={!canUseSessionSettings || settingsBusy || selected}
              onPress={() => onSetPermissionMode(item.mode)}
              style={({ pressed }) =>
                buttonFeedback([
                  styles.permissionCard,
                  selected && styles.permissionCardActive,
                  (!canUseSessionSettings || settingsBusy) && styles.disabledButton,
                ], pressed)
              }
            >
              <View style={styles.flex}>
                <View style={styles.row}>
                  <Feather
                    color={palette.ink1}
                    name={item.icon}
                    size={14}
                  />
                  <Text style={styles.permissionCardTitle}>
                    {item.label}模式
                  </Text>
                  {item.mode === "ask" ? (
                    <View style={styles.recommendBadge}>
                      <Text style={styles.recommendBadgeText}>当前推荐</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.permissionCardMeta}>{permissionHelp(item.mode)}</Text>
              </View>

              {selected ? (
                <View style={styles.permissionActiveBadge}>
                  <Text style={styles.permissionActiveBadgeText}>已生效</Text>
                </View>
              ) : (
                <View style={styles.permissionSelectBtn}>
                  <Text style={styles.permissionSelectBtnText}>选择</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      <EmptyBox text="权限是会话级别配置。切换会话后，会自动使用对应会话自己的工具调用策略。" />
    </View>
  );

  const contextSection = (
    <View style={styles.sectionStack}>
      <View style={styles.controlBlock}>
        <View style={styles.controlHeader}>
          <View style={styles.flex}>
            <Text style={styles.controlTitle}>上下文窗口</Text>
            <Text style={styles.settingMeta}>{currentWindowK}K 当前窗口</Text>
          </View>
          <Pressable
            disabled={!canUseSessionSettings || settingsBusy || contextBusy}
            onPress={onCompactSession}
            style={({ pressed }) => buttonFeedback([styles.settingAction, (!canUseSessionSettings || settingsBusy || contextBusy) && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={settingsBusy} text={settingsBusy ? "处理中" : "压缩"} />
          </Pressable>
        </View>
        {contextBusy ? (
          <View style={styles.contextLoadingRow}>
            <ButtonContent color={palette.ink2} loading text="正在读取上下文" />
          </View>
        ) : null}
        <View style={styles.row}>
          <TextInput
            keyboardType="number-pad"
            onChangeText={setWindowInput}
            placeholder="16"
            placeholderTextColor={palette.ink4}
            style={[styles.input, styles.flex]}
            value={windowInput}
          />
          <Pressable
            disabled={!canUseSessionSettings || settingsBusy || contextBusy}
            onPress={submitWindow}
            style={({ pressed }) => buttonFeedback([styles.secondaryButton, (!canUseSessionSettings || settingsBusy || contextBusy) && styles.disabledButton], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={settingsBusy} text="应用" />
          </Pressable>
        </View>
        <View style={styles.segmentRow}>
          {contextPresets.map((preset) => (
            <Pressable
              disabled={!canUseSessionSettings || settingsBusy || contextBusy}
              key={preset}
              onPress={() => onSetContextWindowK(preset)}
              style={({ pressed }) =>
                buttonFeedback([styles.presetChip, currentWindowK === preset && styles.segmentActive, (!canUseSessionSettings || settingsBusy || contextBusy) && styles.disabledButton], pressed)
              }
            >
              <Text style={styles.segmentTitle}>{preset}K</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.contextGrid}>
          <ContextStat label="完整上下文" value={context?.full_tokens} suffix="令牌" />
          <ContextStat label="已选内容" value={context?.selected_tokens} suffix="令牌" />
          <ContextStat label="摘要" value={context?.summary_tokens} suffix="令牌" />
          <ContextStat label="前缀" value={context?.prefix_tokens} suffix="令牌" />
          <ContextStat label="可缓存（本地估算）" value={context?.cacheable_tokens} suffix="令牌" />
          <ContextStat label="消息数" value={context?.selected_messages} suffix="条" />
          <ContextStat label="版本" value={context?.summary_version} suffix="版" />
        </View>
        <View style={styles.hashGrid}>
          <HashPill label="前缀" value={context?.prefix_hash} />
          <HashPill label="摘要" value={context?.summary_hash} />
        </View>
        <View style={styles.contextSummaryBox}>
          <View style={styles.contextSummaryHeader}>
            <Text style={styles.compactTitle}>压缩摘要</Text>
            <Text style={styles.compactBadge}>{context?.has_summary ? `v${context.summary_version || 0}` : "未生成"}</Text>
          </View>
          {context?.summary?.trim() ? (
            <ScrollView nestedScrollEnabled style={styles.contextSummaryScroll}>
              <Text selectable style={styles.contextSummaryText}>{context.summary}</Text>
            </ScrollView>
          ) : (
            <Text style={styles.contextSummaryEmpty}>当前还没有压缩摘要。点击“压缩”后会在这里显示实际保存的摘要内容。</Text>
          )}
        </View>
        {context?.checkpoint ? <CheckpointDetails checkpoint={context.checkpoint} /> : null}
        <View style={styles.contextNote}>
          <Text style={styles.contextNoteText}>
            {context?.has_summary ? "已有摘要，会把老消息压成稳定前缀" : "还没有摘要，当前主要发送最近消息"}
            {context?.truncated ? " / 已触发窗口裁剪" : ""}
            {"。可缓存令牌数为本地估算，实际命中以回复中的上游用量为准。"}
          </Text>
        </View>
        {compact?.triggered ? (
          <View style={styles.compactBox}>
            <View style={styles.compactHeader}>
              <Text style={styles.compactTitle}>上次自动压缩</Text>
              <Text style={styles.compactBadge}>{compactReasonLabel(compact.reason)}</Text>
            </View>
            <View style={styles.contextGrid}>
              <ContextStat label="压缩前" value={compact.before_tokens} suffix="令牌" />
              <ContextStat label="压缩后" value={compact.after_tokens} suffix="令牌" />
              <ContextStat label="新增" value={compact.new_messages} suffix="条消息" />
              <ContextStat label="可缓存（本地估算）" value={compact.cacheable_tokens} suffix="令牌" />
            </View>
            <View style={styles.hashGrid}>
              <HashPill label="前缀" value={compact.prefix_hash} />
              <HashPill label="摘要" value={compact.summary_hash} />
            </View>
          </View>
        ) : (
          <Text style={styles.settingMeta}>自动压缩会在上下文接近窗口 70% 或必须裁剪时触发。</Text>
        )}
      </View>
    </View>
  );

  const generalSection = (
    <View style={styles.sectionStack}>
      <View style={[styles.settingCard, !wideLayout && styles.settingCardCompact]}>
        <IconBox label="OTA" />
        <View style={[styles.flex, !wideLayout && styles.settingCardBody]}>
          <Text style={styles.settingTitle}>版本与热更新</Text>
          <Text numberOfLines={2} style={styles.settingMeta}>
            {versionLabel} · {updateLabel}
          </Text>
        </View>
        <View style={styles.rowCompact}>
          <Pressable
            disabled={checkingUpdate}
            onPress={() => void handleCheckUpdate()}
            style={({ pressed }) =>
              buttonFeedback([styles.primaryActionButton, checkingUpdate && styles.disabledButton], pressed)
            }
          >
            <ButtonContent loading={checkingUpdate} text={checkingUpdate ? "检查中" : "检查更新"} />
          </Pressable>
          {updateReadyToReload ? (
            <Pressable
              onPress={() => void Updates.reloadAsync()}
              style={({ pressed }) => buttonFeedback(styles.secondaryButton, pressed)}
            >
              <ButtonContent color={palette.ink1} text="立即重启" />
            </Pressable>
          ) : null}
        </View>
      </View>

      {updateStatusMessage ? (
        <Text style={updateStatusError ? styles.generationMessage : styles.generationSuccess}>
          {updateStatusMessage}
        </Text>
      ) : null}

      <View style={styles.summaryGrid}>
        <SummaryTile label="连接" value={connected ? "在线" : clientToken ? "未连接" : "未配对"} tone={connected ? "good" : "warn"} />
        <SummaryTile label="模型" value={activeModel ? modelDisplayName(activeModel) : currentModelID || "未加载"} />
        <SummaryTile label="技能" value={`${skills.length}`} tone={skills.length > 0 ? "good" : "quiet"} />
        <SummaryTile label="会话" value={activeSession?.title || (sessionID ? shortID(sessionID) : "未选择")} />
          <SummaryTile label="权限" value={permissionModeLabel(activePermission)} tone={activePermission === "full" ? "warn" : activePermission === "readonly" ? "quiet" : "normal"} />
        <SummaryTile label="上下文" value={`${currentWindowK}K`} />
        <SummaryTile label="设备" value={deviceID.trim() || "本地设备"} />
        <SummaryTile label="版本" value={versionLabel} tone="quiet" />
        <SummaryTile label="更新标识" value={updateLabel} />
      </View>
      <View style={styles.quickActions}>
        <Pressable
          disabled={checkingUpdate}
          onPress={() => void handleCheckUpdate()}
          style={({ pressed }) => buttonFeedback([styles.primaryActionButton, checkingUpdate && styles.disabledButton], pressed)}
        >
          <ButtonContent loading={checkingUpdate} text={checkingUpdate ? "检查更新中" : "检查更新"} />
        </Pressable>
        <Pressable
          disabled={pendingActions.connect}
          onPress={onConnect}
          style={({ pressed }) => buttonFeedback([styles.secondaryButton, pendingActions.connect && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pendingActions.connect} text={connected ? "重新连接" : "连接"} />
        </Pressable>
        <Pressable
          disabled={pendingActions.models}
          onPress={onRefreshModels}
          style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.models && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pendingActions.models} text="刷新模型" />
        </Pressable>
        <Pressable
          disabled={pendingActions.skills}
          onPress={onRefreshSkills}
          style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.skills && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pendingActions.skills} text="刷新技能" />
        </Pressable>
        <Pressable
          disabled={!connected || mcp.reloading}
          onPress={mcp.reload}
          style={({ pressed }) => buttonFeedback([styles.settingAction, (!connected || mcp.reloading) && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={mcp.reloading} text={mcp.reloading ? "重载中" : "重载 MCP"} />
        </Pressable>
        <Pressable
          disabled={pendingActions.sessions}
          onPress={onRefreshSessions}
          style={({ pressed }) => buttonFeedback([styles.settingAction, pendingActions.sessions && styles.disabledButton], pressed)}
        >
          <ButtonContent color={palette.ink1} loading={pendingActions.sessions} text="刷新会话" />
        </Pressable>
      </View>
      {mcp.reloadMessage ? <EmptyBox text={mcp.reloadMessage} /> : null}
    </View>
  );

  const buildIntentConfigPayload = (forTest = false): IntentConfigPayload | null => {
    const strategy = normalizeIntentStrategy(intentStrategy);
    const rawBaseURL = intentBaseURL.trim().replace(/\/+$/, "");
    const rawModel = intentModel.trim();
    const apiKey = intentAPIKey.trim();
    const rawPlanConfidence = Number(intentPlanConfidence.trim());
    const rawExecuteConfidence = Number(intentExecuteConfidence.trim());
    const requireJevValidation = forTest || strategy === "jev";

    const fallbackBaseURL = (intentConfig?.base_url || defaultIntentConfig.base_url).trim().replace(/\/+$/, "");
    const fallbackModel = (intentConfig?.model || defaultIntentConfig.model).trim();
    const fallbackPlan = intentConfig?.plan_confidence ?? defaultIntentConfig.plan_confidence;
    const fallbackExecute = intentConfig?.execute_confidence ?? defaultIntentConfig.execute_confidence;

    const baseURL = requireJevValidation
      ? rawBaseURL
      : rawBaseURL && !validateIntentBaseURL(rawBaseURL)
        ? rawBaseURL
        : fallbackBaseURL;
    const model = requireJevValidation ? rawModel : rawModel || fallbackModel;

    const isConfidencePairValid =
      Number.isFinite(rawPlanConfidence) &&
      Number.isFinite(rawExecuteConfidence) &&
      rawPlanConfidence > 0 &&
      rawPlanConfidence <= 1 &&
      rawExecuteConfidence > 0 &&
      rawExecuteConfidence <= 1 &&
      rawPlanConfidence <= rawExecuteConfidence;

    const planConfidence = requireJevValidation || isConfidencePairValid ? rawPlanConfidence : fallbackPlan;
    const executeConfidence = requireJevValidation || isConfidencePairValid ? rawExecuteConfidence : fallbackExecute;

    if (requireJevValidation) {
      if (!baseURL) {
        setIntentFormError("Base URL 不能为空（例如 https://api.typesafe.ai）。");
        return null;
      }
      const baseValidationError = validateIntentBaseURL(baseURL);
      if (baseValidationError) {
        setIntentFormError(baseValidationError);
        return null;
      }
      if (!model) {
        setIntentFormError("Jev model 不能为空（例如 jev-latest）。");
        return null;
      }
      if (
        !Number.isFinite(planConfidence) ||
        !Number.isFinite(executeConfidence) ||
        planConfidence <= 0 ||
        planConfidence > 1 ||
        executeConfidence <= 0 ||
        executeConfidence > 1
      ) {
        setIntentFormError("plan_confidence 与 execute_confidence 必须在 (0, 1] 范围内。");
        return null;
      }
      if (planConfidence > executeConfidence) {
        setIntentFormError("plan_confidence 不能大于 execute_confidence。");
        return null;
      }

      const hasSavedAPIKey = Boolean(intentConfig?.has_api_key);
      const effectiveHasAPIKey = Boolean(apiKey) || (hasSavedAPIKey && !intentClearAPIKey);
      if (!effectiveHasAPIKey) {
        setIntentFormError(
          forTest
            ? "测试连接需要提供 API Key（请输入密钥，或保留服务端已保存的密钥）。"
            : "启用 Jev 远程判断策略必须配置 API Key（请输入新密钥或保留已保存密钥）。",
        );
        return null;
      }
    }

    setIntentFormError("");
    const payload: IntentConfigPayload = {
      strategy,
      base_url: baseURL,
      model,
      plan_confidence: Number(planConfidence.toFixed(4)),
      execute_confidence: Number(executeConfidence.toFixed(4)),
    };
    if (!forTest && intentClearAPIKey && !apiKey) {
      payload.clear_api_key = true;
    } else if (apiKey) {
      payload.api_key = apiKey;
    }
    return payload;
  };

  const handleSaveIntentConfig = () => {
    const payload = buildIntentConfigPayload(false);
    if (!payload) {
      return;
    }
    onClearIntentConfigFeedback();
    const sent = onSaveIntentConfig(payload);
    if (sent) {
      // 提交后立即清空输入态中的明文密钥，严禁在界面中驻留或回显
      setIntentAPIKey("");
    }
  };

  const handleTestIntentConfig = () => {
    const payload = buildIntentConfigPayload(true);
    if (!payload) {
      return;
    }
    onClearIntentConfigFeedback();
    onTestIntentConfig(payload);
  };

  const confirmClearIntentTraces = () => {
    const targetSessionID = effectiveTraceSessionID;
    const title = targetSessionID ? "清理当前筛选会话记录？" : "清理全部判断记录？";
    const message = targetSessionID
      ? `确定清理会话 #${shortID(targetSessionID)} 的判断记录吗？此操作不可恢复。`
      : "确定清理所有会话的 Jev 意图判断记录吗？此操作不可恢复。";
    const runClear = () => {
      onClearIntentTraceFeedback();
      setSelectedTraceID("");
      onClearIntentTraces(targetSessionID || undefined);
    };

    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      if (window.confirm(`${title}\n${message}`)) {
        runClear();
      }
      return;
    }
    Alert.alert(title, message, [
      { text: "取消", style: "cancel" },
      { text: "确认清理", style: "destructive", onPress: runClear },
    ]);
  };

  const intentBusy = intentConfigLoading || intentConfigSaving || intentConfigTesting;
  const traceBusy = intentTraceListLoading || intentTraceClearing;
  const autoPlanOverviewItems = buildAutoPlanOverviewItems(effectiveIntentConfig, intentStrategy);
  const matchedFilterSession = sessions.find((sess) => sess.id === traceCustomSessionID.trim());
  const isJevConfigured = Boolean(effectiveIntentConfig.has_api_key && effectiveIntentConfig.strategy === "jev");
  const showJevForm = jevConfigExpanded || !isJevConfigured || Boolean(intentFormError || intentConfigError);
  const activeAutoPlanTab: "config" | "traces" = intentStrategy === "jev" ? autoPlanTab : "config";

  const autoPlanSection = (
    <View style={styles.sectionStack}>
      {/* 顶部概览卡片 */}
      <View style={styles.autoPlanHeroCard}>
        <View style={styles.autoPlanHeroTop}>
          <IconBox label="AP" />
          <Text numberOfLines={1} style={[styles.settingTitle, styles.autoPlanHeroTitle]}>自动规划</Text>
          <Pressable
            disabled={!clientToken || intentBusy}
            onPress={() => {
              onClearIntentConfigFeedback();
              onRequestIntentConfig();
              if (intentStrategy === "jev") {
                onRequestIntentTraces(effectiveTraceSessionID);
              }
            }}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.settingAction, styles.autoPlanHeroAction, (!clientToken || intentBusy) && styles.disabledButton],
                pressed,
              )
            }
          >
            <ButtonContent color={palette.ink1} loading={intentConfigLoading} text={intentConfigLoading ? "读取中" : "刷新配置"} />
          </Pressable>
        </View>
        <View style={styles.autoPlanOverviewGrid}>
          {autoPlanOverviewItems.map((item) => (
            <View key={item.label} style={styles.autoPlanOverviewChip}>
              <Text style={styles.autoPlanOverviewLabel}>{item.label}</Text>
              <Text style={styles.autoPlanOverviewValue}>{item.value}</Text>
            </View>
          ))}
        </View>
      </View>

      {intentStrategy === "jev" ? (
        <Segmented
          accessibilityLabel="自动规划视图"
          onChange={setAutoPlanTab}
          options={[
            { key: "config", label: "策略与配置" },
            { key: "traces", label: intentTraces.length > 0 ? `判断记录 (${intentTraces.length})` : "判断记录" },
          ]}
          value={activeAutoPlanTab}
        />
      ) : null}

      {activeAutoPlanTab === "config" ? (
      <>
      {/* 三选一策略选择 */}
      <View style={styles.controlBlock}>
        <View style={styles.controlHeader}>
          <View style={styles.flex}>
            <Text style={styles.controlTitle}>自动规划策略（三选一）</Text>
            <Text style={styles.settingMeta}>
              选择发送消息时如何判断是否先生成计划；Jev 为独立意图分类模型，聊天卡片会展示判断进度与结果。
            </Text>
          </View>
          {intentConfigSaving ? <ButtonContent color={palette.ink2} loading text="保存中" /> : null}
        </View>

        <View style={styles.permissionStack}>
          {intentStrategies.map((item) => {
            const selected = intentStrategy === item.strategy;
            const savedActive = effectiveIntentConfig.strategy === item.strategy;
            return (
              <Pressable
                key={item.strategy}
                disabled={intentBusy}
                onPress={() => {
                  setIntentStrategy(item.strategy);
                  setIntentFormError("");
                  onClearIntentConfigFeedback();
                  if (item.strategy !== "jev" && clientToken && effectiveIntentConfig.strategy !== item.strategy) {
                    onSaveIntentConfig({
                      strategy: item.strategy,
                      base_url: intentBaseURL.trim() || effectiveIntentConfig.base_url,
                      model: intentModel.trim() || effectiveIntentConfig.model,
                      plan_confidence: Number(intentPlanConfidence) || effectiveIntentConfig.plan_confidence,
                      execute_confidence: Number(intentExecuteConfidence) || effectiveIntentConfig.execute_confidence,
                    });
                  }
                }}
                style={({ pressed }) =>
                  buttonFeedback(
                    [
                      styles.permissionCard,
                      selected && styles.permissionCardActive,
                      intentBusy && styles.disabledButton,
                    ],
                    pressed,
                  )
                }
              >
                <View style={styles.flex}>
                  <View style={[styles.row, { flexWrap: "wrap" }]}>
                    <Feather color={palette.ink1} name={item.icon} size={14} />
                    <Text style={styles.permissionCardTitle}>
                      {item.label}
                    </Text>
                    <View style={styles.recommendBadge}>
                      <Text style={styles.recommendBadgeText}>{item.badge}</Text>
                    </View>
                  </View>
                  <Text style={styles.permissionCardMeta}>{item.meta}</Text>
                </View>

                {savedActive ? (
                  <View style={styles.intentSavedBadge}>
                    <Text style={styles.intentSavedBadgeText}>当前生效</Text>
                  </View>
                ) : selected ? (
                  <View style={styles.permissionActiveBadge}>
                    <Text style={styles.permissionActiveBadgeText}>待保存</Text>
                  </View>
                ) : (
                  <View style={styles.permissionSelectBtn}>
                    <Text style={styles.permissionSelectBtnText}>选择</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>

        {intentStrategy !== "jev" && effectiveIntentConfig.strategy !== intentStrategy ? (
          <View style={styles.row}>
            <Pressable
              disabled={!clientToken || intentBusy}
              onPress={handleSaveIntentConfig}
              style={({ pressed }) =>
                buttonFeedback(
                  [styles.secondaryButton, (!clientToken || intentBusy) && styles.disabledButton],
                  pressed,
                )
              }
            >
              <ButtonContent
                color={palette.ink1}
                loading={intentConfigSaving}
                text={intentConfigSaving ? "保存中..." : "保存当前策略"}
              />
            </Pressable>
          </View>
        ) : null}

        {intentStrategy !== "jev" && (intentFormError || intentConfigMessage) ? (
          <Text
            style={
              intentFormError || intentConfigError
                ? styles.generationMessage
                : styles.generationSuccess
            }
          >
            {intentFormError || intentConfigMessage}
          </Text>
        ) : null}
      </View>

      {/* 仅当选中 Jev 策略时，展开 Jev 远程判断配置（已配置完成时默认收为紧凑摘要卡） */}
      {intentStrategy === "jev" ? (
          <View style={styles.controlBlock}>
            <View style={styles.controlHeader}>
              <View style={[styles.flex, { minWidth: 160 }]}>
                <Text style={styles.controlTitle}>Jev 意图分类配置</Text>
                <Text style={styles.settingMeta}>
                  {showJevForm
                    ? "配置服务地址、密钥、模型与置信度阈值；支持用未保存的表单值直接测试连接。"
                    : "已就绪；点击「修改配置」展开完整参数。"}
                </Text>
              </View>
          <View
            style={[
              styles.intentKeyStatusPill,
              intentClearAPIKey
                ? styles.intentKeyStatusWarn
                : effectiveIntentConfig.has_api_key
                  ? styles.intentKeyStatusGood
                  : styles.intentKeyStatusQuiet,
            ]}
          >
            <Text style={styles.intentKeyStatusText}>
              {intentClearAPIKey
                ? "待清除密钥"
                : effectiveIntentConfig.has_api_key
                  ? "已配置密钥"
                  : "未配置密钥"}
            </Text>
          </View>
        </View>

        {!showJevForm ? (
          <View style={styles.sectionStack}>
            <View style={styles.jevConfigSummaryBox}>
              <Text numberOfLines={1} style={styles.jevConfigSummaryLine}>
                服务地址：{formatReadableBaseURL(effectiveIntentConfig.base_url)}
              </Text>
              <Text style={styles.jevConfigSummaryMeta}>
                模型：{effectiveIntentConfig.model} · 规划 {effectiveIntentConfig.plan_confidence} · 直执 {effectiveIntentConfig.execute_confidence}
              </Text>
            </View>
            <View style={styles.row}>
              <Pressable
                disabled={intentBusy}
                onPress={() => setJevConfigExpanded(true)}
                style={({ pressed }) =>
                  buttonFeedback([styles.secondaryButton, intentBusy && styles.disabledButton], pressed)
                }
              >
                <ButtonContent color={palette.ink1} text="修改配置" />
              </Pressable>
              <Pressable
                disabled={!clientToken || intentBusy}
                onPress={handleTestIntentConfig}
                style={({ pressed }) =>
                  buttonFeedback(
                    [styles.primaryActionButton, styles.intentTestButton, (!clientToken || intentBusy) && styles.disabledButton],
                    pressed,
                  )
                }
              >
                <ButtonContent
                  color={palette.ink1}
                  loading={intentConfigTesting}
                  text={intentConfigTesting ? "测试中..." : "测试连接"}
                />
              </Pressable>
              <Pressable
                onPress={() => setAutoPlanTab("traces")}
                style={({ pressed }) => buttonFeedback(styles.settingAction, pressed)}
              >
                <ButtonContent color={palette.ink1} text="查看记录" />
              </Pressable>
            </View>
          </View>
        ) : (
        <>

        {/* Base URL */}
        <View style={styles.generationField}>
          <View style={styles.generationFieldHeader}>
            <Text style={styles.generationLabel}>Base URL (base_url)</Text>
            <Text style={styles.generationMeta}>默认 https://api.typesafe.ai</Text>
          </View>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!intentBusy}
            onChangeText={(value) => {
              setIntentBaseURL(value);
              setIntentFormError("");
            }}
            placeholder="https://api.typesafe.ai"
            placeholderTextColor={palette.ink4}
            style={styles.input}
            value={intentBaseURL}
          />
          <Text style={styles.generationMeta}>
            远程请求路径为 {"${BaseURL}/v1/systemone"}；非本地地址必须使用 HTTPS。
          </Text>
        </View>

        {/* API Key */}
        <View style={styles.generationField}>
          <View style={styles.generationFieldHeader}>
            <Text style={styles.generationLabel}>API Key (api_key)</Text>
            <View style={styles.intentKeyHeaderActions}>
              <Text style={styles.generationEffective}>
                {intentAPIKey.trim()
                  ? "将保存新密钥"
                  : intentClearAPIKey
                    ? "保存后清除"
                    : effectiveIntentConfig.has_api_key
                      ? "已配置"
                      : "未配置"}
              </Text>
              <Pressable
                disabled={intentBusy}
                onPress={() => {
                  const nextClear = !intentClearAPIKey;
                  setIntentClearAPIKey(nextClear);
                  if (nextClear) {
                    setIntentAPIKey("");
                  }
                  setIntentFormError("");
                }}
                style={({ pressed }) =>
                  buttonFeedback(
                    [
                      styles.intentKeyClearBtn,
                      intentClearAPIKey && styles.modelActionDanger,
                      intentBusy && styles.disabledButton,
                    ],
                    pressed,
                  )
                }
              >
                <Text style={styles.intentKeyClearBtnText}>
                  {intentClearAPIKey ? "取消清除" : "清除密钥"}
                </Text>
              </Pressable>
            </View>
          </View>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!intentBusy}
            onChangeText={(value) => {
              setIntentAPIKey(value);
              if (value.trim()) {
                setIntentClearAPIKey(false);
              }
              setIntentFormError("");
            }}
            placeholder={
              intentClearAPIKey
                ? "已标记清除；输入新密钥将覆盖"
                : effectiveIntentConfig.has_api_key
                  ? "留空保留现有密钥，输入新值可更新"
                  : "输入 Jev API 密钥（不会回显）"
            }
            placeholderTextColor={palette.ink3}
            secureTextEntry
            style={styles.input}
            value={intentAPIKey}
          />
          <Text style={styles.generationMeta}>
            密钥仅保存在服务端且不会回显；留空保存将保留现有密钥，点击「清除密钥」并保存后移除。
          </Text>
        </View>

        {/* Model */}
        <View style={styles.generationField}>
          <View style={styles.generationFieldHeader}>
            <Text style={styles.generationLabel}>模型名称 (model)</Text>
            <Text style={styles.generationMeta}>默认 jev-latest</Text>
          </View>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!intentBusy}
            onChangeText={(value) => {
              setIntentModel(value);
              setIntentFormError("");
            }}
            placeholder="jev-latest"
            placeholderTextColor={palette.ink4}
            style={styles.input}
            value={intentModel}
          />
        </View>

        {/* Confidence Thresholds */}
        <View style={styles.thresholdGrid}>
          <View style={[styles.generationField, styles.thresholdCol]}>
            <View style={styles.generationFieldHeader}>
              <Text style={styles.generationLabel}>规划阈值</Text>
              <Text style={styles.generationMeta}>默认 0.55</Text>
            </View>
            <TextInput
              editable={!intentBusy}
              keyboardType="decimal-pad"
              onChangeText={(value) => {
                setIntentPlanConfidence(value);
                setIntentFormError("");
              }}
              placeholder="0.55"
              placeholderTextColor={palette.ink3}
              style={styles.input}
              value={intentPlanConfidence}
            />
            <Text style={styles.generationMeta}>≥ 该值先出计划</Text>
          </View>

          <View style={[styles.generationField, styles.thresholdCol]}>
            <View style={styles.generationFieldHeader}>
              <Text style={styles.generationLabel}>直执阈值</Text>
              <Text style={styles.generationMeta}>默认 0.85</Text>
            </View>
            <TextInput
              editable={!intentBusy}
              keyboardType="decimal-pad"
              onChangeText={(value) => {
                setIntentExecuteConfidence(value);
                setIntentFormError("");
              }}
              placeholder="0.85"
              placeholderTextColor={palette.ink3}
              style={styles.input}
              value={intentExecuteConfidence}
            />
            <Text style={styles.generationMeta}>≥ 该值恢复计划</Text>
          </View>
        </View>

        {/* 保存与测试连接按钮 */}
        <View style={styles.row}>
          <Pressable
            disabled={!clientToken || intentBusy}
            onPress={handleSaveIntentConfig}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.secondaryButton, (!clientToken || intentBusy) && styles.disabledButton],
                pressed,
              )
            }
          >
            <ButtonContent
              color={palette.ink1}
              loading={intentConfigSaving}
              text={intentConfigSaving ? "保存中..." : "保存配置"}
            />
          </Pressable>

          <Pressable
            disabled={!clientToken || intentBusy}
            onPress={handleTestIntentConfig}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.primaryActionButton, styles.intentTestButton, (!clientToken || intentBusy) && styles.disabledButton],
                pressed,
              )
            }
          >
            <ButtonContent
              color={palette.ink1}
              loading={intentConfigTesting}
              text={intentConfigTesting ? "测试中..." : "测试连接"}
            />
          </Pressable>

          <Pressable
            disabled={intentBusy}
            onPress={() => {
              setIntentBaseURL(defaultIntentConfig.base_url);
              setIntentModel(defaultIntentConfig.model);
              setIntentPlanConfidence(String(defaultIntentConfig.plan_confidence));
              setIntentExecuteConfidence(String(defaultIntentConfig.execute_confidence));
              setIntentClearAPIKey(false);
              setIntentFormError("");
            }}
            style={({ pressed }) =>
              buttonFeedback([styles.settingAction, intentBusy && styles.disabledButton], pressed)
            }
          >
            <ButtonContent color={palette.ink1} text="恢复默认" />
          </Pressable>

          {isJevConfigured ? (
            <Pressable
              disabled={intentBusy}
              onPress={() => setJevConfigExpanded(false)}
              style={({ pressed }) =>
                buttonFeedback([styles.settingAction, intentBusy && styles.disabledButton], pressed)
              }
            >
              <ButtonContent color={palette.ink2} text="收起" />
            </Pressable>
          ) : null}
        </View>
        </>
        )}

        {intentTestResult ? (
          <View
            style={[
              styles.intentTestBanner,
              intentTestResult.success ? styles.intentTestBannerSuccess : styles.intentTestBannerError,
            ]}
          >
            <View style={styles.rowCompact}>
              <Feather
                color={intentTestResult.success ? palette.ok : palette.err}
                name={intentTestResult.success ? "check-circle" : "x-circle"}
                size={15}
              />
              <Text style={styles.intentTestBannerTitle}>
                {intentTestResult.success ? "Jev 连接测试通过" : "Jev 连接测试失败"}
              </Text>
            </View>
            <Text style={styles.intentTestBannerMeta}>
              success={String(intentTestResult.success)} · latency_ms={intentTestResult.latency_ms} ms
            </Text>
          </View>
        ) : null}

        {intentFormError || intentConfigMessage ? (
          <Text
            style={
              intentFormError || intentConfigError
                ? styles.generationMessage
                : styles.generationSuccess
            }
          >
            {intentFormError || intentConfigMessage}
          </Text>
        ) : null}
      </View>
      ) : null}
      </>
      ) : null}

      {intentStrategy === "jev" && activeAutoPlanTab === "traces" ? (
      /* 判断记录列表与详情 (Intent Traces) */
      <View style={styles.controlBlock}>
        <View style={styles.sectionStack}>
          <View>
            <Text style={styles.controlTitle}>判断记录 (Intent Traces)</Text>
            <Text style={styles.settingMeta}>
              展示 Jev 每次判断的输入摘要、识别结果、置信度与后续处理方式；模型、耗时和 HTTP 状态保留为排查信息。
            </Text>
          </View>
          <View style={styles.rowCompact}>
            <Pressable
              disabled={!clientToken || traceBusy}
              onPress={() => {
                onClearIntentTraceFeedback();
                onRequestIntentTraces(effectiveTraceSessionID);
              }}
              style={({ pressed }) =>
                buttonFeedback(
                  [styles.secondaryActionButton, (!clientToken || traceBusy) && styles.disabledButton],
                  pressed,
                )
              }
            >
              <ButtonContent
                color={palette.ink1}
                loading={intentTraceListLoading}
                text={intentTraceListLoading ? "加载中" : "刷新记录"}
              />
            </Pressable>
            <Pressable
              disabled={!clientToken || traceBusy}
              onPress={confirmClearIntentTraces}
              style={({ pressed }) =>
                buttonFeedback(
                  [styles.heroDeleteBtn, styles.intentClearBtn, (!clientToken || traceBusy) && styles.disabledButton],
                  pressed,
                )
              }
            >
              <ButtonContent
                color={palette.ink1}
                loading={intentTraceClearing}
                text={
                  intentTraceClearing
                    ? "清理中"
                    : effectiveTraceSessionID
                      ? "清理该会话记录"
                      : "清理全部记录"
                }
              />
            </Pressable>
          </View>
        </View>

        {/* 会话筛选栏 */}
        <View style={styles.segmentRow}>
          <Pressable
            disabled={traceBusy}
            onPress={() => {
              setTraceFilterMode("all");
              setSelectedTraceID("");
              onClearIntentTraceFeedback();
            }}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.presetChip, traceFilterMode === "all" && styles.segmentActive, traceBusy && styles.disabledButton],
                pressed,
              )
            }
          >
            <Text style={styles.segmentTitle}>全部会话</Text>
          </Pressable>

          <Pressable
            disabled={traceBusy || !sessionID.trim()}
            onPress={() => {
              setTraceFilterMode("current");
              setSelectedTraceID("");
              onClearIntentTraceFeedback();
            }}
            style={({ pressed }) =>
              buttonFeedback(
                [
                  styles.presetChip,
                  traceFilterMode === "current" && styles.segmentActive,
                  (traceBusy || !sessionID.trim()) && styles.disabledButton,
                ],
                pressed,
              )
            }
          >
            <Text style={styles.segmentTitle}>
              当前会话{sessionID ? ` (#${shortID(sessionID)})` : ""}
            </Text>
          </Pressable>

          <Pressable
            disabled={traceBusy}
            onPress={() => {
              setTraceFilterMode("custom");
              if (!traceCustomSessionID && sessionID) {
                setTraceCustomSessionID(sessionID);
              }
              setSelectedTraceID("");
              onClearIntentTraceFeedback();
            }}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.presetChip, traceFilterMode === "custom" && styles.segmentActive, traceBusy && styles.disabledButton],
                pressed,
              )
            }
          >
            <Text style={styles.segmentTitle}>指定会话筛选</Text>
          </Pressable>
        </View>

        {traceFilterMode === "custom" ? (
          <View style={styles.sectionStack}>
            {matchedFilterSession ? (
              <View style={styles.traceFilterMatchedRow}>
                <Text numberOfLines={1} style={styles.traceFilterMatchedText}>
                  已选会话：{matchedFilterSession.title || "未命名会话"} · #{shortID(matchedFilterSession.id)}
                </Text>
                <Pressable
                  disabled={traceBusy}
                  onPress={() => {
                    setTraceCustomSessionID("");
                    setSelectedTraceID("");
                  }}
                  style={({ pressed }) => buttonFeedback(styles.traceFilterClearBtn, pressed)}
                >
                  <Text style={styles.traceFilterClearText}>清空</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={styles.row}>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                onBlur={() => setTraceFilterFocused(false)}
                onChangeText={setTraceCustomSessionID}
                onFocus={() => setTraceFilterFocused(true)}
                placeholder="输入要筛选的 session_id"
                placeholderTextColor={palette.ink3}
                selection={!traceFilterFocused && traceCustomSessionID ? { start: 0, end: 0 } : undefined}
                style={[styles.input, styles.flex, styles.traceSessionInput]}
                value={traceCustomSessionID}
              />
              <Pressable
                disabled={!clientToken || traceBusy}
                onPress={() => {
                  setSelectedTraceID("");
                  onRequestIntentTraces(traceCustomSessionID.trim());
                }}
                style={({ pressed }) =>
                  buttonFeedback(
                    [styles.secondaryButton, (!clientToken || traceBusy) && styles.disabledButton],
                    pressed,
                  )
                }
              >
                <ButtonContent color={palette.ink1} loading={intentTraceListLoading} text="查询" />
              </Pressable>
            </View>
            {sessions.length > 0 ? (
              <ScrollView
                contentContainerStyle={styles.traceSessionChipRow}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                {sessions.slice(0, 8).map((sess) => {
                  const activeChip = traceCustomSessionID.trim() === sess.id;
                  return (
                    <Pressable
                      key={sess.id}
                      onPress={() => {
                        setTraceCustomSessionID(sess.id);
                        setSelectedTraceID("");
                      }}
                      style={({ pressed }) =>
                        buttonFeedback(
                          [styles.modelAction, styles.traceSessionChip, activeChip && styles.modelActionActive],
                          pressed,
                        )
                      }
                    >
                      <Text numberOfLines={1} style={styles.modelActionText}>
                        {sess.title ? `${sess.title.slice(0, 10)} ` : ""}#{shortID(sess.id)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        {intentTraceMessage ? (
          <Text style={intentTraceError ? styles.generationMessage : styles.generationSuccess}>
            {intentTraceMessage}
          </Text>
        ) : null}

        {intentTraceListLoading ? (
          <View style={styles.generationLoading}>
            <ButtonContent color={palette.ink2} loading text="正在加载判断记录列表 (intent_trace_list)..." />
          </View>
        ) : null}

        {!intentTraceListLoading && intentTraces.length === 0 ? (
          <EmptyBox
            text={
              clientToken
                ? effectiveTraceSessionID
                  ? `会话 #${shortID(effectiveTraceSessionID)} 暂无 Jev 判断记录。`
                  : "暂无 Jev 判断记录。点击上方「测试连接」或在启用 Jev 策略后发送消息即可产生记录。"
                : "先完成配对并连接 Agent，再查看判断记录。"
            }
          />
        ) : null}

        {intentTraces.length > 0 ? (
          <View style={styles.skillList}>
            {intentTraces.map((trace) => {
              const isExpanded = selectedTraceID === trace.trace_id;
              const detail = intentTraceDetails[trace.trace_id] || trace;
              const detailLoading = intentTraceDetailLoadingID === trace.trace_id;
              const detailError = intentTraceDetailErrors[trace.trace_id] || "";
              const hasFullDetail = Boolean(intentTraceDetails[trace.trace_id]);
              const requestView = summarizeJevRequest(detail.request_body);
              const responseView = summarizeJevResponse(detail.response_body);
              const displayChoice = detail.choice || responseView.choice;
              const displayConfidence = typeof detail.confidence === "number" ? detail.confidence : responseView.confidence;

              return (
                <View
                  key={trace.trace_id}
                  style={[styles.intentTraceCard, isExpanded && styles.intentTraceCardActive]}
                >
                  <Pressable
                    onPress={() => {
                      if (isExpanded) {
                        setSelectedTraceID("");
                        return;
                      }
                      setSelectedTraceID(trace.trace_id);
                      onRequestIntentTraceDetail(trace.trace_id);
                    }}
                    style={({ pressed }) => buttonFeedback(styles.intentTraceHeaderBtn, pressed)}
                  >
                    <View style={styles.intentTraceTopRow}>
                      <View style={styles.intentTraceBadges}>
                        <View style={[styles.intentStatusBadge, traceStatusBadgeStyle(trace.status, styles)]}>
                          <Text numberOfLines={1} style={styles.intentStatusBadgeText}>
                            {traceStatusLabel(trace.status)}
                          </Text>
                        </View>
                        <View style={styles.intentRouteBadge}>
                          <Text numberOfLines={1} style={styles.intentRouteBadgeText}>
                            {intentActionLabel(trace.route || trace.action)}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.intentTraceTimeText}>
                        {formatTraceTime(trace.created_at)} · {trace.duration_ms ?? 0} ms
                      </Text>
                    </View>

                    <View style={styles.intentTraceSummaryRow}>
                      <Text numberOfLines={1} style={styles.intentTraceConclusion}>
                        {intentChoiceLabel(trace.choice)}
                      </Text>
                      <Text style={styles.intentTraceConfidence}>
                        {typeof trace.confidence === "number" ? `置信度 ${(trace.confidence * 100).toFixed(0)}%` : "置信度 -"}
                      </Text>
                    </View>
                    {trace.error_code || (trace.status !== "succeeded" && trace.status !== "started" && !trace.choice) ? (
                      <Text numberOfLines={2} style={styles.intentTraceErrorText}>
                        {intentTraceErrorLabel(trace.status, trace.error_code, trace.response_body)}
                      </Text>
                    ) : null}

                    <View style={styles.intentTraceFooterRow}>
                      <Text numberOfLines={1} style={styles.skillPath}>
                        模型：{trace.response_model || trace.requested_model || "-"} · HTTP {trace.http_status || "-"}
                      </Text>
                      <View style={styles.rowCompact}>
                        <Text style={styles.checkpointToggle}>
                          {isExpanded ? "收起详情" : "查看详情"}
                        </Text>
                        <Feather color={palette.cyan} name={isExpanded ? "chevron-up" : "chevron-down"} size={13} />
                      </View>
                    </View>
                  </Pressable>

                  {isExpanded ? (
                    <View style={styles.intentTraceDetailBox}>
                      <View style={styles.contextSummaryHeader}>
                        <Text style={styles.compactTitle}>
                          判断详情 · #{formatReadableID(trace.trace_id)}
                        </Text>
                        <View style={styles.rowCompact}>
                          {detail.request_body || detail.response_body ? (
                            <Pressable
                              onPress={() => setRawPayloadTrace(detail)}
                              style={({ pressed }) => buttonFeedback(styles.modelAction, pressed)}
                            >
                              <Text style={styles.modelActionText}>查看原始 JSON</Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            disabled={detailLoading}
                            onPress={() => onRequestIntentTraceDetail(trace.trace_id)}
                            style={({ pressed }) =>
                              buttonFeedback(
                                [styles.modelAction, detailLoading && styles.disabledButton],
                                pressed,
                              )
                            }
                          >
                            <Text style={styles.modelActionText}>
                              {detailLoading ? "请求中..." : "刷新详情"}
                            </Text>
                          </Pressable>
                        </View>
                      </View>

                      {detailLoading ? (
                        <View style={styles.contextLoadingRow}>
                          <ButtonContent color={palette.ink2} loading text="正在加载判断详情…" />
                        </View>
                      ) : null}

                      {detailError ? (
                        <View style={styles.sectionStack}>
                          <Text style={styles.generationMessage}>{detailError}</Text>
                          <Pressable
                            onPress={() => onRequestIntentTraceDetail(trace.trace_id)}
                            style={({ pressed }) => buttonFeedback(styles.secondaryActionButton, pressed)}
                          >
                            <Text style={styles.closeButtonText}>重试获取详情</Text>
                          </Pressable>
                        </View>
                      ) : null}

                      <View style={styles.hashGrid}>
                        <HashPill copyable kind="id" label="Trace ID" value={detail.trace_id} />
                        <HashPill copyable kind="id" label="Session ID" value={detail.session_id || "无"} />
                        <HashPill copyable kind="id" label="Request ID" value={detail.request_id || "无"} />
                        <HashPill copyable fullWidth kind="url" label="Base URL" value={detail.base_url} />
                      </View>

                      <View style={styles.triggerRow}>
                        <Text style={styles.triggerChip}>
                          请求模型: {detail.requested_model || "-"}
                        </Text>
                        <Text style={styles.triggerChip}>
                          响应模型: {detail.response_model || "-"}
                        </Text>
                        <Text style={styles.triggerChip}>
                          后续处理：{intentActionLabel(detail.route || detail.action)}
                        </Text>
                      </View>

                      {detail.response_truncated ? (
                        <Text style={styles.generationMessage}>
                          响应内容较长，服务端已安全截断。
                        </Text>
                      ) : null}

                      <View style={styles.contextSummaryBox}>
                        <View style={styles.contextSummaryHeader}>
                          <Text style={styles.compactTitle}>Jev 收到的判断内容</Text>
                          <Text style={styles.compactBadge}>本轮输入</Text>
                        </View>
                        {requestView.input ? (
                          <View style={styles.sectionStack}>
                            <Text selectable style={styles.contextSummaryText}>
                              {requestView.input.length > 320 && !expandedTraceInputs[trace.trace_id]
                                ? `${requestView.input.slice(0, 320)}…`
                                : requestView.input}
                            </Text>
                            {requestView.input.length > 320 ? (
                              <Pressable
                                onPress={() =>
                                  setExpandedTraceInputs((current) => ({
                                    ...current,
                                    [trace.trace_id]: !current[trace.trace_id],
                                  }))
                                }
                                style={({ pressed }) => buttonFeedback(styles.traceExpandInputBtn, pressed)}
                              >
                                <Text style={styles.checkpointToggle}>
                                  {expandedTraceInputs[trace.trace_id] ? "收起全文" : "展开全文"}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        ) : (
                          <Text style={styles.contextSummaryEmpty}>
                            {detailLoading ? "正在读取用户请求…" : hasFullDetail ? "没有可显示的用户请求。" : "等待详情返回…"}
                          </Text>
                        )}
                        {requestView.recentMessages.length > 0 ? (
                          <View style={styles.sectionStack}>
                            <Text style={styles.compactBadge}>参考的近期对话</Text>
                            {requestView.recentMessages.map((message, index) => (
                              <Text key={`${index}-${message.slice(0, 24)}`} selectable style={styles.contextSummaryText}>{message}</Text>
                            ))}
                          </View>
                        ) : null}
                        {requestView.currentPlan ? (
                          <View style={styles.sectionStack}>
                            <Text style={styles.compactBadge}>当前计划</Text>
                            <Text style={styles.contextSummaryText}>
                              {requestView.currentPlan.exists
                                ? `存在可继续计划 · ${intentPlanStatusLabel(requestView.currentPlan.status)}${typeof requestView.currentPlan.remainingSteps === "number" ? ` · 剩余 ${requestView.currentPlan.remainingSteps} 步` : ""}`
                                : "当前没有可继续的计划"}
                            </Text>
                            {requestView.currentPlan.goal ? <Text style={styles.contextSummaryEmpty}>计划目标：{requestView.currentPlan.goal}</Text> : null}
                          </View>
                        ) : null}
                      </View>

                      <View style={styles.contextSummaryBox}>
                        <View style={styles.contextSummaryHeader}>
                          <Text style={styles.compactTitle}>Jev 的判断结果</Text>
                          <Text style={styles.compactBadge}>{intentTraceStatusLabel(detail.status)}</Text>
                        </View>
                        {displayChoice ? (
                          <View style={styles.sectionStack}>
                            <Text style={styles.contextSummaryText}>{intentChoiceLabel(displayChoice)}</Text>
                            <Text style={styles.contextSummaryEmpty}>
                              {typeof displayConfidence === "number" ? `判断置信度 ${(displayConfidence * 100).toFixed(0)}%` : "服务未返回置信度"}
                            </Text>
                            <Text style={styles.contextSummaryEmpty}>后续处理：{intentActionLabel(detail.route || detail.action)}</Text>
                          </View>
                        ) : (
                          <Text style={styles.contextSummaryEmpty}>
                            {detail.status === "started"
                              ? "等待 Jev 返回判断结果…"
                              : detail.response_body
                                ? intentTraceErrorLabel(detail.status, detail.error_code, detail.response_body)
                                : detailLoading
                                  ? "正在读取判断结果…"
                                  : hasFullDetail
                                    ? intentTraceErrorLabel(detail.status, detail.error_code, detail.response_body)
                                    : "等待详情返回…"}
                          </Text>
                        )}
                        {responseView.message && displayChoice ? <Text style={styles.contextSummaryEmpty}>{responseView.message}</Text> : null}
                        {detail.response_truncated ? <Text style={styles.contextSummaryEmpty}>响应较长，服务端已安全截断。</Text> : null}
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
      ) : null}

      <JevRawPayloadModal
        buttonFeedback={buttonFeedback}
        onClose={() => setRawPayloadTrace(null)}
        requestBody={rawPayloadTrace?.request_body}
        responseBody={rawPayloadTrace?.response_body}
        traceID={rawPayloadTrace?.trace_id || ""}
        truncated={rawPayloadTrace?.response_truncated}
        visible={Boolean(rawPayloadTrace)}
      />
    </View>
  );

  const subagentSection = (
    <SubagentPanel
      buttonFeedback={buttonFeedback}
      definitions={subagentDefinitions}
      message={subagentMessage}
      onApplyTask={onApplySubagentTask}
      onCancelTask={onCancelSubagentTask}
      onCheckTask={onCheckSubagentTask}
      onWaitTask={onWaitSubagentTask}
      onCreateDefinition={onCreateSubagentDefinition}
      onDeleteDefinition={onDeleteSubagentDefinition}
          onDiscardTask={onDiscardSubagentTask}
          onFollowupTask={onFollowupSubagentTask}
          onInspectTask={onInspectSubagentTask}
          onMessageTask={onMessageSubagentTask}
      onResumeTask={onResumeSubagentTask}
      onRefresh={onRefreshSubagents}
      onUpdateDefinition={onUpdateSubagentDefinition}
      pending={pendingActions.subagents}
      sessionID={sessionID}
      tasks={subagentTasks}
      events={subagentEvents}
    />
  );

  const imageModelSection = (
    <ImageModelSettingsSection
      buttonFeedback={buttonFeedback}
      connected={connected}
      defaultModelID={imageModelDefaultID}
      loading={imageModelLoading}
      message={imageModelMessage}
      messageError={imageModelMessageError}
      models={imageModels}
      testResult={imageModelTestResult}
      onRefresh={onRefreshImageModels}
      onAdd={onAddImageModel}
      onUpdate={onUpdateImageModel}
      onTest={onTestImageModel}
      onDelete={onDeleteImageModel}
      onSetEnabled={onSetImageModelEnabled}
      onSetDefault={onSetDefaultImageModel}
      onClearMessage={onClearImageModelMessage}
    />
  );
  const motion = useMotion();
  const sectionContent: Record<SettingsSection, ReactNode> = {
    appearance: <AppearanceSettings />,
    motion: <MotionSettings />,
    autoplan: autoPlanSection,
    connection: relaySection,
    context: contextSection,
    generation: generationSection,
    general: generalSection,
    model: modelSection,
    imageModel: imageModelSection,
    plugin: pluginSection,
    permission: permissionSection,
    session: sessionSection,
    skill: skillSection,
    subagent: subagentSection,
  };

  const relayHost = normalizedRelayURL.replace(/^[a-z]+:\/\//i, "");
  const themeLabel = appTheme.themeMode === "system" ? "跟随系统" : appTheme.isDark ? "深色" : "浅色";
  const accentLabel = accentOptions.find((item) => item.key === appTheme.accent)?.label || "";
  const customMotionCount = Object.keys(motion.settings.customSlots).length;
  const groups = [
    {
      label: "个性化与动效",
      rows: [
        { icon: "sun" as const, key: "appearance" as const, label: "外观与主题", value: `${themeLabel} · ${accentLabel}` },
        {
          icon: "film" as const,
          key: "motion" as const,
          label: "角色动效与 GIF",
          value: customMotionCount > 0 ? `${customMotionCount} 个自定义` : motion.settings.motionEnabled ? "默认" : "已关闭",
        },
      ],
    },
    {
      label: "模型与生成",
      rows: [
        { icon: "cpu" as const, key: "model" as const, label: "聊天模型", value: activeModel ? modelDisplayName(activeModel) : activeSession?.model || "" },
        {
          icon: "image" as const,
          key: "imageModel" as const,
          label: "生图模型",
          value: imageModelSummaryValue({
            connected,
            count: imageModels.length,
            loaded: imageModelLoaded,
            loading: imageModelLoading,
          }),
        },
        { icon: "sliders" as const, key: "generation" as const, label: "生成参数与回复风格" },
      ],
    },
    {
      label: "智能体",
      rows: [
        { icon: "compass" as const, key: "autoplan" as const, label: "自动规划", value: intentStrategies.find((item) => item.strategy === effectiveIntentConfig.strategy)?.label.replace(/\s*\(.*\)$/, "") },
        { icon: "shield" as const, key: "permission" as const, label: "工具权限", value: permissionModeLabel(activePermission) },
        { icon: "users" as const, key: "subagent" as const, label: "子代理" },
        { icon: "tool" as const, key: "skill" as const, label: "技能", value: skills.length ? `${skills.length} 个` : "" },
        { icon: "box" as const, key: "plugin" as const, label: "插件与 MCP", value: plugins.length ? `${plugins.length} 个` : "" },
      ],
    },
    {
      label: "会话",
      rows: [
        { icon: "message-square" as const, key: "session" as const, label: "会话管理" },
        { icon: "layers" as const, key: "context" as const, label: "上下文", value: `${currentWindowK}K` },
      ],
    },
    {
      label: "连接与版本",
      rows: [
        { icon: "server" as const, key: "connection" as const, label: "连接与配对", value: relayHost },
        { icon: "refresh-cw" as const, key: "general" as const, label: "版本与热更新", value: `v${mobileAppVersion}` },
      ],
    },
  ];

  return (
    <View style={styles.settingsRoot}>
      {updateStatusMessage && activeSection !== "general" ? (
        <View style={styles.row}>
          <Text style={[styles.flex, updateStatusError ? styles.generationMessage : styles.generationSuccess]}>{updateStatusMessage}</Text>
          {updateReadyToReload ? (
            <Pressable onPress={() => void Updates.reloadAsync()} style={({ pressed }) => buttonFeedback(styles.primaryActionButton, pressed)}>
              <ButtonContent text="立即重启" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {activeSection ? (
        <View style={styles.sectionStack}>{sectionContent[activeSection]}</View>
      ) : (
        <SettingsHome
          connected={connected}
          deviceID={deviceID}
          groups={groups}
          onOpenSection={onSelectSection}
          relayHost={relayHost}
          versionLabel={versionLabel}
        />
      )}
    </View>
  );
}

const settingIcons: Record<string, FeatherIconName> = { AI: "cpu", AP: "compass", MCP: "box", OTA: "refresh-cw", SK: "tool", WS: "server" };

function IconBox({ label }: { label: string }) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  const icon = settingIcons[label];
  return (
    <View style={styles.settingIconBox}>
      {icon ? <Feather color={palette.ink2} name={icon} size={20} /> : <Text style={styles.settingIconText}>{label}</Text>}
    </View>
  );
}

function GenerationField({
  effective,
  integer = false,
  label,
  modelDefault,
  onChangeText,
  onReset,
  systemDefault,
  value,
}: {
  effective: number;
  integer?: boolean;
  label: string;
  modelDefault: number | null;
  onChangeText: (value: string) => void;
  onReset: () => void;
  systemDefault: number;
  value: string;
}) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  const inheritedValue = modelDefault == null
    ? `模型未设置 · 系统兜底 ${formatNumber(systemDefault)}`
    : `模型默认 ${formatNumber(modelDefault)} · 系统兜底 ${formatNumber(systemDefault)}`;

  return (
    <View style={styles.generationField}>
      <View style={styles.generationFieldHeader}>
        <Text style={styles.generationLabel}>{label}</Text>
        <Text style={styles.generationEffective}>生效 {formatNumber(effective)}</Text>
      </View>
      <View style={styles.generationInputRow}>
        <TextInput
          keyboardType={integer ? "number-pad" : "decimal-pad"}
          onChangeText={onChangeText}
          placeholder="继承"
          placeholderTextColor={palette.ink4}
          style={[styles.input, styles.generationInput]}
          value={value}
        />
        <Pressable onPress={onReset} style={styles.inheritButton}>
          <Text style={styles.inheritButtonText}>继承</Text>
        </Pressable>
      </View>
      <Text style={styles.generationMeta}>{inheritedValue} · 会话覆盖 {value.trim() || "未设置"}</Text>
    </View>
  );
}

function ContextStat({ label, suffix, value }: { label: string; suffix: string; value?: number }) {
  const styles = useThemedStyles(createStyles);
  if (value === undefined || value === null) {
    return null;
  }
  return (
    <View style={styles.contextStat}>
      <Text style={styles.contextValue}>{value ?? "-"}</Text>
      <Text style={styles.contextLabel}>{label} {suffix}</Text>
    </View>
  );
}

function CheckpointDetails({ checkpoint }: { checkpoint: NonNullable<ContextInfo["checkpoint"]> }) {
  const styles = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);
  const data = checkpoint.summary_data;
  const sections: Array<[string, string[] | undefined]> = [
    ["用户偏好与约束", [...(data?.preferences || []), ...(data?.constraints || [])]],
    ["关键决策", data?.decisions],
    ["已完成工作", data?.completed_work],
    ["修改文件", data?.modified_files],
    ["工具与验证", data?.tool_verification],
    ["问题与根因", data?.problems],
    ["未完成任务", data?.open_tasks],
    ["下一步", data?.next_steps],
    ["重要引用", data?.references],
  ];
  return (
    <View style={styles.checkpointBox}>
      <Pressable onPress={() => setExpanded((value) => !value)} style={styles.checkpointHeader}>
        <View style={styles.flex}>
          <Text style={styles.compactTitle}>压缩检查点</Text>
          <Text style={styles.settingMeta}>版本 {checkpoint.version || 0} · 消息 {checkpoint.source_start_message} 至 {checkpoint.source_end_message}（结束索引不含）</Text>
        </View>
        <Text style={styles.checkpointToggle}>{expanded ? "收起" : "展开"}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.checkpointContent}>
          <HashPill label="源历史" value={checkpoint.source_history_hash} />
          {data?.current_goal ? <CheckpointSection title="当前目标" lines={[data.current_goal]} /> : null}
          {sections.map(([title, lines]) => <CheckpointSection key={title} title={title} lines={lines} />)}
        </View>
      ) : null}
    </View>
  );
}

function CheckpointSection({ title, lines }: { title: string; lines?: string[] }) {
  const styles = useThemedStyles(createStyles);
  const visible = lines?.filter((line) => line.trim()) || [];
  if (visible.length === 0) {
    return null;
  }
  return (
    <View style={styles.checkpointSection}>
      <Text style={styles.checkpointSectionTitle}>{title}</Text>
      {visible.map((line, index) => <Text key={`${title}-${index}`} style={styles.checkpointLine}>- {line}</Text>)}
    </View>
  );
}

function HashPill({
  copyable = false,
  fullWidth = false,
  kind = "hash",
  label,
  value,
}: {
  copyable?: boolean;
  fullWidth?: boolean;
  kind?: "hash" | "id" | "url";
  label: string;
  value?: string;
}) {
  const styles = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  const formatted = kind === "url" ? formatReadableBaseURL(trimmed) : formatReadableID(trimmed);
  const canExpand = trimmed !== formatted && trimmed !== "无" && trimmed !== "-";
  const canCopy = copyable && Boolean(trimmed) && trimmed !== "无" && trimmed !== "-";

  const handleCopy = async () => {
    if (!canCopy) {
      return;
    }
    const ok = await copyToClipboard(trimmed);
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
    <View style={[styles.hashPill, fullWidth && styles.hashPillFull]}>
      <Pressable
        disabled={!canExpand}
        onPress={() => setExpanded((prev) => !prev)}
        style={styles.hashContent}
      >
        <Text style={styles.hashLabel}>{label}</Text>
        <Text
          numberOfLines={expanded ? undefined : 1}
          selectable={expanded}
          style={[styles.hashValue, kind === "url" && styles.hashValueMono]}
        >
          {expanded ? trimmed : formatted}
        </Text>
      </Pressable>
      {canCopy ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => void handleCopy()}
          style={styles.hashCopyBtn}
        >
          <Text style={styles.hashCopyText}>{copied ? "已复制" : "复制"}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function EmptyBox({ text }: { text: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

function SummaryTile({
  label,
  tone = "normal",
  value,
}: {
  label: string;
  tone?: "good" | "normal" | "quiet" | "warn";
  value: string;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.summaryTile, tone === "good" && styles.summaryTileGood, tone === "warn" && styles.summaryTileWarn, tone === "quiet" && styles.summaryTileQuiet]}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text numberOfLines={2} style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

function normalizePermissionMode(mode?: string): SessionPermissionMode {
  return normalizePermission(mode);
}

function normalizeAgentMode(mode?: string): SessionAgentMode {
  if (mode === "plan") {
    return "plan";
  }
  return "chat";
}

function permissionModeLabel(mode: SessionPermissionMode) {
  return permissionLabel(mode);
}

function planStatusLabel(status?: string) {
  switch (status) {
    case "draft": return "草稿";
    case "approved": return "已确认";
    case "running": return "执行中";
    case "done": return "已完成";
    case "failed": return "失败";
    case "canceled": return "已取消";
    default: return "空";
  }
}

function modelCapabilitySummary(capabilities?: ModelCapabilities) {
  if (!capabilities) {
    return "能力未配置";
  }
  const inputs = (capabilities.input_types || []).map((value) => ({ text: "文本", image: "图片", video: "视频", pdf: "PDF" }[value] || value));
  const features = [
    capabilities.structured_output ? "结构化" : "",
    capabilities.native_web_search ? "联网搜索" : "",
    capabilities.conversation_system_messages ? "系统消息" : "",
  ].filter(Boolean);
  const reasoning = capabilities.reasoning_levels?.length ? `推理：${capabilities.reasoning_levels.join("/")}` : "";
  return `输入：${inputs.join("/") || "文本"}${features.length ? ` · ${features.join("/")}` : ""}${reasoning ? ` · ${reasoning}` : ""}`;
}

function permissionHelp(mode: SessionPermissionMode) {
  return permissionModes.find((item) => item.mode === mode)?.meta || permissionModes[1].meta;
}

function shortHash(value?: string) {
  if (!value) {
    return "-";
  }
  return value.length <= 12 ? value : `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function compactReasonLabel(reason?: string) {
  if (reason === "window_limit") {
    return "窗口限制";
  }
  if (reason === "threshold") {
    return "阈值触发";
  }
  return reason || "自动";
}

function formatDate(value?: string) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatRelativeTime(value?: string | number) {
  if (!value) return "刚刚";
  const time = typeof value === "number" ? value : new Date(value).getTime();
  if (Number.isNaN(time)) return "-";
  const diff = Date.now() - time;
  if (diff < 60 * 1000) return "刚刚";
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)}分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)}小时前`;
  const date = new Date(time);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatOverride(value?: number | null) {
  return value === null || value === undefined ? "" : String(value);
}

function formatNumber(value: number) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function parseOptionalSetting(input: string, label: string, min: number, max: number): { value: number | null; error: string } {
  const normalized = input.trim();
  if (!normalized) {
    return { value: null, error: "" };
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < min || value > max) {
    return { value: null, error: `${label} 必须在 ${min} 到 ${max} 之间。` };
  }
  return { value, error: "" };
}

function parseOptionalInteger(input: string, label: string, min: number, max: number): { value: number | null; error: string } {
  const parsed = parseOptionalSetting(input, label, min, max);
  if (parsed.error || parsed.value === null) {
    return parsed;
  }
  if (!Number.isInteger(parsed.value)) {
    return { value: null, error: `${label} 必须是整数。` };
  }
  return parsed;
}

function validateIntentBaseURL(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "Jev Base URL 必须使用 https 或本地 http 协议。";
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return "Jev Base URL 不能包含认证信息、查询参数或锚点。";
    }
    const host = parsed.hostname.trim().toLowerCase();
    if (!host) {
      return "Jev Base URL 缺少有效主机名。";
    }
    const isLocal =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host.startsWith("127.");
    if (parsed.protocol !== "https:" && !isLocal) {
      return "非本地 Jev Base URL 必须使用 HTTPS。";
    }
    return "";
  } catch {
    return "Jev Base URL 格式无效（例如 https://api.typesafe.ai）。";
  }
}

function intentStrategyLabel(strategy?: IntentStrategy): string {
  switch (strategy) {
    case "jev":
      return "Jev (jev)";
    case "off":
      return "关闭 (off)";
    default:
      return "系统内置 (system)";
  }
}

function traceStatusLabel(status?: string): string {
  return intentTraceStatusLabel(status);
}

function traceStatusBadgeStyle(status: string | undefined, styles: SettingsStyles) {
  switch (status) {
    case "succeeded":
      return styles.intentStatusGood;
    case "started":
      return styles.intentStatusWarn;
    default:
      return styles.intentStatusError;
  }
}


function formatTraceTime(value?: string): string {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}


type SettingsStyles = ReturnType<typeof createStyles>;

const createStyles = ({ font, palette, shadow }: AppTheme) =>
  StyleSheet.create({
  settingsRoot: {
    gap: 12,
  },
  panel: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 12,
    ...shadow.card,
  },
  panelWide: {
    alignSelf: "center",
    maxWidth: 1180,
    width: "100%",
  },
  panelHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    justifyContent: "space-between",
    paddingBottom: 2,
  },
  settingsTitle: {
    color: palette.ink1,
    fontSize: font.display,
    fontWeight: weight.semibold,
    lineHeight: 26,
  },
  closeButton: {
    alignItems: "center",
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    ...shadow.float,
  },
  closeButtonText: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  settingsBox: {
    gap: 10,
  },
  settingsBoxWide: {
    alignItems: "stretch",
    flexDirection: "row",
  },
  sideRail: {
    backgroundColor: "transparent",
  },
  sideRailWide: {
    backgroundColor: palette.surface2,
    borderColor: palette.hairline,
    borderRadius: radius.md,
    borderWidth: 1,
    flexShrink: 0,
    minHeight: 520,
    padding: 8,
    width: 222,
  },
  sideRailCompact: {
    paddingVertical: 2,
  },
  navList: {
    gap: 6,
  },
  navListWide: {
    width: "100%",
  },
  navListCompact: {
    flexDirection: "row",
    gap: 6,
    paddingVertical: 2,
  },
  navItem: {
    alignItems: "center",
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.xl,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  navItemWide: {
    borderRadius: radius.md,
    minHeight: 48,
    width: "100%",
  },
  navItemActive: {
    backgroundColor: palette.brand,
    borderColor: palette.hairline,
    ...shadow.float,
  },
  navIcon: {
    fontSize: font.body,
    textAlign: "center",
  },
  navTextBlock: {
    minWidth: 0,
  },
  navLabel: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  navMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.regular,
    marginTop: 2,
  },
  navTextActive: {
    color: palette.inkInverse,
    fontWeight: weight.semibold,
  },
  contentPane: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.md,
    borderWidth: 1,
    flex: 1,
    gap: 12,
    maxHeight: 680,
    minWidth: 0,
    padding: 12,
  },
  contentPaneCompact: {
    flex: 0,
    maxHeight: undefined,
    padding: 10,
    width: "100%",
  },
  contentScroll: {
    paddingBottom: 4,
  },
  contentHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  contentTitle: {
    color: palette.ink1,
    fontSize: font.display,
    fontWeight: weight.semibold,
    lineHeight: 26,
  },
  sectionStack: {
    gap: 10,
  },
  pathText: {
    color: palette.ink2,
    fontSize: font.label - 0.5,
    marginTop: 3,
  },
  settingCard: {
    alignItems: "center",
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    minHeight: 70,
    padding: 14,
  },
  settingCardCompact: {
    alignItems: "flex-start",
  },
  settingCardBody: {
    minWidth: 112,
  },
  settingIconBox: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.sm + 2,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  settingIconText: {
    color: palette.ink2,
    fontFamily: fontFamily.mono,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  settingTitle: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  settingMeta: {
    color: palette.ink2,
    flexShrink: 1,
    fontSize: font.label - 0.5,
    lineHeight: 19,
    marginTop: 3,
  },
  settingAction: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    flexShrink: 0,
    justifyContent: "center",
    minHeight: 40,
    minWidth: 58,
    paddingHorizontal: 12,
  },
  settingActionOnline: {
    backgroundColor: palette.okWash,
  },
  settingActionWarn: {
    backgroundColor: palette.brand,
  },
  input: {
    backgroundColor: palette.well,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.md - 2,
    borderWidth: 1,
    color: palette.ink1,
    includeFontPadding: false,
    lineHeight: 22,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: "center",
  },
  multilineInput: {
    minHeight: 116,
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  generationDefaultsRow: {
    alignItems: "stretch",
  },
  generationDefaultsInput: {
    minWidth: 120,
  },
  rowCompact: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  flex: {
    flex: 1,
    minWidth: 0,
  },
  secondaryButton: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    justifyContent: "center",
    minHeight: 42,
    paddingHorizontal: 16,
  },
  smallButton: {
    backgroundColor: palette.well,
    borderRadius: radius.md - 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  smallButtonText: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  disabledButton: {
    opacity: 0.45,
  },
  disabledInput: {
    backgroundColor: palette.surface1,
    opacity: 0.65,
  },
  modelGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 2,
  },
  modelChip: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.md - 2,
    borderWidth: 1,
    flexGrow: 1,
    minWidth: 240,
    padding: 10,
  },
  modelInfoButton: {
    flex: 1,
    minWidth: 0,
  },
  modelActions: {
    borderColor: palette.hairline,
    borderTopWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 8,
    paddingTop: 8,
  },
  modelAction: {
    backgroundColor: palette.well,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  modelActionActive: {
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderWidth: 1,
  },
  modelActionDanger: {
    backgroundColor: palette.errWash,
    borderColor: palette.errBorder,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  modelActionText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.medium,
  },
  modelChipActive: {
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderWidth: 1,
  },
  modelTitle: {
    color: palette.ink1,
    fontWeight: weight.semibold,
  },
  modelMeta: {
    color: palette.ink2,
    fontSize: font.label,
    marginTop: 3,
  },
  skillList: {
    gap: 8,
  },
  skillCard: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
  skillHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  skillName: {
    color: palette.ink1,
    fontSize: font.bodyLg,
    fontWeight: weight.semibold,
  },
  skillDisclosure: {
    gap: 0,
    padding: 0,
  },
  skillDisclosureHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    padding: 14,
  },
  skillDescription: {
    color: palette.ink2,
    fontSize: font.body,
    lineHeight: 22,
    marginTop: 4,
  },
  skillDetails: {
    borderTopColor: palette.hairline,
    borderTopWidth: 1,
    gap: 10,
    padding: 14,
  },
  skillDetailGroup: {
    gap: 6,
  },
  skillBadge: {
    backgroundColor: palette.well,
    borderRadius: radius.xs,
    color: palette.ink3,
    fontSize: font.caption,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  triggerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  triggerChip: {
    backgroundColor: palette.well,
    borderRadius: radius.xs,
    color: palette.ink2,
    fontSize: font.caption,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  skillPath: {
    color: palette.ink2,
    flexShrink: 1,
    fontSize: font.caption,
    fontWeight: weight.regular,
    minWidth: 0,
  },
  controlBlock: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  controlHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "space-between",
  },
  controlTitle: {
    color: palette.ink1,
    fontSize: font.bodyLg,
    fontWeight: weight.semibold,
  },
  generationField: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    gap: 6,
    padding: 9,
  },
  generationFieldHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "space-between",
  },
  generationLabel: {
    color: palette.ink1,
    flexShrink: 1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  generationEffective: {
    color: palette.info,
    flexShrink: 1,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  generationInputRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  generationInput: {
    flex: 1,
    minWidth: 0,
  },
  inheritButton: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.sm,
    justifyContent: "center",
    minHeight: 44,
    minWidth: 58,
    paddingHorizontal: 10,
  },
  inheritButtonText: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.medium,
  },
  generationMeta: {
    color: palette.ink2,
    flexShrink: 1,
    fontSize: font.caption,
    fontWeight: weight.regular,
  },
  generationCount: {
    color: palette.ink2,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  generationLoading: {
    alignItems: "flex-start",
    minHeight: 48,
    justifyContent: "center",
  },
  generationMessage: {
    backgroundColor: palette.errWash,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: palette.err,
    fontSize: font.body,
    fontWeight: weight.semibold,
    padding: 10,
  },
  generationSuccess: {
    backgroundColor: palette.okWash,
    borderColor: palette.okBorder,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: palette.info,
    fontSize: font.body,
    fontWeight: weight.semibold,
    padding: 10,
  },
  segmentRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  segment: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexGrow: 1,
    minWidth: 92,
    padding: 9,
  },
  presetChip: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderColor: palette.transparent,
    borderRadius: radius.md - 4,
    borderWidth: 1,
    minWidth: 58,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  segmentActive: {
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderWidth: 1,
  },
  segmentTitle: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  segmentMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    marginTop: 3,
  },
  contextGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  contextStat: {
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    flexGrow: 1,
    minWidth: 104,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hashGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  hashPill: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    flexDirection: "row",
    flexGrow: 1,
    gap: 8,
    minHeight: 36,
    minWidth: 146,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hashPillFull: {
    flexBasis: "100%",
    width: "100%",
  },
  hashContent: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 6,
    minWidth: 0,
  },
  hashLabel: {
    color: palette.ink2,
    flexShrink: 0,
    fontSize: font.caption,
    fontWeight: weight.semibold,
    textTransform: "uppercase",
  },
  hashValue: {
    color: palette.ink1,
    flex: 1,
    fontSize: font.label,
    fontWeight: weight.semibold,
    minWidth: 0,
  },
  hashValueMono: {
    fontFamily: "monospace",
    fontSize: font.caption,
  },
  hashCopyBtn: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.xs,
    borderWidth: 1,
    flexShrink: 0,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  hashCopyText: {
    color: palette.cyan,
    fontSize: font.micro,
    fontWeight: weight.semibold,
  },
  contextNote: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  contextSummaryBox: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
  contextLoadingRow: {
    minHeight: 24,
  },
  contextSummaryHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  contextSummaryScroll: {
    maxHeight: 220,
  },
  contextSummaryText: {
    color: palette.ink1,
    fontSize: font.label,
    lineHeight: 19,
  },
  contextSummaryEmpty: {
    color: palette.ink2,
    fontSize: font.label,
    lineHeight: 20,
  },
  checkpointBox: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
  checkpointHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  checkpointToggle: {
    color: palette.cyan,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  checkpointContent: {
    gap: 8,
  },
  checkpointSection: {
    gap: 3,
  },
  checkpointSectionTitle: {
    color: palette.cyan,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  checkpointLine: {
    color: palette.ink1,
    fontSize: font.label,
    lineHeight: 18,
  },
  contextNoteText: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.regular,
    lineHeight: 17,
  },
  compactBox: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    gap: 8,
    padding: 10,
  },
  compactHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  compactTitle: {
    color: palette.ink1,
    flexShrink: 1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  compactBadge: {
    backgroundColor: palette.brandWash,
    borderRadius: radius.xs,
    color: palette.brandLight,
    fontSize: font.caption,
    fontWeight: weight.medium,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  summaryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  summaryTile: {
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    flexBasis: 150,
    flexGrow: 1,
    minHeight: 64,
    padding: 12,
  },
  summaryTileGood: {
    backgroundColor: palette.well,
  },
  summaryTileWarn: {
    backgroundColor: palette.warnWash,
  },
  summaryTileQuiet: {
    backgroundColor: palette.well,
  },
  summaryLabel: {
    color: palette.ink3,
    fontSize: font.caption,
  },
  summaryValue: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.medium,
    lineHeight: 20,
    marginTop: 4,
  },
  quickActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  contextValue: {
    color: palette.ink1,
    fontSize: font.body,
    fontVariant: ["tabular-nums"],
    fontWeight: weight.medium,
  },
  contextLabel: {
    color: palette.ink3,
    fontSize: font.caption,
    marginTop: 2,
  },
  sectionHeaderRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "space-between",
    marginBottom: 4,
  },
  sectionHeading: {
    color: palette.ink1,
    fontSize: font.bodyLg,
    fontWeight: weight.semibold,
  },
  sectionSubheading: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.semibold,
    marginTop: 2,
  },
  primaryActionButton: {
    alignItems: "center",
    backgroundColor: palette.brand,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    ...shadow.float,
  },
  secondaryActionButton: {
    alignItems: "center",
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  activeHeroCard: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderLeftColor: palette.brandDeep,
    borderLeftWidth: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 8,
    padding: 12,
    ...shadow.float,
  },
  activeHeroTopRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  activeTagRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  activePill: {
    backgroundColor: palette.brandWash,
    borderRadius: radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  activePillText: {
    color: palette.brandLight,
    fontSize: font.micro,
    fontWeight: weight.medium,
  },
  activeSessionId: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  heroDeleteBtn: {
    backgroundColor: palette.errWash,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  heroDeleteBtnText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  activeHeroTitle: {
    color: palette.ink1,
    fontSize: font.bodyLg,
    fontWeight: weight.semibold,
    lineHeight: 20,
  },
  activeHeroMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.regular,
  },
  heroModeRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  heroModeBtn: {
    alignItems: "center",
    backgroundColor: palette.surface2,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    paddingVertical: 7,
  },
  heroModeBtnActive: {
    backgroundColor: palette.brand,
    borderColor: palette.hairline,
    ...shadow.float,
  },
  heroModeBtnText: {
    color: palette.ink2,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  heroModeBtnTextActive: {
    color: palette.inkInverse,
    fontWeight: weight.semibold,
  },
  modeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  modeChip: {
    backgroundColor: palette.well,
    borderColor: palette.transparent,
    borderRadius: radius.md - 2,
    borderWidth: 1,
    flexGrow: 1,
    minWidth: 136,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modeChipCompact: {
    flexBasis: "48%",
    flexGrow: 0,
    minWidth: 0,
  },
  modeChipActive: {
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderWidth: 1,
  },
  modeChipTitle: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  modeChipMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.semibold,
    marginTop: 2,
  },
  planSummaryBox: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  planSummaryHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  planSummaryTitle: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  planSummaryMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.regular,
    marginTop: 3,
  },
  planActionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  planSmallButton: {
    backgroundColor: palette.well,
    borderRadius: radius.md - 4,
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  planSmallButtonText: {
    color: palette.ink1,
    fontSize: font.label,
    fontWeight: weight.semibold,
    textAlign: "center",
  },
  planExecuteButton: {
    alignItems: "center",
    backgroundColor: palette.brand,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    justifyContent: "center",
    minWidth: 72,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sessionBusyRow: {
    marginTop: 8,
  },
  sessionRowActions: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  sessionRenameButton: {
    alignItems: "center",
    backgroundColor: palette.surface2,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.xs,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  sessionRenameText: {
    color: palette.brandLight,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  sessionStreamList: {
    gap: 8,
    marginTop: 4,
  },
  sessionStreamCard: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "column",
    gap: 8,
    padding: 10,
    ...shadow.float,
  },
  sessionStreamCardActive: {
    borderColor: palette.hairline,
    borderLeftColor: palette.brandDeep,
    borderLeftWidth: 5,
  },
  sessionStreamTopRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minWidth: 0,
  },
  sessionAvatarBox: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderRadius: radius.sm,
    flexShrink: 0,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  sessionAvatarBoxActive: {
    backgroundColor: palette.brand,
  },
  unreadDot: {
    backgroundColor: palette.errWash,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.xs,
    borderWidth: 1,
    height: 10,
    position: "absolute",
    right: -2,
    top: -2,
    width: 10,
  },
  sessionAvatarIcon: {
    fontSize: font.bodyLg,
  },
  sessionInfoBox: {
    flex: 1,
    minWidth: 0,
  },
  sessionStreamTitle: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
    lineHeight: 20,
  },
  sessionStreamMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.regular,
    marginTop: 2,
  },
  sessionStreamFooterRow: {
    alignItems: "center",
    borderTopColor: palette.hairline,
    borderTopWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    paddingTop: 6,
  },
  sessionTimeText: {
    color: palette.ink2,
    fontSize: font.caption,
    fontVariant: ["tabular-nums"],
    fontWeight: weight.regular,
  },
  streamDeleteBtn: {
    alignItems: "center",
    backgroundColor: palette.errWash,
    borderColor: palette.errBorder,
    borderRadius: radius.xs,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  streamDeleteBtnText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  permissionStack: {
    gap: 8,
    marginTop: 4,
  },
  permissionCard: {
    alignItems: "center",
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "space-between",
    padding: 14,
  },
  permissionCardActive: {
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderWidth: 1,
  },
  permissionCardTitle: {
    color: palette.ink1,
    flexShrink: 1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  permissionCardMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.regular,
    marginTop: 3,
  },
  recommendBadge: {
    backgroundColor: palette.brandWash,
    borderRadius: radius.xs,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  recommendBadgeText: {
    color: palette.brandLight,
    fontSize: font.micro,
    fontWeight: weight.medium,
  },
  permissionActiveBadge: {
    backgroundColor: palette.brandWash,
    borderRadius: radius.xs,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  permissionActiveBadgeText: {
    color: palette.brandLight,
    fontSize: font.caption,
    fontWeight: weight.medium,
  },
  permissionSelectBtn: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  permissionSelectBtnText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  deleteButtonText: {
    color: palette.err,
    fontSize: font.label,
    fontWeight: weight.semibold,
  },
  emptyText: {
    color: palette.ink2,
    fontSize: font.label,
    lineHeight: 20,
  },
  emptyBox: {
    backgroundColor: palette.well,
    borderRadius: radius.md - 2,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  intentSavedBadge: {
    backgroundColor: palette.okWash,
    borderColor: palette.hairline,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  intentSavedBadgeText: {
    color: palette.ink1,
    fontSize: font.micro,
    fontWeight: weight.semibold,
  },
  intentKeyStatusPill: {
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  intentKeyStatusGood: {
    backgroundColor: palette.okWash,
  },
  intentKeyStatusWarn: {
    backgroundColor: palette.warnWash,
    borderColor: palette.warn,
  },
  intentKeyStatusQuiet: {
    backgroundColor: palette.surface2,
  },
  intentKeyStatusText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  intentTestButton: {
    backgroundColor: palette.cyanWash,
  },
  intentTestBanner: {
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  intentTestBannerSuccess: {
    backgroundColor: palette.okWash,
  },
  intentTestBannerError: {
    backgroundColor: palette.errWash,
  },
  intentTestBannerTitle: {
    color: palette.ink1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  intentTestBannerMeta: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.regular,
  },
  intentClearBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  intentTraceCard: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 6,
    padding: 10,
  },
  intentTraceCardActive: {
    borderLeftColor: palette.brandDeep,
    borderLeftWidth: 4,
    ...shadow.float,
  },
  intentTraceHeaderBtn: {
    gap: 6,
  },
  intentTraceSummaryRow: {
    alignItems: "baseline",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  intentTraceConclusion: {
    color: palette.ink1,
    flexShrink: 1,
    fontSize: font.body,
    fontWeight: weight.semibold,
  },
  intentTraceConfidence: {
    color: palette.ink2,
    flexShrink: 0,
    fontSize: font.caption,
    fontVariant: ["tabular-nums"],
    fontWeight: weight.medium,
  },
  intentTraceErrorText: {
    color: palette.err,
    fontSize: font.caption,
    lineHeight: 17,
  },
  autoPlanHeroCard: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairline,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: 10,
    padding: 12,
    ...shadow.float,
  },
  autoPlanHeroTop: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  autoPlanHeroTitle: {
    flex: 1,
    minWidth: 0,
  },
  autoPlanHeroAction: {
    flexShrink: 0,
  },
  autoPlanOverviewGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  autoPlanOverviewChip: {
    alignItems: "center",
    backgroundColor: palette.well,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  autoPlanOverviewLabel: {
    color: palette.ink3,
    fontSize: font.caption,
    fontWeight: weight.medium,
  },
  autoPlanOverviewValue: {
    color: palette.ink1,
    fontSize: font.caption,
    fontVariant: ["tabular-nums"],
    fontWeight: weight.semibold,
  },
  intentKeyHeaderActions: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 0,
    gap: 8,
  },
  intentKeyClearBtn: {
    backgroundColor: palette.surface2,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  intentKeyClearBtnText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  traceFilterMatchedRow: {
    alignItems: "center",
    backgroundColor: palette.brandWash,
    borderColor: palette.brandDeep,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  traceFilterMatchedText: {
    color: palette.ink1,
    flex: 1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
    minWidth: 0,
  },
  traceFilterClearBtn: {
    backgroundColor: palette.surface1,
    borderColor: palette.hairlineStrong,
    borderRadius: radius.xs,
    borderWidth: 1,
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  traceFilterClearText: {
    color: palette.ink2,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  traceSessionInput: {
    fontFamily: "monospace",
    fontSize: font.label,
  },
  traceSessionChipRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingVertical: 2,
  },
  traceSessionChip: {
    flexShrink: 0,
  },
  traceExpandInputBtn: {
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  jevConfigSummaryBox: {
    backgroundColor: palette.well,
    borderColor: palette.hairline,
    borderRadius: radius.sm,
    borderWidth: 1,
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  jevConfigSummaryLine: {
    color: palette.ink1,
    fontFamily: "monospace",
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  jevConfigSummaryMeta: {
    color: palette.ink2,
    fontSize: font.caption,
    fontVariant: ["tabular-nums"],
  },
  thresholdGrid: {
    flexDirection: "row",
    gap: 8,
  },
  thresholdCol: {
    flex: 1,
    minWidth: 0,
  },
  intentTraceTopRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "space-between",
  },
  intentTraceBadges: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    flexWrap: "wrap",
    gap: 6,
    minWidth: 0,
  },
  intentTraceTimeText: {
    color: palette.ink2,
    flexShrink: 0,
    fontSize: font.caption,
    fontVariant: ["tabular-nums"],
    fontWeight: weight.regular,
  },
  intentStatusBadge: {
    borderColor: palette.hairline,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  intentStatusBadgeText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  intentStatusGood: {
    backgroundColor: palette.okWash,
  },
  intentStatusWarn: {
    backgroundColor: palette.warnWash,
    borderColor: palette.warn,
  },
  intentStatusError: {
    backgroundColor: palette.errWash,
  },
  intentRouteBadge: {
    backgroundColor: palette.cyanWash,
    borderColor: palette.hairline,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  intentRouteBadgeText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  intentHttpBadge: {
    backgroundColor: palette.surface2,
    borderColor: palette.hairline,
    borderRadius: radius.xs,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  intentHttpBadgeText: {
    color: palette.ink1,
    fontSize: font.caption,
    fontWeight: weight.semibold,
  },
  intentErrorChip: {
    backgroundColor: palette.errWash,
    color: palette.err,
  },
  intentTraceFooterRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  intentTraceDetailBox: {
    backgroundColor: palette.surface2,
    borderTopColor: palette.hairline,
    borderTopWidth: 1,
    borderRadius: radius.sm,
    gap: 10,
    marginTop: 2,
    padding: 10,
  },
  intentCodeText: {
    color: palette.ink1,
    fontFamily: "monospace",
    fontSize: font.caption,
    fontWeight: weight.semibold,
    lineHeight: 17,
  },
});

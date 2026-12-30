import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import type { ModelConfigDraft } from "../../hooks/useSessionModelActions";
import type { ModelCapabilities, ModelInputType } from "../../protocol";
import { font, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import type { ButtonFeedback } from "../../types/ui";
import { ButtonContent } from "../common/ButtonContent";
import { ResponsiveFormModal } from "../common/ResponsiveFormModal";

export type ModelProtocol =
  | "openai-chat-completions"
  | "anthropic-messages"
  | "google-generative-ai"
  | "mistral-chat"
  | "ollama-chat";

export type ModelFormDraft = {
  apiKey: string;
  authType: string;
  baseURL: string;
  capabilities: ModelCapabilities;
  defaultMaxTokens: string;
  defaultTemperature: string;
  defaultTopP: string;
  id: string;
  modelName: string;
  name: string;
  protocol: ModelProtocol;
  provider: string;
};

export type ModelFormErrorField = "id" | "baseURL" | "apiKey" | "defaults";

export type ModelFormValidationResult = {
  config: ModelConfigDraft | null;
  error: string;
  fieldErrors: Partial<Record<ModelFormErrorField, string>>;
  firstErrorField: ModelFormErrorField | null;
};

export const modelProtocols: Array<{ label: string; meta: string; protocol: ModelProtocol }> = [
  { label: "OpenAI 兼容", meta: "聊天补全协议", protocol: "openai-chat-completions" },
  { label: "Anthropic", meta: "消息协议", protocol: "anthropic-messages" },
  { label: "Google Gemini", meta: "生成式 AI", protocol: "google-generative-ai" },
  { label: "Mistral", meta: "原生对话协议", protocol: "mistral-chat" },
  { label: "Ollama", meta: "本地原生对话", protocol: "ollama-chat" },
];

export const modelInputTypes: Array<{
  declarationOnly?: boolean;
  label: string;
  meta: string;
  required?: boolean;
  value: ModelInputType;
}> = [
  { value: "text", label: "文本", meta: "所有聊天模型必选", required: true },
  { value: "image", label: "图片", meta: "支持 JPEG / PNG 传输" },
  { value: "video", label: "视频", meta: "仅保存声明，传输暂未接入", declarationOnly: true },
  { value: "pdf", label: "PDF", meta: "仅保存声明，不作附件传输", declarationOnly: true },
];

export const reasoningLevelOptions = ["low", "medium", "high", "xhigh", "max"] as const;

const modelFeatureOptions: ReadonlyArray<{
  key: "structured_output" | "native_web_search" | "conversation_system_messages";
  label: string;
  meta: string;
}> = [
  { key: "structured_output", label: "结构化输出", meta: "JSON Schema / JSON 模式" },
  { key: "native_web_search", label: "原生联网搜索", meta: "服务商能力声明；MyAI 工具另行配置" },
  { key: "conversation_system_messages", label: "对话中系统消息", meta: "支持 system 角色" },
];

export function defaultModelCapabilities(protocol: ModelProtocol): ModelCapabilities {
  return {
    input_types: [
      "text",
      ...(protocol === "openai-chat-completions" ||
      protocol === "anthropic-messages" ||
      protocol === "mistral-chat" ||
      protocol === "google-generative-ai"
        ? ["image" as const]
        : []),
    ],
    conversation_system_messages: true,
    structured_output: false,
    native_web_search: false,
    reasoning_levels: [],
    reasoning_parameter_mapping: "",
  };
}

export function createEmptyModelForm(protocol: ModelProtocol = "openai-chat-completions"): ModelFormDraft {
  return {
    id: "",
    name: "",
    provider: "custom",
    protocol,
    authType: protocol === "ollama-chat" ? "none" : "bearer",
    baseURL: "",
    apiKey: "",
    modelName: "",
    defaultTemperature: "",
    defaultTopP: "",
    defaultMaxTokens: "",
    capabilities: defaultModelCapabilities(protocol),
  };
}

export function modelCapabilitiesForEditor(
  protocol: ModelProtocol,
  capabilities?: ModelCapabilities,
): ModelCapabilities {
  const defaults = defaultModelCapabilities(protocol);
  return {
    ...defaults,
    ...capabilities,
    input_types: capabilities?.input_types?.length ? [...capabilities.input_types] : defaults.input_types,
    reasoning_levels: capabilities?.reasoning_levels ? [...capabilities.reasoning_levels] : [],
    reasoning_parameter_mapping: capabilities?.reasoning_parameter_mapping || "",
  };
}

export function modelProtocolHelp(protocol: ModelProtocol) {
  switch (protocol) {
    case "openai-chat-completions":
      return "服务地址填写 API 根地址，例如 https://api.example.com/v1，不要填写 /chat/completions。";
    case "anthropic-messages":
      return "服务地址可留空使用 Anthropic 官方地址；自定义地址填写服务根地址。需要 API 密钥。";
    case "google-generative-ai":
      return "使用 Google 官方生成式 AI 地址，当前不支持自定义服务地址。需要 API 密钥。";
    case "mistral-chat":
      return "服务地址可留空使用 Mistral 官方地址；自定义地址填写服务根地址。需要 API 密钥。";
    case "ollama-chat":
      return "填写 Ollama 服务根地址，例如 http://127.0.0.1:11434，不要填写 /v1 或 /chat/completions。";
  }
}

export function modelProtocolPlaceholder(protocol: ModelProtocol) {
  switch (protocol) {
    case "openai-chat-completions":
      return "例如 https://api.example.com/v1";
    case "anthropic-messages":
      return "可留空，或 https://api.anthropic.com";
    case "google-generative-ai":
      return "Google 官方地址，无需填写";
    case "mistral-chat":
      return "可留空，或 https://api.mistral.ai";
    case "ollama-chat":
      return "例如 http://127.0.0.1:11434";
  }
}

export function modelApiKeyPlaceholder(protocol: ModelProtocol, authType: string, editing: boolean) {
  if (editing) {
    return "留空表示保留原密钥";
  }
  if (authType === "none") {
    return "无认证模式下无需填写";
  }
  if (protocol === "google-generative-ai") {
    return "必填，请输入 Google API 密钥";
  }
  return "必填，请输入 API 密钥（如 sk-...）";
}

function parseOptionalNumber(input: string, label: string, min: number, max: number) {
  const normalized = input.trim();
  if (!normalized) return { value: null as number | null, error: "" };
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < min || value > max) {
    return { value: null as number | null, error: `${label} 必须在 ${min} 到 ${max} 之间。` };
  }
  return { value, error: "" };
}

function parseOptionalInt(input: string, label: string, min: number, max: number) {
  const parsed = parseOptionalNumber(input, label, min, max);
  if (parsed.error || parsed.value === null) return parsed;
  if (!Number.isInteger(parsed.value)) {
    return { value: null as number | null, error: `${label} 必须是整数。` };
  }
  return parsed;
}

export function validateModelForm(form: ModelFormDraft, editing: boolean): ModelFormValidationResult {
  const id = form.id.trim();
  const baseURL = form.baseURL.trim();
  const apiKey = form.apiKey.trim();
  const modelName = form.modelName.trim() || id;
  const baseURLRequired = form.protocol === "openai-chat-completions" || form.protocol === "ollama-chat";

  if (!id || (baseURLRequired && !baseURL)) {
    const fieldErrors: Partial<Record<ModelFormErrorField, string>> = {};
    if (!id) fieldErrors.id = "请填写模型 ID";
    if (baseURLRequired && !baseURL) fieldErrors.baseURL = "请填写服务地址";
    return {
      config: null,
      error: baseURLRequired && !id && !baseURL
        ? "模型 ID 和服务地址不能为空。"
        : !id
          ? "模型 ID 不能为空。"
          : "当前协议需要填写服务地址。",
      fieldErrors,
      firstErrorField: !id ? "id" : "baseURL",
    };
  }
  if (form.protocol === "google-generative-ai" && baseURL) {
    return {
      config: null,
      error: "Google Gemini 当前不支持自定义服务地址，请留空。",
      fieldErrors: { baseURL: "请留空" },
      firstErrorField: "baseURL",
    };
  }
  if (form.authType === "bearer" && !apiKey && !editing) {
    return {
      config: null,
      error: "当前认证方式需要填写 API 密钥。",
      fieldErrors: { apiKey: "请输入 API 密钥" },
      firstErrorField: "apiKey",
    };
  }

  const temperature = parseOptionalNumber(form.defaultTemperature, "默认温度", 0, 2);
  const topP = parseOptionalNumber(form.defaultTopP, "默认核采样", 0, 1);
  const maxTokens = parseOptionalInt(form.defaultMaxTokens, "默认最大输出长度", 1, 131072);
  const defaultsError = temperature.error || topP.error || maxTokens.error;
  if (defaultsError) {
    return {
      config: null,
      error: defaultsError,
      fieldErrors: { defaults: defaultsError },
      firstErrorField: "defaults",
    };
  }

  return {
    config: {
      id,
      name: form.name.trim() || id,
      provider: form.provider.trim() || "custom",
      protocol: form.protocol,
      auth_type: form.authType,
      base_url: baseURL,
      api_key: apiKey,
      model_name: modelName,
      defaults: {
        temperature: temperature.value,
        top_p: topP.value,
        max_output_tokens: maxTokens.value,
      },
      capabilities: form.capabilities,
    },
    error: "",
    fieldErrors: {},
    firstErrorField: null,
  };
}

type Props = {
  busy: boolean;
  buttonFeedback: ButtonFeedback;
  editingModelID: string;
  error: string;
  fieldErrors: Partial<Record<ModelFormErrorField, string>>;
  form: ModelFormDraft;
  loading: boolean;
  onChange: (updater: (current: ModelFormDraft) => ModelFormDraft) => void;
  onClose: () => void;
  onSave: (scrollToField: (field: ModelFormErrorField) => void) => void;
  onTest: (scrollToField: (field: ModelFormErrorField) => void) => void;
  serverError?: string;
  visible: boolean;
};

export function ThirdPartyModelFormModal({
  busy,
  buttonFeedback,
  editingModelID,
  error,
  fieldErrors,
  form,
  loading,
  onChange,
  onClose,
  onSave,
  onTest,
  serverError,
  visible,
}: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const editing = Boolean(editingModelID);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const scrollRef = useRef<ScrollView | null>(null);
  const fieldOffsetsRef = useRef<Partial<Record<ModelFormErrorField, number>>>({});

  useEffect(() => {
    if (!visible) {
      setAdvancedOpen(false);
      fieldOffsetsRef.current = {};
    }
  }, [visible]);

  const scrollToField = (field: ModelFormErrorField) => {
    if (field === "defaults") {
      setAdvancedOpen(true);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      });
      return;
    }
    const y = fieldOffsetsRef.current[field];
    scrollRef.current?.scrollTo({ animated: true, y: Math.max(0, (y ?? 0) - 12) });
  };

  const baseURLRequired = form.protocol === "openai-chat-completions" || form.protocol === "ollama-chat";
  const baseURLDisabled = form.protocol === "google-generative-ai";
  const noneAuthAllowed = form.protocol === "openai-chat-completions" || form.protocol === "ollama-chat";
  const apiKeyDisabled = !editing && form.authType === "none";
  const bannerError = error || serverError || "";

  const inputSummary = (form.capabilities.input_types || ["text"])
    .map((value) => ({ text: "文本", image: "图片", video: "视频", pdf: "PDF" }[value] || value))
    .join("/");
  const hasDefaults = Boolean(
    form.defaultTemperature.trim() || form.defaultTopP.trim() || form.defaultMaxTokens.trim(),
  );
  const advancedSummary = `输入：${inputSummary}${form.capabilities.reasoning_levels?.length ? ` · ${form.capabilities.reasoning_levels.length} 档推理` : ""}${hasDefaults ? " · 已设默认参数" : " · 默认参数继承系统"}`;

  return (
    <ResponsiveFormModal
      buttonFeedback={buttonFeedback}
      footer={(
        <>
          <Pressable
            disabled={busy}
            onPress={onClose}
            style={({ pressed }) => buttonFeedback([styles.secondaryButton, busy && styles.disabled], pressed)}
          >
            <ButtonContent color={palette.ink1} text="取消" />
          </Pressable>
          <Pressable
            disabled={busy}
            onPress={() => onTest(scrollToField)}
            style={({ pressed }) => buttonFeedback([styles.secondaryButton, busy && styles.disabled], pressed)}
          >
            <ButtonContent color={palette.ink1} loading={loading} text="测试连接" />
          </Pressable>
          <Pressable
            disabled={busy}
            onPress={() => onSave(scrollToField)}
            style={({ pressed }) => buttonFeedback([styles.primaryButton, busy && styles.disabled], pressed)}
          >
            <ButtonContent color={palette.inkInverse} loading={loading} text={editing ? "保存修改" : "保存模型"} />
          </Pressable>
        </>
      )}
      footerBanner={bannerError ? (
        <View accessibilityLiveRegion="polite" style={styles.bannerError}>
          <Feather color={palette.err} name="alert-circle" size={15} />
          <Text style={styles.bannerErrorText}>{bannerError}</Text>
        </View>
      ) : undefined}
      onClose={onClose}
      scrollRef={scrollRef}
      title={editing ? "编辑模型" : "添加第三方模型"}
      visible={visible}
    >
      {/* 1. 协议选择（前 4 项 2x2 + Ollama 整行，无悬空孤行） */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>模型协议</Text>
        <Text style={styles.sectionHint}>先选择模型协议，再填写对应连接信息。</Text>
        <View style={styles.protocolGrid}>
          {modelProtocols.map((item, idx) => {
            const active = form.protocol === item.protocol;
            const fullRow = idx === modelProtocols.length - 1;
            return (
              <Pressable
                key={item.protocol}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() =>
                  onChange((current) => ({
                    ...current,
                    protocol: item.protocol,
                    authType: item.protocol === "ollama-chat" ? "none" : "bearer",
                    apiKey: item.protocol === "ollama-chat" ? "" : current.apiKey,
                    baseURL: item.protocol === "google-generative-ai" ? "" : current.baseURL,
                    capabilities: defaultModelCapabilities(item.protocol),
                  }))
                }
                style={({ pressed }) =>
                  buttonFeedback(
                    [
                      styles.protocolCard,
                      fullRow && styles.protocolCardFull,
                      active && styles.optionActive,
                    ],
                    pressed,
                  )
                }
              >
                <Text style={[styles.optionTitle, active && styles.optionTitleActive]}>{item.label}</Text>
                <Text style={styles.optionMeta}>{item.meta}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.helperText}>{modelProtocolHelp(form.protocol)}</Text>
      </View>

      {/* 2. 必填连接信息（固定上方标签 + 错误描红与滚动定位） */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>连接信息</Text>

        <View
          onLayout={(event) => {
            fieldOffsetsRef.current.id = event.nativeEvent.layout.y;
          }}
          style={styles.field}
        >
          <Text style={styles.fieldLabel}>模型 ID *{editing ? "（不可修改）" : ""}</Text>
          <TextInput
            accessibilityLabel="模型 ID"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!editing}
            onChangeText={(value) => onChange((current) => ({ ...current, id: value }))}
            placeholder="例如 deepseek-chat"
            placeholderTextColor={palette.ink3}
            style={[
              styles.input,
              editing && styles.inputDisabled,
              Boolean(fieldErrors.id) && styles.inputError,
            ]}
            value={form.id}
          />
          {fieldErrors.id ? <Text style={styles.fieldError}>{fieldErrors.id}</Text> : null}
        </View>

        <View
          onLayout={(event) => {
            fieldOffsetsRef.current.baseURL = event.nativeEvent.layout.y;
          }}
          style={styles.field}
        >
          <Text style={styles.fieldLabel}>
            服务地址{baseURLRequired ? " *" : baseURLDisabled ? "（官方地址）" : "（可选）"}
          </Text>
          <TextInput
            accessibilityLabel="服务地址"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!baseURLDisabled}
            onChangeText={(value) => onChange((current) => ({ ...current, baseURL: value }))}
            placeholder={modelProtocolPlaceholder(form.protocol)}
            placeholderTextColor={palette.ink3}
            style={[
              styles.input,
              baseURLDisabled && styles.inputDisabled,
              Boolean(fieldErrors.baseURL) && styles.inputError,
            ]}
            value={form.baseURL}
          />
          {fieldErrors.baseURL ? <Text style={styles.fieldError}>{fieldErrors.baseURL}</Text> : null}
        </View>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>认证方式</Text>
          <View style={styles.twoColRow}>
            {([
              ["bearer", "Bearer 令牌", "需要 API 密钥"],
              ["none", "无认证", "本地服务常用"],
            ] as const).map(([value, label, meta]) => {
              const disabled =
                (form.protocol === "ollama-chat" && value !== "none") ||
                (value === "none" && !noneAuthAllowed);
              const active = form.authType === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active, disabled }}
                  disabled={disabled}
                  onPress={() =>
                    onChange((current) => ({
                      ...current,
                      authType: value,
                      apiKey: value === "none" ? "" : current.apiKey,
                    }))
                  }
                  style={({ pressed }) =>
                    buttonFeedback(
                      [
                        styles.halfCard,
                        active && styles.optionActive,
                        disabled && styles.disabled,
                      ],
                      pressed,
                    )
                  }
                >
                  <Text style={[styles.optionTitle, active && styles.optionTitleActive]}>{label}</Text>
                  <Text style={styles.optionMeta}>{meta}</Text>
                </Pressable>
              );
            })}
          </View>
          {!noneAuthAllowed ? (
            <Text style={styles.helperText}>当前协议必须使用 API 密钥认证。</Text>
          ) : null}
        </View>

        <View
          onLayout={(event) => {
            fieldOffsetsRef.current.apiKey = event.nativeEvent.layout.y;
          }}
          style={styles.field}
        >
          <Text style={styles.fieldLabel}>
            API 密钥{!editing && form.authType === "bearer" ? " *" : editing ? "（留空保留原密钥）" : "（无需填写）"}
          </Text>
          <TextInput
            accessibilityLabel="API 密钥"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!apiKeyDisabled}
            onChangeText={(value) => onChange((current) => ({ ...current, apiKey: value }))}
            placeholder={modelApiKeyPlaceholder(form.protocol, form.authType, editing)}
            placeholderTextColor={palette.ink3}
            secureTextEntry
            style={[
              styles.input,
              apiKeyDisabled && styles.inputDisabled,
              Boolean(fieldErrors.apiKey) && styles.inputError,
            ]}
            value={form.apiKey}
          />
          {fieldErrors.apiKey ? <Text style={styles.fieldError}>{fieldErrors.apiKey}</Text> : null}
        </View>
      </View>

      {/* 3. 可选标识信息（明确解释预填值 custom） */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>可选标识</Text>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>显示名称（可选）</Text>
          <TextInput
            accessibilityLabel="显示名称"
            autoCapitalize="none"
            onChangeText={(value) => onChange((current) => ({ ...current, name: value }))}
            placeholder="留空默认使用模型 ID"
            placeholderTextColor={palette.ink3}
            style={styles.input}
            value={form.name}
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>服务商标识（可选）</Text>
          <TextInput
            accessibilityLabel="服务商标识"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(value) => onChange((current) => ({ ...current, provider: value }))}
            placeholder="例如 deepseek、ollama"
            placeholderTextColor={palette.ink3}
            style={styles.input}
            value={form.provider}
          />
          <Text style={styles.helperText}>用于标识来源分类，默认 custom，可改为 deepseek、ollama 等。</Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.fieldLabel}>厂商模型名（可选）</Text>
          <TextInput
            accessibilityLabel="厂商模型名"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(value) => onChange((current) => ({ ...current, modelName: value }))}
            placeholder="留空默认与模型 ID 一致，如 deepseek-chat"
            placeholderTextColor={palette.ink3}
            style={styles.input}
            value={form.modelName}
          />
        </View>
      </View>

      {/* 4. 高级设置（默认折叠，消除长表单与选项孤行） */}
      <View style={styles.sectionCard}>
        <Pressable
          accessibilityRole="button"
          aria-expanded={advancedOpen}
          onPress={() => setAdvancedOpen((open) => !open)}
          style={styles.collapseHeader}
        >
          <View style={styles.collapseLead}>
            <Text style={styles.sectionTitle}>高级设置</Text>
            <Text numberOfLines={1} style={styles.sectionHint}>{advancedSummary}</Text>
          </View>
          <Feather color={palette.ink2} name={advancedOpen ? "chevron-up" : "chevron-down"} size={18} />
        </Pressable>

        {advancedOpen ? (
          <View style={styles.collapseBody}>
            <Text style={styles.fieldLabel}>输入能力声明（2×2）</Text>
            <Text style={styles.helperText}>图片会通过协议适配器传输；视频与 PDF 仅保存能力标记，暂未接入对话传输。</Text>
            <View style={styles.protocolGrid}>
              {modelInputTypes.map((item) => {
                const selected = form.capabilities.input_types?.includes(item.value) ?? false;
                const locked = Boolean(item.required);
                return (
                  <Pressable
                    key={item.value}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected, disabled: locked }}
                    disabled={locked}
                    onPress={() =>
                      onChange((current) => {
                        const currentTypes = current.capabilities.input_types || ["text"];
                        const nextTypes = selected
                          ? currentTypes.filter((value) => value !== item.value)
                          : [...currentTypes, item.value];
                        return {
                          ...current,
                          capabilities: {
                            ...current.capabilities,
                            input_types: nextTypes.includes("text") ? nextTypes : ["text", ...nextTypes],
                          },
                        };
                      })
                    }
                    style={({ pressed }) =>
                      buttonFeedback(
                        [
                          styles.protocolCard,
                          selected && styles.optionActive,
                          locked && styles.lockedCard,
                        ],
                        pressed,
                      )
                    }
                  >
                    <View style={styles.capTitleRow}>
                      <Text style={[styles.optionTitle, selected && styles.optionTitleActive]}>
                        {selected ? "✓ " : ""}{item.label}
                      </Text>
                      {item.required ? (
                        <Text style={styles.miniTag}>必选</Text>
                      ) : item.declarationOnly ? (
                        <Text style={styles.miniTagMuted}>仅声明</Text>
                      ) : null}
                    </View>
                    <Text style={styles.optionMeta}>{item.meta}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>模型能力</Text>
            <View style={styles.featureList}>
              {modelFeatureOptions.map((item) => {
                const selected = Boolean(form.capabilities[item.key]);
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    onPress={() =>
                      onChange((current) => ({
                        ...current,
                        capabilities: { ...current.capabilities, [item.key]: !selected },
                      }))
                    }
                    style={({ pressed }) =>
                      buttonFeedback([styles.featureRow, selected && styles.optionActive], pressed)
                    }
                  >
                    <Feather
                      color={selected ? palette.brandLight : palette.ink3}
                      name={selected ? "check-square" : "square"}
                      size={17}
                    />
                    <View style={styles.featureText}>
                      <Text style={[styles.optionTitle, selected && styles.optionTitleActive]}>{item.label}</Text>
                      <Text style={styles.optionMeta}>{item.meta}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>推理等级（从低到高）</Text>
            <View style={styles.levelRow}>
              {reasoningLevelOptions.map((level) => {
                const selected = form.capabilities.reasoning_levels?.includes(level) ?? false;
                return (
                  <Pressable
                    key={level}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    onPress={() =>
                      onChange((current) => {
                        const levels = current.capabilities.reasoning_levels || [];
                        return {
                          ...current,
                          capabilities: {
                            ...current.capabilities,
                            reasoning_levels: selected
                              ? levels.filter((value) => value !== level)
                              : [...levels, level],
                          },
                        };
                      })
                    }
                    style={({ pressed }) =>
                      buttonFeedback([styles.levelPill, selected && styles.optionActive], pressed)
                    }
                  >
                    <Text numberOfLines={1} style={[styles.levelText, selected && styles.optionTitleActive]}>
                      {level}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>推理参数映射 JSON（可选）</Text>
              <TextInput
                accessibilityLabel="推理参数映射 JSON"
                autoCapitalize="none"
                multiline
                onChangeText={(value) =>
                  onChange((current) => ({
                    ...current,
                    capabilities: { ...current.capabilities, reasoning_parameter_mapping: value },
                  }))
                }
                placeholder='例如 {"thinking":{"type":"adaptive"}}'
                placeholderTextColor={palette.ink3}
                style={[styles.input, styles.multilineInput]}
                textAlignVertical="top"
                value={form.capabilities.reasoning_parameter_mapping || ""}
              />
            </View>

            <View
              onLayout={(event) => {
                fieldOffsetsRef.current.defaults = event.nativeEvent.layout.y;
              }}
              style={styles.field}
            >
              <Text style={styles.fieldLabel}>默认生成参数（留空表示继承系统默认值）</Text>
              <View style={styles.twoColRow}>
                <View style={styles.halfField}>
                  <Text style={styles.optionMeta}>温度 (0 - 2)</Text>
                  <TextInput
                    accessibilityLabel="默认温度"
                    keyboardType="decimal-pad"
                    onChangeText={(value) => onChange((current) => ({ ...current, defaultTemperature: value }))}
                    placeholder="例如 0.7"
                    placeholderTextColor={palette.ink3}
                    style={styles.input}
                    value={form.defaultTemperature}
                  />
                </View>
                <View style={styles.halfField}>
                  <Text style={styles.optionMeta}>核采样 (0 - 1)</Text>
                  <TextInput
                    accessibilityLabel="默认核采样"
                    keyboardType="decimal-pad"
                    onChangeText={(value) => onChange((current) => ({ ...current, defaultTopP: value }))}
                    placeholder="例如 1"
                    placeholderTextColor={palette.ink3}
                    style={styles.input}
                    value={form.defaultTopP}
                  />
                </View>
              </View>
              <View style={styles.field}>
                <Text style={styles.optionMeta}>最大输出长度</Text>
                <TextInput
                  accessibilityLabel="默认最大输出长度"
                  keyboardType="number-pad"
                  onChangeText={(value) => onChange((current) => ({ ...current, defaultMaxTokens: value }))}
                  placeholder="例如 4096"
                  placeholderTextColor={palette.ink3}
                  style={styles.input}
                  value={form.defaultMaxTokens}
                />
              </View>
              {fieldErrors.defaults ? <Text style={styles.fieldError}>{fieldErrors.defaults}</Text> : null}
            </View>
          </View>
        ) : null}
      </View>
    </ResponsiveFormModal>
  );
}

const makeStyles = ({ palette }: AppTheme) =>
  StyleSheet.create({
    sectionCard: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.lg,
      borderWidth: 1,
      gap: 10,
      padding: 12,
    },
    sectionTitle: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
    sectionHint: { color: palette.ink3, fontSize: font.caption, lineHeight: 18 },
    helperText: { color: palette.ink3, fontSize: font.caption - 0.5, lineHeight: 17 },
    protocolGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    protocolCard: {
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flexBasis: "48%",
      flexGrow: 1,
      paddingHorizontal: 11,
      paddingVertical: 10,
    },
    protocolCardFull: { flexBasis: "100%" },
    lockedCard: { opacity: 0.72 },
    twoColRow: { flexDirection: "row", gap: 8 },
    halfCard: {
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 11,
      paddingVertical: 10,
    },
    halfField: { flex: 1, gap: 4, minWidth: 0 },
    optionActive: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep },
    optionTitle: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold },
    optionTitleActive: { color: palette.brandLight },
    optionMeta: { color: palette.ink3, fontSize: font.caption - 0.5, lineHeight: 16, marginTop: 2 },
    capTitleRow: { alignItems: "center", flexDirection: "row", gap: 6, justifyContent: "space-between" },
    miniTag: {
      backgroundColor: palette.brandWashStrong,
      borderRadius: radius.xs,
      color: palette.brandLight,
      fontSize: font.micro - 1,
      fontWeight: weight.semibold,
      overflow: "hidden",
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    miniTagMuted: {
      backgroundColor: palette.surface3,
      borderRadius: radius.xs,
      color: palette.ink2,
      fontSize: font.micro - 1,
      overflow: "hidden",
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    field: { gap: 5 },
    fieldLabel: { color: palette.ink2, fontSize: font.caption, fontWeight: weight.semibold },
    input: {
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md - 2,
      borderWidth: 1,
      color: palette.ink1,
      includeFontPadding: false,
      lineHeight: 22,
      minHeight: 46,
      paddingHorizontal: 12,
      paddingVertical: 10,
      textAlignVertical: "center",
    },
    inputDisabled: { backgroundColor: palette.surface2, opacity: 0.65 },
    inputError: { borderColor: palette.err },
    multilineInput: { minHeight: 88, textAlignVertical: "top" },
    fieldError: { color: palette.err, fontSize: font.caption },
    collapseHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
      minHeight: 36,
    },
    collapseLead: { flex: 1, gap: 2, minWidth: 0 },
    collapseBody: { borderTopColor: palette.hairline, borderTopWidth: 1, gap: 10, paddingTop: 10 },
    featureList: { gap: 6 },
    featureRow: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 11,
      paddingVertical: 10,
    },
    featureText: { flex: 1, minWidth: 0 },
    levelRow: { flexDirection: "row", gap: 6 },
    levelPill: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 38,
      minWidth: 0,
      paddingHorizontal: 4,
    },
    levelText: { color: palette.ink2, fontSize: font.caption - 0.5, fontWeight: weight.medium },
    bannerError: {
      alignItems: "center",
      backgroundColor: palette.errWash,
      borderColor: palette.errBorder,
      borderRadius: radius.sm,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    bannerErrorText: { color: palette.err, flex: 1, fontSize: font.caption, fontWeight: weight.medium },
    primaryButton: {
      alignItems: "center",
      backgroundColor: palette.brand,
      borderRadius: radius.md,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 14,
    },
    secondaryButton: {
      alignItems: "center",
      backgroundColor: palette.well,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.md,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 14,
    },
    disabled: { opacity: 0.45 },
  });

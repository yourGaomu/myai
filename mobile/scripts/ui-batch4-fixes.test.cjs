const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      fileName: filename,
    });
    module._compile(outputText, filename);
  };
}

const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
let activeRender = null;

function makeReact() {
  const useEffect = (setup, deps) => {
    const render = activeRender;
    const slot = render.slot(() => ({}));
    if (!slot.deps || !deps || deps.some((dep, index) => !Object.is(dep, slot.deps[index]))) {
      render.effects.push(() => {
        slot.cleanup?.();
        slot.deps = deps;
        slot.cleanup = setup();
      });
    }
  };
  return {
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (initial) => activeRender.slot(() => ({ current: initial })),
    useState(initial) {
      const slot = activeRender.slot(() => ({ value: typeof initial === "function" ? initial() : initial }));
      const set = (update) => {
        slot.value = typeof update === "function" ? update(slot.value) : update;
      };
      return [slot.value, set];
    },
    useEffect,
    useLayoutEffect: useEffect,
  };
}

function createHarness() {
  const slots = [];
  return {
    render(component, props = {}) {
      let index = 0;
      const effects = [];
      activeRender = {
        effects,
        slot(init) {
          if (slots.length <= index) slots.push(init());
          return slots[index++];
        },
      };
      try {
        return component(props);
      } finally {
        activeRender = null;
        effects.forEach((run) => run());
      }
    },
    unmount() {
      slots.forEach((slot) => slot.cleanup?.());
    },
  };
}

function walkNodes(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) walkNodes(child, predicate, out);
    return out;
  }
  if (!node || typeof node !== "object") return out;
  if (predicate(node)) out.push(node);
  walkNodes(node.props?.children, predicate, out);
  return out;
}

function textContent(node) {
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  return textContent(node.props?.children);
}

const react = makeReact();
const copiedValues = [];
let themeMod, darkPalette, mockTheme, intentTraceMod, JevRawPayloadModal;

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
    Platform: { OS: "android", select: (c) => c.android ?? c.default },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: (styles) => styles },
    Text: "Text",
    View: "View",
  },
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../common/ResponsiveFormModal": {
    ResponsiveFormModal: ({ children, footer, title, visible }) =>
      visible ? jsx("ResponsiveFormModal", { title, footer }, [children, footer]) : null,
  },
  "../../utils/clipboard": {
    copyToClipboard: async (text) => {
      copiedValues.push(text);
      return true;
    },
  },
};

const originalLoad = Module._load;
try {
  Module._load = (name, ...args) => stubs[name] ?? originalLoad.call(Module, name, ...args);
  themeMod = require("../src/constants/theme.ts");
  darkPalette = themeMod.buildPalette(true, "blue", false);
  mockTheme = {
    ...themeMod.defaultAppearanceSettings,
    accent: "blue",
    font: themeMod.buildFont(14),
    isDark: true,
    palette: darkPalette,
    shadow: themeMod.buildShadow(true, darkPalette.brand),
  };
  intentTraceMod = require("../src/utils/intentTrace.ts");
  ({ JevRawPayloadModal } = require("../src/components/settings/JevRawPayloadModal.tsx"));
} finally {
  Module._load = originalLoad;
}

const settingsSrc = fs.readFileSync(
  path.join(__dirname, "..", "src", "components", "settings", "SettingsPanel.tsx"),
  "utf8",
);

test("UI-03: Auto Plan overview returns concise Chinese key-value items without technical truncation", () => {
  const jevItems = intentTraceMod.buildAutoPlanOverviewItems(
    {
      strategy: "jev",
      model: "jev-latest",
      has_api_key: true,
      plan_confidence: 0.55,
      execute_confidence: 0.85,
    },
    "jev",
  );
  assert.deepEqual(jevItems, [
    { label: "策略", value: "Jev" },
    { label: "模型", value: "jev-latest" },
    { label: "密钥", value: "已配置" },
    { label: "阈值", value: "0.55 / 0.85" },
  ]);

  const sysItems = intentTraceMod.buildAutoPlanOverviewItems(
    { strategy: "system", model: "jev-latest", has_api_key: false },
    "system",
  );
  assert.deepEqual(sysItems, [{ label: "策略", value: "系统内置" }]);

  assert.match(settingsSrc, /buildAutoPlanOverviewItems\(effectiveIntentConfig, intentStrategy\)/);
  assert.doesNotMatch(settingsSrc, /has_api_key=true/);
  assert.doesNotMatch(settingsSrc, /has_api_key=false/);
  assert.doesNotMatch(settingsSrc, /plan_confidence \{effectiveIntentConfig\.plan_confidence\}/);
});

test("UI-05: Collapsed JEV trace card streamlines tags while preserving UI-04 header and HTTP footer", () => {
  assert.match(settingsSrc, /style=\{styles\.intentTraceSummaryRow\}/);
  assert.match(settingsSrc, /style=\{styles\.intentTraceConclusion\}/);
  assert.match(settingsSrc, /style=\{styles\.intentTraceConfidence\}/);
  assert.doesNotMatch(settingsSrc, /会话：\{trace\.session_id/);
  assert.doesNotMatch(settingsSrc, /请求：\{trace\.request_id/);
  assert.doesNotMatch(settingsSrc, /判断结果：\{intentChoiceLabel\(trace\.choice\)\}/);
  // Preserves UI-04 assertions
  assert.match(settingsSrc, /style=\{styles\.intentTraceTopRow\}/);
  assert.match(settingsSrc, /HTTP \{trace\.http_status \|\| "-"\}/);
});

test("UI-06: JEV detail removes nested vertical ScrollView and JevRawPayloadModal supports format/tab/wrap/copy", async (t) => {
  const autoPlanBlock = settingsSrc.slice(
    settingsSrc.indexOf("const autoPlanSection ="),
    settingsSrc.indexOf("const subagentSection ="),
  );
  assert.ok(autoPlanBlock.length > 0);
  assert.doesNotMatch(autoPlanBlock, /nestedScrollEnabled/);
  assert.match(autoPlanBlock, /<JevRawPayloadModal/);

  copiedValues.length = 0;
  const h = createHarness();
  t.after(() => h.unmount());
  const reqRaw = JSON.stringify({ state: { latest_request: "hello" }, model: "jev-latest" });
  const resRaw = JSON.stringify({ answers: { intent: { choice: "explanation", confidence: 0.92 } } });
  const props = {
    buttonFeedback: (style) => style,
    onClose: () => {},
    requestBody: reqRaw,
    responseBody: resRaw,
    traceID: "438d99a1-1234-5678-9abc-def0123424cc",
    truncated: true,
    visible: true,
  };

  let tree = h.render(JevRawPayloadModal, props);
  const hScrolls = walkNodes(tree, (n) => n.type === "ScrollView" && n.props?.horizontal === true);
  assert.equal(hScrolls.length, 1);
  assert.match(textContent(tree), /"latest_request": "hello"/);

  // Switch to response tab
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n) === "响应体")[0].props.onPress();
  tree = h.render(JevRawPayloadModal, props);
  assert.match(textContent(tree), /"choice": "explanation"/);
  assert.match(textContent(tree), /已安全截断/);

  // Toggle wrap mode (removes horizontal ScrollView)
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n) === "自动换行")[0].props.onPress();
  tree = h.render(JevRawPayloadModal, props);
  assert.equal(walkNodes(tree, (n) => n.type === "ScrollView").length, 0);
  assert.match(textContent(tree), /横向滚动/);

  // Copy formatted response JSON
  await walkNodes(tree, (n) => n.type === "Pressable" && textContent(n) === "复制")[0].props.onPress();
  assert.equal(copiedValues.length, 1);
  assert.equal(copiedValues[0], JSON.stringify(JSON.parse(resRaw), null, 2));
});

test("UI-07: formatReadableBaseURL preserves origin/host and formatReadableID keeps prefix/suffix with copyable HashPill", () => {
  assert.equal(intentTraceMod.formatReadableBaseURL("https://api.starbridge.zone"), "https://api.starbridge.zone");
  assert.equal(
    intentTraceMod.formatReadableBaseURL("https://api.starbridge.zone/v1/systemone"),
    "https://api.starbridge.zone/v1/systemone",
  );
  assert.equal(
    intentTraceMod.formatReadableBaseURL("https://api.starbridge.zone/very/deep/internal/endpoint/v1/classify"),
    "https://api.starbridge.zone/…/classify",
  );
  assert.equal(
    intentTraceMod.formatReadableID("438d99a1-1234-5678-9abc-def0123424cc"),
    "438d99a1…3424cc",
  );
  assert.equal(intentTraceMod.formatReadableID("无"), "无");

  assert.match(settingsSrc, /<HashPill copyable fullWidth kind="url" label="Base URL" value=\{detail\.base_url\} \/>/);
  assert.match(settingsSrc, /<HashPill copyable kind="id" label="Trace ID" value=\{detail\.trace_id\} \/>/);
  assert.match(settingsSrc, /copyToClipboard\(trimmed\)/);
});

test("UI-08: Auto Plan API Key input gets full width with clear button in header and concise placeholders", () => {
  assert.match(settingsSrc, /style=\{styles\.intentKeyHeaderActions\}/);
  assert.match(settingsSrc, /留空保留现有密钥，输入新值可更新/);
  assert.doesNotMatch(settingsSrc, /留空表示保留旧密钥；输入新值则更新/);
  // Ensure the clear key button is rendered before the TextInput rather than inside generationInputRow
  const apiKeyBlock = settingsSrc.slice(
    settingsSrc.indexOf("{/* API Key */}"),
    settingsSrc.indexOf("{/* Model */}"),
  );
  assert.doesNotMatch(apiKeyBlock, /generationInputRow/);
  assert.ok(apiKeyBlock.indexOf("intentKeyClearBtn") < apiKeyBlock.indexOf("<TextInput"));
});

test("UI-09: Custom session filter shows leading UUID chars when unfocused and uses horizontal candidate chip bar", () => {
  const customFilterBlock = settingsSrc.slice(
    settingsSrc.indexOf('traceFilterMode === "custom" ?'),
    settingsSrc.indexOf("{intentTraceMessage ?"),
  );
  assert.match(customFilterBlock, /selection=\{!traceFilterFocused && traceCustomSessionID \? \{ start: 0, end: 0 \} : undefined\}/);
  assert.match(customFilterBlock, /<ScrollView[\s\S]*horizontal[\s\S]*showsHorizontalScrollIndicator=\{false\}/);
  assert.match(customFilterBlock, /已选会话：\{matchedFilterSession\.title \|\| "未命名会话"\}/);
});

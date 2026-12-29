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
    createContext: (defaultValue) => ({ defaultValue, Provider: "ContextProvider" }),
    useContext: (ctx) => ctx.defaultValue,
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

function flattenStyles(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyles));
  return typeof style === "object" ? style : {};
}

const react = makeReact();
let themeMod, darkPalette, mockTheme;
let sessionUtils, SessionSheet, ModelRouteGroupsSection;

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
    ActivityIndicator: "ActivityIndicator",
    Alert: { alert: () => {} },
    Platform: { OS: "android", select: (c) => c.android ?? c.default },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: {
      absoluteFill: { bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
      create: (styles) => styles,
      hairlineWidth: 1,
    },
    Text: "Text",
    TextInput: "TextInput",
    View: "View",
  },
  "@expo/vector-icons": { Feather: "Feather" },
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../common/BottomSheet": {
    BottomSheet: ({ children, visible }) => (visible ? jsx("BottomSheet", {}, children) : null),
  },
  "../common/ButtonContent": {
    ButtonContent: ({ text }) => jsx("Text", {}, text),
  },
  "../common/MotionEffects": { ShimmerProgressBar: "ShimmerProgressBar" },
  "../common/ResponsiveFormModal": {
    ResponsiveFormModal: ({ children, footer, footerBanner, title, visible }) =>
      visible ? jsx("ResponsiveFormModal", { title, footer, footerBanner }, [children, footerBanner, footer]) : null,
  },
  "../common/Segmented": { Segmented: "Segmented" },
  "../chat/TurnTokenUsage": { CacheUsageMeter: "CacheUsageMeter" },
  "../../screens/MobileScreenShell": {
    useMobileScrollShell: () => ({ scrollToTop: () => {} }),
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
  sessionUtils = require("../src/utils/session.ts");
  ({ SessionSheet } = require("../src/components/session/SessionSheet.tsx"));
  ({ ModelRouteGroupsSection } = require("../src/components/settings/ModelRouteGroupsSection.tsx"));
} finally {
  Module._load = originalLoad;
}

const sampleModels = [
  { id: "gpt-6.1-sol", name: "gpt-6.1-sol", provider: "kedaya", protocol: "openai-chat-completions", base_url: "https://xgapi.lol/v1", is_default: true, enabled: true },
  { id: "2", name: "gpt-5.5", provider: "openai", protocol: "openai-chat-completions", base_url: "https://api.wudi987.com/v1", enabled: true },
  { id: "gpt-5.5", name: "gpt-5.5", provider: "openai", protocol: "openai-chat-completions", base_url: "https://mikasa.icu/v1", enabled: true },
  { id: "grok-4.6", name: "grok-4.6", provider: "custom", protocol: "openai-chat-completions", base_url: "https://mikasa.icu/v1", enabled: true },
  { id: "grok-4.7", name: "grok-4.7", provider: "custom", protocol: "openai-chat-completions", base_url: "https://mikasa.icu/v1", enabled: true },
  { id: "grok-5.6", name: "grok-5.6", provider: "custom", protocol: "openai-chat-completions", base_url: "https://mikasa.icu/v1", enabled: true },
  { id: "mockllm", name: "mockllm", provider: "custom", protocol: "openai-chat-completions", base_url: "https://mock.local/v1", enabled: true },
  { id: "tx1", name: "tx1", provider: "custom", protocol: "openai-chat-completions", base_url: "https://tx.local/v1", enabled: true },
];

test("UI-12: unselected chat model card uses surface1 and action buttons share explicit border containers", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "components", "settings", "SettingsPanel.tsx"), "utf8");
  assert.match(src, /modelChip:\s*\{[\s\S]*backgroundColor:\s*palette\.surface1,[\s\S]*borderColor:\s*palette\.hairline,/);
  assert.match(src, /modelAction:\s*\{[\s\S]*borderColor:\s*palette\.hairlineStrong,[\s\S]*borderWidth:\s*1,/);
  assert.match(src, /modelActionDanger:\s*\{[\s\S]*borderColor:\s*palette\.errBorder,[\s\S]*borderWidth:\s*1,/);
});

test("UI-16: SessionSheet disambiguates duplicate gpt-5.5 entries and filters long model lists", (t) => {
  const dups = sessionUtils.duplicateModelDisplayNames(sampleModels);
  assert.equal(dups.has("gpt-5.5"), true);
  assert.equal(dups.has("gpt-6.1-sol"), false);

  const h = createHarness();
  t.after(() => h.unmount());
  const props = {
    activeSession: { id: "s1", title: "Test", model: "gpt-6.1-sol", context_window_k: 128 },
    canRename: false,
    connected: true,
    connectionLabel: "在线",
    contextFirst: false,
    currentModelID: "gpt-6.1-sol",
    models: sampleModels,
    onClose: () => {},
    onCompact: () => {},
    onReconnect: () => {},
    onRefreshUsage: () => {},
    onRequestContext: () => {},
    onSetAgentMode: () => {},
    onSetPermissionMode: () => {},
    onSwitchModel: () => {},
    pendingContext: false,
    pendingModels: false,
    pendingSettings: false,
    sessionID: "s1",
    visible: true,
  };
  let tree = h.render(SessionSheet, props);
  const radios = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio" && textContent(n).includes("gpt-5.5"));
  assert.equal(radios.length, 2);
  assert.match(textContent(radios[0]), /配置 ID: 2/);
  assert.match(textContent(radios[0]), /api\.wudi987\.com/);
  assert.match(textContent(radios[1]), /配置 ID: gpt-5\.5/);
  assert.match(textContent(radios[1]), /mikasa\.icu/);

  const searchInput = walkNodes(tree, (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "搜索模型")[0];
  assert.ok(searchInput);
  searchInput.props.onChangeText("wudi987");
  tree = h.render(SessionSheet, props);
  const filtered = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio" && textContent(n).includes("gpt-5.5"));
  assert.equal(filtered.length, 1);
  assert.match(textContent(filtered[0]), /配置 ID: 2/);
});

test("UI-25 & UI-26: route group editor uses modal with sticky banner, collapsible sections, search, and duplicate disambiguation", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const props = {
    connected: true,
    groups: [
      { id: "g1", name: "日常", members: ["2", "gpt-5.5"], strategy: "per_turn_fixed", fallback_enabled: true, enabled: true },
    ],
    models: sampleModels,
    onDelete: () => {},
    onSave: () => {},
    pending: false,
  };
  let tree = h.render(ModelRouteGroupsSection, props);
  // 已有路由组摘要区分同名 gpt-5.5
  assert.match(textContent(tree), /gpt-5\.5 \(ID: 2\)/);
  assert.match(textContent(tree), /gpt-5\.5 \(ID: gpt-5\.5\)/);

  // 点击新建路由组 -> 打开 ResponsiveFormModal 且带有粘性校验提示
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n).includes("新建路由组"))[0].props.onPress();
  tree = h.render(ModelRouteGroupsSection, props);
  const modal = walkNodes(tree, (n) => n.type === stubs["../common/ResponsiveFormModal"].ResponsiveFormModal)[0];
  assert.ok(modal);
  assert.match(textContent(modal.props.footerBanner), /请填写路由组 ID 和名称/);

  // 候选默认仅展示前 6 项，并可搜索展开
  const initialCheckboxes = walkNodes(modal, (n) => n.props?.accessibilityRole === "checkbox" && textContent(n).includes("gpt-"));
  assert.ok(initialCheckboxes.length <= 6);
  const gpt55Rows = walkNodes(modal, (n) => n.props?.accessibilityRole === "checkbox" && textContent(n).includes("gpt-5.5"));
  assert.equal(gpt55Rows.length, 2);
  assert.match(textContent(gpt55Rows[0]), /配置 ID: 2/);
  assert.match(textContent(gpt55Rows[0]), /api\.wudi987\.com/);
  assert.match(textContent(gpt55Rows[1]), /配置 ID: gpt-5\.5/);
  assert.match(textContent(gpt55Rows[1]), /mikasa\.icu/);

  // 选中两条同名模型后，置顶已选区同样显示配置 ID 与域名
  gpt55Rows[0].props.onPress();
  gpt55Rows[1].props.onPress();
  tree = h.render(ModelRouteGroupsSection, props);
  const selectedText = textContent(tree);
  assert.match(selectedText, /已选 2 个/);
  assert.match(selectedText, /已选顺序（靠前优先）/);

  // 策略按钮等宽单行（flex: 1）
  const strategyRadios = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio" && ["每轮固定", "会话优先", "分阶段"].includes(textContent(n)));
  assert.equal(strategyRadios.length, 3);
  for (const radio of strategyRadios) {
    assert.equal(flattenStyles(radio.props.style).flex, 1);
  }

  // 意图分组与路由规则默认折叠
  assert.equal(walkNodes(tree, (n) => textContent(n) === "关闭分类").length, 0);
  assert.equal(walkNodes(tree, (n) => n.props?.accessibilityLabel === "规则名称").length, 0);

  // 展开意图分组后使用单列单选列表，并区分两个 gpt-5.5
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n).includes("意图分组（可选）"))[0].props.onPress();
  tree = h.render(ModelRouteGroupsSection, props);
  const intentRadios = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio" && textContent(n).includes("gpt-5.5"));
  assert.equal(intentRadios.length, 2);
  assert.match(textContent(intentRadios[0]), /配置 ID: 2/);
  assert.match(textContent(intentRadios[1]), /配置 ID: gpt-5\.5/);

  // 搜索候选模型可过滤到 tx1
  const search = walkNodes(tree, (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "搜索候选模型")[0];
  search.props.onChangeText("tx1");
  tree = h.render(ModelRouteGroupsSection, props);
  assert.ok(walkNodes(tree, (n) => n.props?.accessibilityRole === "checkbox" && textContent(n).includes("tx1")).length === 1);
});

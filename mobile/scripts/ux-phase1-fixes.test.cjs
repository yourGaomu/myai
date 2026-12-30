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
    Fragment: "Fragment",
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
let ModelPickerSheet, PermissionModePickerSheet, permissionModeOptions, PermissionSheet, BottomSheet, Composer;

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
    ActivityIndicator: "ActivityIndicator",
    Animated: {
      View: "AnimatedView",
      Value: class {
        constructor(v) { this.value = v; }
        setValue(v) { this.value = v; }
        stopAnimation() {}
      },
      timing: () => ({ start: (cb) => cb?.({ finished: true }) }),
      spring: () => ({ start: (cb) => cb?.({ finished: true }) }),
      parallel: () => ({ start: (cb) => cb?.({ finished: true }) }),
    },
    Easing: { in: (fn) => fn, out: (fn) => fn, quad: (t) => t },
    Image: "Image",
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Platform: { OS: "android", select: (c) => c.android ?? c.default },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: {
      absoluteFill: { bottom: 0, left: 0, position: "absolute", right: 0, top: 0 },
      create: (styles) => styles,
    },
    Text: "Text",
    TextInput: "TextInput",
    View: "View",
    useWindowDimensions: () => ({ width: 412, height: 915 }),
  },
  "react-native-safe-area-context": {
    useSafeAreaInsets: () => ({ top: 24, bottom: 26, left: 0, right: 0 }),
  },
  "@expo/vector-icons": { Feather: "Feather" },
  "expo-haptics": {
    ImpactFeedbackStyle: { Light: "light" },
    impactAsync: async () => {},
    selectionAsync: async () => {},
  },
  "expo-linear-gradient": { LinearGradient: "LinearGradient" },
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../../hooks/useWallpaperConfig": {
    useWallpaper: () => ({ isWallpaperActive: false }),
  },
  "../common/BottomSheet": {
    BottomSheet: ({ accessibilityLabel, children, footer, visible }) =>
      visible ? jsx("BottomSheet", { accessibilityLabel, footer }, [children]) : null,
  },
  "../common/CharacterAvatar": { CharacterAvatar: "CharacterAvatar" },
  "../common/MotionEffects": { PulseDot: "PulseDot", useReduceMotion: () => true },
  "./MotionEffects": { PulseDot: "PulseDot", useReduceMotion: () => true },
  "./OverlayPortal": {
    OverlayModal: ({ children, visible }) => (visible ? jsx("OverlayModal", {}, children) : null),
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
  ({ ModelPickerSheet } = require("../src/components/session/ModelPickerSheet.tsx"));
  ({ PermissionModePickerSheet, permissionModeOptions } = require("../src/components/session/PermissionModePickerSheet.tsx"));
  ({ PermissionSheet } = require("../src/components/permissions/PermissionSheet.tsx"));
  ({ BottomSheet } = require("../src/components/common/BottomSheet.tsx"));
  ({ Composer } = require("../src/components/chat/Composer.tsx"));
} finally {
  Module._load = originalLoad;
}

const srcRoot = path.join(__dirname, "..", "src");
const readSrc = (...parts) => fs.readFileSync(path.join(srcRoot, ...parts), "utf8");

test("UX-01: ModelPickerSheet groups route groups & models, disambiguates duplicates, filters, and auto-closes on select", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const selected = [];
  let closed = 0;
  const models = [
    { id: "rg-1", name: "日常路由", is_route_group: true, enabled: true },
    { id: "m1", name: "gpt-5.5", protocol: "openai-chat-completions", base_url: "https://a.example.com/v1", enabled: true },
    { id: "m2", name: "gpt-5.5", protocol: "openai-chat-completions", base_url: "https://b.example.com/v1", enabled: true },
    { id: "m3", name: "claude-sonnet", protocol: "anthropic-messages", enabled: true },
    { id: "m4", name: "gemini-pro", protocol: "google-generative-ai", enabled: true },
    { id: "m5", name: "mistral-large", protocol: "mistral-chat", enabled: true },
  ];
  const props = {
    connected: true,
    currentModelID: "m1",
    models,
    onClose: () => { closed += 1; },
    onSelectModel: (id) => selected.push(id),
    pendingModels: false,
    visible: true,
  };

  let tree = h.render(ModelPickerSheet, props);
  const fullText = textContent(tree);
  assert.match(fullText, /路由组/);
  assert.match(fullText, /聊天模型/);
  assert.match(fullText, /ID: m1/);
  assert.match(fullText, /ID: m2/);

  // Search box visible when > 5 enabled models
  const searchInput = walkNodes(tree, (n) => n.type === "TextInput")[0];
  assert.ok(searchInput);
  searchInput.props.onChangeText("claude");
  tree = h.render(ModelPickerSheet, props);
  const filteredRows = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio");
  assert.equal(filteredRows.length, 1);
  assert.match(textContent(filteredRows[0]), /claude-sonnet/);

  // Selecting calls onSelectModel and immediately closes sheet
  filteredRows[0].props.onPress();
  assert.deepEqual(selected, ["m3"]);
  assert.equal(closed, 1);
});

test("UX-03: PermissionModePickerSheet selects mode & closes, and Composer renders toned permission chip + model picker trigger", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  assert.equal(permissionModeOptions.length, 5);
  const chosen = [];
  let closed = 0;
  const sheetTree = h.render(PermissionModePickerSheet, {
    disabled: false,
    onClose: () => { closed += 1; },
    onSelect: (mode) => chosen.push(mode),
    value: "ask",
    visible: true,
  });
  const fullOption = walkNodes(sheetTree, (n) => n.props?.accessibilityRole === "radio" && textContent(n).includes("完全开放"))[0];
  fullOption.props.onPress();
  assert.deepEqual(chosen, ["full"]);
  assert.equal(closed, 1);

  let openedModel = 0;
  let openedPerm = 0;
  const ch = createHarness();
  t.after(() => ch.unmount());
  const composerTree = ch.render(Composer, {
    attachedFiles: [],
    buttonFeedback: (s) => s,
    canPause: false,
    messageInput: "",
    modelLabel: "gpt-6.1-sol",
    onBrowseWorkspace: () => {},
    onCancelUpload: () => {},
    onChangeMessage: () => {},
    onOpenModelPicker: () => { openedModel += 1; },
    onOpenPermissionMode: () => { openedPerm += 1; },
    onOpenSession: () => {},
    onPause: () => {},
    onRemoveAttachedFile: () => {},
    onSend: () => {},
    onTogglePlan: () => {},
    onUploadFile: () => {},
    pendingPause: false,
    pendingSend: false,
    pendingUpload: false,
    permissionMode: "full",
    permissionModeDisabled: false,
    planMode: false,
    planPending: false,
  });
  const permChip = walkNodes(composerTree, (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "工具权限：完全开放")[0];
  assert.ok(permChip);
  assert.equal(flattenStyles(permChip.props.style({ pressed: false })).borderColor, darkPalette.warn);
  permChip.props.onPress();
  assert.equal(openedPerm, 1);

  const modelChip = walkNodes(composerTree, (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "切换模型")[0];
  assert.ok(modelChip);
  modelChip.props.onPress();
  assert.equal(openedModel, 1);
});

test("UX-12: BottomSheet renders sticky footer outside ScrollView and PermissionSheet pins actions & collapses long commands", (t) => {
  const bh = createHarness();
  t.after(() => bh.unmount());
  const footerNode = jsx("FooterSentinel", {});
  const sheetTree = bh.render(BottomSheet, {
    accessibilityLabel: "测试弹层",
    children: jsx("BodyItem", {}),
    footer: footerNode,
    onDismiss: () => {},
    visible: true,
  });
  const panel = walkNodes(sheetTree, (n) => n.props?.accessibilityLabel === "测试弹层")[0];
  const scrollIdx = panel.props.children.findIndex((c) => c?.type === "ScrollView");
  const footerIdx = panel.props.children.findIndex((c) => c?.type === "View" && c.props?.children === footerNode);
  assert.ok(scrollIdx >= 0 && footerIdx > scrollIdx);

  const ph = createHarness();
  t.after(() => ph.unmount());
  const longCommand = "echo " + "very-long-argument-".repeat(30);
  const props = {
    deviceID: "dev-1",
    onAllow: () => {},
    onAllowSession: () => {},
    onDeny: () => {},
    onMinimize: () => {},
    onOpenPolicy: () => {},
    permission: {
      approvalID: "ap-1",
      arguments: JSON.stringify({ command: longCommand }),
      name: "run_command",
      permission: "shell",
      requestID: "req-1",
      sessionID: "s1",
    },
    policyLabel: "谨慎询问",
    visible: true,
  };
  let permTree = ph.render(PermissionSheet, props);
  assert.equal(permTree.props.accessibilityLabel, "权限确认");
  assert.ok(permTree.props.footer);
  assert.match(textContent(permTree.props.footer), /拒绝本次/);
  assert.match(textContent(permTree.props.footer), /允许运行/);

  const toggleBtn = walkNodes(permTree, (n) => n.type === "Pressable" && textContent(n) === "展开完整命令")[0];
  assert.ok(toggleBtn);
  toggleBtn.props.onPress();
  permTree = ph.render(PermissionSheet, props);
  assert.ok(walkNodes(permTree, (n) => n.type === "Pressable" && textContent(n) === "收起命令").length === 1);
});

test("UX-14: SessionsPanel placeholder boosted, MotionSettings uploadBtn outlined, Auto Plan badges deduplicated", () => {
  const sessionsSrc = readSrc("components", "sessions", "SessionsPanel.tsx");
  assert.match(sessionsSrc, /placeholderTextColor=\{palette\.ink3\}/);
  assert.match(sessionsSrc, /includeFontPadding:\s*false/);

  const motionSrc = readSrc("components", "settings", "sections", "MotionSettings.tsx");
  assert.match(motionSrc, /uploadBtn:\s*\{[\s\S]*backgroundColor:\s*palette\.surface2[\s\S]*borderColor:\s*palette\.brandDeep/);

  const settingsSrc = readSrc("components", "settings", "SettingsPanel.tsx");
  const strategyBlock = settingsSrc.slice(
    settingsSrc.indexOf("intentStrategies.map"),
    settingsSrc.indexOf('intentStrategy !== "jev" && effectiveIntentConfig.strategy'),
  );
  assert.match(strategyBlock, /当前生效/);
  assert.match(strategyBlock, /待保存/);
  assert.doesNotMatch(strategyBlock, /已选中/);
});

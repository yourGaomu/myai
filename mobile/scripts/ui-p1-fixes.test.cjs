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
const platform = { OS: "android", select(choices) { return choices[this.OS] ?? choices.default; } };
const backListeners = [];
let activeRender = null;
let idSeq = 0;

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
    useContext: (ctx) => activeRender.contexts.get(ctx) ?? ctx.defaultValue,
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useId: () => activeRender.slot(() => `oid-${++idSeq}`),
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

function createHarness(contexts = new Map()) {
  const slots = [];
  let mounted = true;
  return {
    contexts,
    render(component, props = {}) {
      let index = 0;
      const effects = [];
      activeRender = {
        contexts,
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
      if (!mounted) return;
      mounted = false;
      slots.forEach((slot) => slot.cleanup?.());
    },
  };
}

function flattenStyles(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyles));
  return typeof style === "object" ? style : {};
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

function hexLuminance(hex) {
  const raw = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = parseInt(raw.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex, bgHex) {
  const l1 = hexLuminance(fgHex);
  const l2 = hexLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const react = makeReact();
let themeMod, darkPalette, mockTheme;

const scrollToTopCalls = [];
const mockScrollShell = {
  MobileScrollContext: { defaultValue: { scrollToTop: () => {} }, Provider: "ContextProvider" },
  useMobileScrollShell: () => ({ scrollToTop: (animated) => scrollToTopCalls.push(animated) }),
};

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
    ActivityIndicator: "ActivityIndicator",
    Alert: { alert: () => {} },
    Animated: {
      View: "AnimatedView",
      Value: class {
        constructor(v) { this.value = v; }
        setValue(v) { this.value = v; }
        stopAnimation() {}
        interpolate() { return 0; }
      },
      timing: () => ({ start: (cb) => cb?.({ finished: true }) }),
      spring: () => ({ start: (cb) => cb?.({ finished: true }) }),
      parallel: () => ({ start: (cb) => cb?.({ finished: true }) }),
    },
    BackHandler: {
      addEventListener(event, handler) {
        assert.equal(event, "hardwareBackPress");
        backListeners.push(handler);
        return {
          remove() {
            const idx = backListeners.indexOf(handler);
            if (idx >= 0) backListeners.splice(idx, 1);
          },
        };
      },
    },
    Easing: { in: (fn) => fn, out: (fn) => fn, quad: (t) => t, cubic: (t) => t },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Modal: "NativeModal",
    Platform: platform,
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
    useWindowDimensions: () => ({ width: 412, height: 915 }),
  },
  "react-native-safe-area-context": {
    SafeAreaView: "SafeAreaView",
    useSafeAreaInsets: () => ({ top: 24, bottom: 26, left: 0, right: 0 }),
  },
  "@expo/vector-icons": { Feather: "Feather" },
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../common/ButtonContent": { ButtonContent: "ButtonContent" },
  "../common/CharacterAvatar": { CharacterAvatar: "CharacterAvatar" },
  "../common/MotionEffects": { PulseDot: "PulseDot", useReduceMotion: () => true },
  "./MotionEffects": { PulseDot: "PulseDot", useReduceMotion: () => true },
  "../common/ResponsiveFormModal": {
    ResponsiveFormModal: ({ children, footer, footerBanner, visible }) =>
      visible ? jsx("ResponsiveFormModal", { footer, footerBanner }, [children, footerBanner, footer]) : null,
  },
  "./ScreenHeader": { HeaderIconButton: "HeaderIconButton" },
  "../../screens/MobileScreenShell": mockScrollShell,
  "../../utils/motionRegistry": {
    activityStatusLabel: (a) => a || "已就绪",
    activityToMotionSlot: (a) => a || "idle",
  },
};

const originalLoad = Module._load;
let OverlayPortalProvider, OverlayPortalHost, OverlayModal;
let BottomSheet, MobileScreenShell, AppHeader, ModelRouteGroupsSection, AIMemoryPanel;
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
  ({ OverlayPortalProvider, OverlayPortalHost, OverlayModal } = require("../src/components/common/OverlayPortal.tsx"));
  ({ BottomSheet } = require("../src/components/common/BottomSheet.tsx"));
  ({ MobileScreenShell } = require("../src/screens/MobileScreenShell.tsx"));
  ({ AppHeader } = require("../src/components/layout/AppHeader.tsx"));
  ({ ModelRouteGroupsSection } = require("../src/components/settings/ModelRouteGroupsSection.tsx"));
  ({ AIMemoryPanel } = require("../src/components/knowledge/AIMemoryPanel.tsx"));
} finally {
  Module._load = originalLoad;
}

test("UI-01: MobileScreenShell clips stage cleanly and AppHeader stays opaque when scrolled", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const headerNode = jsx("HeaderSentinel", {});
  const shellTree = h.render(MobileScreenShell, {
    bottomDock: null,
    bottomSafePadding: 26,
    children: jsx("ChatBody", {}),
    floatingHeader: false,
    fullBleed: true,
    header: headerNode,
    scrollEnabled: false,
    scrollKey: "chat",
  });
  const kbd = walkNodes(shellTree, (n) => n.type === "KeyboardAvoidingView")[0];
  assert.equal(kbd.props.children[0], headerNode);
  const stage = kbd.props.children[1];
  assert.equal(flattenStyles(stage.props.style).overflow, "hidden");
  assert.equal(flattenStyles(stage.props.children[0].props.style).paddingTop, 0);
  // 底部安全区垫块存在，确保滚动内容不会延伸进系统三键导航区
  const spacer = kbd.props.children[3];
  assert.equal(flattenStyles(spacer.props.style).height, 26);

  const hh = createHarness();
  t.after(() => hh.unmount());
  const appHeaderTree = hh.render(AppHeader, {
    activity: "idle",
    busy: false,
    connected: true,
    deviceID: "server-agent",
    emptyHome: false,
    nearHeader: true,
    onNewSession: () => {},
    onOpenContext: () => {},
    onOpenMenu: () => {},
    onOpenSession: () => {},
    planMode: false,
    scrolled: true,
    status: "connected",
    title: "Test chat",
    topInset: 24,
    waiting: false,
  });
  const rootStyle = flattenStyles(appHeaderTree.props.style);
  assert.equal(rootStyle.backgroundColor, darkPalette.floatingGlass);
  assert.equal(rootStyle.borderBottomWidth, 1);
  // 角色状态岛不再降到 0.26 半透明
  const fadedNodes = walkNodes(appHeaderTree, (n) => n.type === "AnimatedView" && flattenStyles(n.props.style).opacity === 0.26);
  assert.equal(fadedNodes.length, 0);
});

test("UI-02: OverlayPortal renders in-window overlays, consumes Android back LIFO, and BottomSheet pads nav bar on sheet", (t) => {
  platform.OS = "android";
  backListeners.length = 0;
  const providerHarness = createHarness();
  const hostHarness = createHarness();
  const modalA = createHarness();
  const modalB = createHarness();
  t.after(() => {
    modalA.unmount();
    modalB.unmount();
    hostHarness.unmount();
    providerHarness.unmount();
  });

  const providerTree = providerHarness.render(OverlayPortalProvider, { children: null });
  const portalCtx = providerTree.props.value;
  // Find actual context key by rendering OverlayPortalProvider once with a consumer isn't needed;
  // verify via fallback + BottomSheet structure and source wiring.
  const srcPath = path.join(__dirname, "..", "src", "components", "common");
  for (const file of ["BottomSheet.tsx", "ResponsiveFormModal.tsx", "ConfirmModal.tsx"]) {
    const content = fs.readFileSync(path.join(srcPath, file), "utf8");
    assert.match(content, /<OverlayModal\b/);
    assert.doesNotMatch(content, /<Modal\b/);
  }
  const drawerContent = fs.readFileSync(path.join(__dirname, "..", "src", "components", "navigation", "SideDrawer.tsx"), "utf8");
  assert.match(drawerContent, /<OverlayModal\b/);
  assert.doesNotMatch(drawerContent, /<Modal\b/);
  const inspectionContent = fs.readFileSync(path.join(__dirname, "..", "src", "components", "subagents", "SubagentInspectionModal.tsx"), "utf8");
  assert.match(inspectionContent, /<OverlayModal\b/);
  assert.doesNotMatch(inspectionContent, /<Modal\b/);

  // 确认 SharedAssetCard 保持原样未被替换（兼容既有 asset-image-preview.test.cjs）
  const sharedAssetContent = fs.readFileSync(path.join(__dirname, "..", "src", "components", "chat", "SharedAssetCard.tsx"), "utf8");
  assert.match(sharedAssetContent, /<Modal\b/);

  // 验证 portal LIFO 栈与返回键消费逻辑
  const closed = [];
  portalCtx.setCloseHandler("a", () => closed.push("a"));
  portalCtx.upsert("a", jsx("SheetA", {}));
  portalCtx.setCloseHandler("b", () => closed.push("b"));
  portalCtx.upsert("b", jsx("SheetB", {}));
  assert.equal(portalCtx.closeTop(), true);
  assert.deepEqual(closed, ["b"]);
  portalCtx.remove("b");
  assert.equal(portalCtx.closeTop(), true);
  assert.deepEqual(closed, ["b", "a"]);
  portalCtx.remove("a");
  assert.equal(portalCtx.closeTop(), false);

  // 验证 BottomSheet 将底部安全区内边距加在实底 sheet 上，避免列表文字进入系统三键栏
  const sheetHarness = createHarness();
  t.after(() => sheetHarness.unmount());
  const sheetTree = sheetHarness.render(BottomSheet, {
    accessibilityLabel: "会话设置",
    children: jsx("ListItem", {}),
    onDismiss: () => {},
    visible: true,
  });
  const sheetPanel = walkNodes(sheetTree, (n) => n.props?.accessibilityLabel === "会话设置")[0];
  assert.equal(flattenStyles(sheetPanel.props.style).paddingBottom, 26);
  const sheetScroll = walkNodes(sheetPanel, (n) => n.type === "ScrollView")[0];
  assert.equal(flattenStyles(sheetScroll.props.contentContainerStyle).paddingBottom, 14);
});

test("UI-10: MobileScreenShell resets child scrollKey, restores preserved home offset, and route group collapse scrolls top", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const scrollCalls = [];
  const mockScrollRef = { scrollTo: (args) => scrollCalls.push(args) };

  let tree = h.render(MobileScreenShell, {
    bottomDock: null,
    bottomSafePadding: 26,
    children: jsx("Home", {}),
    header: jsx("Header", {}),
    preserveScrollKeys: ["settings:home:root"],
    resetPreservedTrigger: "settings",
    scrollKey: "settings:home:root",
  });
  let sv = walkNodes(tree, (n) => n.type === "ScrollView")[0];
  assert.equal(sv.key, "settings:home:root");
  sv.props.ref.current = mockScrollRef;
  sv.props.onScroll({ nativeEvent: { contentOffset: { y: 420 } } });

  // 进入二级页「技能」：scrollKey 变化使 ScrollView 重挂载，不会恢复首页偏移
  tree = h.render(MobileScreenShell, {
    bottomDock: null,
    bottomSafePadding: 26,
    children: jsx("Skills", {}),
    header: jsx("Header", {}),
    preserveScrollKeys: ["settings:home:root"],
    resetPreservedTrigger: "settings",
    scrollKey: "settings:skill:root",
  });
  sv = walkNodes(tree, (n) => n.type === "ScrollView")[0];
  assert.equal(sv.key, "settings:skill:root");
  sv.props.ref.current = mockScrollRef;
  sv.props.onContentSizeChange();
  assert.deepEqual(scrollCalls, []);

  // 返回设置首页：自动恢复此前记录的 420 偏移
  tree = h.render(MobileScreenShell, {
    bottomDock: null,
    bottomSafePadding: 26,
    children: jsx("Home", {}),
    header: jsx("Header", {}),
    preserveScrollKeys: ["settings:home:root"],
    resetPreservedTrigger: "settings",
    scrollKey: "settings:home:root",
  });
  sv = walkNodes(tree, (n) => n.type === "ScrollView")[0];
  sv.props.ref.current = mockScrollRef;
  sv.props.onContentSizeChange();
  assert.deepEqual(scrollCalls, [{ animated: false, y: 420 }]);

  // 路由组编辑器点击「收起」应平滑滚回顶部
  scrollToTopCalls.length = 0;
  const rg = createHarness();
  t.after(() => rg.unmount());
  const rgProps = {
    connected: true,
    groups: [],
    models: [{ id: "m1", name: "gpt-6.1-sol", enabled: true }],
    onDelete: () => {},
    onSave: () => {},
    pending: false,
  };
  let rgTree = rg.render(ModelRouteGroupsSection, rgProps);
  walkNodes(rgTree, (n) => n.type === "Pressable" && textContent(n).includes("新建路由组"))[0].props.onPress();
  rgTree = rg.render(ModelRouteGroupsSection, rgProps);
  walkNodes(rgTree, (n) => n.type === "Pressable" && textContent(n).includes("收起"))[0].props.onPress();
  assert.deepEqual(scrollToTopCalls, [true]);
});

test("UI-13: AIMemoryPanel pending candidate banner prevents left/right overlap", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const tree = h.render(AIMemoryPanel, {
    buttonFeedback: (style) => style,
    candidates: [{ id: "c1", status: "pending", kind: "experience", title: "Test", content: { goal: "Goal" }, tags: [] }],
    dreamRuns: [],
    extractionJobs: [],
    memories: [],
    message: "",
    onApproveCandidate: () => true,
    onCreateMemory: () => true,
    onDeleteMemory: () => true,
    onRefreshCandidates: () => true,
    onRefreshDreamRuns: () => true,
    onRefreshExtractionJobs: () => true,
    onRefreshMemories: () => true,
    onRejectCandidate: () => true,
    onRestoreMemory: () => true,
    onRetryExtractionJob: () => true,
    onRunDream: () => true,
    onUpdateMemory: () => true,
    pending: false,
  });
  const header = walkNodes(tree, (n) => n.type === "Pressable" && textContent(n).includes("待审核记忆候选"))[0];
  const [leftGroup, rightGroup] = header.props.children;
  const leftStyle = flattenStyles(leftGroup.props.style);
  const rightStyle = flattenStyles(rightGroup.props.style);
  assert.equal(leftStyle.flex, 1);
  assert.equal(leftStyle.minWidth, 0);
  assert.equal(rightStyle.flex, undefined);
  assert.equal(rightStyle.flexShrink, 0);
  const titleNode = walkNodes(leftGroup, (n) => n.type === "Text")[0];
  assert.equal(flattenStyles(titleNode.props.style).flexShrink, 1);
  assert.equal(titleNode.props.numberOfLines, 2);
});

test("UI-24: dark theme contrast tokens upgraded and route group member text explicitly uses high-contrast ink1", (t) => {
  assert.ok(contrastRatio(darkPalette.ink4, darkPalette.surface1) >= 4.4);
  assert.ok(contrastRatio(darkPalette.ink3, darkPalette.well) >= 4.5);

  const h = createHarness();
  t.after(() => h.unmount());
  const props = {
    connected: true,
    groups: [],
    models: [
      { id: "m1", name: "gpt-6.1-sol", enabled: true },
      { id: "m2", name: "gpt-5.5", enabled: true },
    ],
    onDelete: () => {},
    onSave: () => {},
    pending: false,
  };
  let tree = h.render(ModelRouteGroupsSection, props);
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n).includes("新建路由组"))[0].props.onPress();
  tree = h.render(ModelRouteGroupsSection, props);

  const modelText = walkNodes(tree, (n) => n.type === "Text" && textContent(n) === "gpt-6.1-sol")[0];
  assert.equal(flattenStyles(modelText.props.style).color, darkPalette.ink1);
  const inputs = walkNodes(tree, (n) => n.type === "TextInput");
  assert.ok(inputs.length >= 2);
  for (const input of inputs) {
    assert.equal(input.props.placeholderTextColor, darkPalette.ink3);
  }

  // 勾选后整行出现高亮底色与描边，文字保持 ink1 且加粗
  walkNodes(tree, (n) => n.props?.accessibilityRole === "checkbox" && textContent(n).includes("gpt-6.1-sol"))[0].props.onPress();
  tree = h.render(ModelRouteGroupsSection, props);
  const selectedText = walkNodes(tree, (n) => n.type === "Text" && textContent(n) === "gpt-6.1-sol")[0];
  assert.equal(flattenStyles(selectedText.props.style).color, darkPalette.ink1);
  assert.equal(flattenStyles(selectedText.props.style).fontWeight, themeMod.weight.semibold);
  const selectedRow = walkNodes(tree, (n) => n.type === "View" && flattenStyles(n.props.style).backgroundColor === darkPalette.brandWash)[0];
  assert.ok(selectedRow);
});

test("UI-04: JEV intent trace card top row wraps cleanly without clipping time/latency and keeps HTTP status in footer", () => {
  const settingsSrc = fs.readFileSync(path.join(__dirname, "..", "src", "components", "settings", "SettingsPanel.tsx"), "utf8");
  assert.match(settingsSrc, /style=\{styles\.intentTraceTopRow\}/);
  assert.match(settingsSrc, /style=\{styles\.intentTraceBadges\}/);
  assert.match(settingsSrc, /style=\{styles\.intentTraceTimeText\}/);
  assert.match(settingsSrc, /HTTP \{trace\.http_status \|\| "-"\}/);
  assert.match(settingsSrc, /intentTraceTopRow:\s*\{[\s\S]*flexWrap:\s*"wrap"[\s\S]*justifyContent:\s*"space-between"/);
  assert.match(settingsSrc, /intentTraceTimeText:\s*\{[\s\S]*flexShrink:\s*0/);
  assert.doesNotMatch(settingsSrc, /处理方式：\{intentActionLabel\(trace\.route \|\| trace\.action\)\}/);
});

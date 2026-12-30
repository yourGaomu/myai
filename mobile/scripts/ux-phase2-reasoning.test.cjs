const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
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

const react = makeReact();
let themeMod, darkPalette, mockTheme;
let ReasoningLevelPickerSheet, Composer, useSessionSettingsActions;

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
    },
    Image: "Image",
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
    BottomSheet: ({ accessibilityLabel, children, visible }) =>
      visible ? jsx("BottomSheet", { accessibilityLabel }, [children]) : null,
  },
  "../common/MotionEffects": { PulseDot: "PulseDot", useReduceMotion: () => true },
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
  ({ ReasoningLevelPickerSheet } = require("../src/components/session/ReasoningLevelPickerSheet.tsx"));
  ({ Composer } = require("../src/components/chat/Composer.tsx"));
  ({ useSessionSettingsActions } = require("../src/hooks/useSessionSettingsActions.ts"));
} finally {
  Module._load = originalLoad;
}

test("UX-02: ReasoningLevelPickerSheet lists default/off/declared levels, selects, and auto-closes", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const selected = [];
  let closed = 0;
  const tree = h.render(ReasoningLevelPickerSheet, {
    disabled: false,
    levels: ["low", "MEDIUM", "high", "low"],
    onClose: () => { closed += 1; },
    onSelect: (level) => selected.push(level),
    value: "low",
    visible: true,
  });

  const rows = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio");
  // default + off + low + medium + high = 5 (deduped)
  assert.equal(rows.length, 5);
  assert.match(textContent(rows[0]), /默认（跟随模型）/);
  assert.match(textContent(rows[1]), /关闭思考/);
  assert.match(textContent(rows[3]), /^中/);

  rows[4].props.onPress();
  assert.deepEqual(selected, ["high"]);
  assert.equal(closed, 1);
});

test("UX-02: Composer hides reasoning chip for non-reasoning models and shows highlighted chip when declared", (t) => {
  const baseProps = {
    attachedFiles: [],
    buttonFeedback: (s) => s,
    canPause: false,
    messageInput: "",
    modelLabel: "gpt-6.1-sol",
    onBrowseWorkspace: () => {},
    onCancelUpload: () => {},
    onChangeMessage: () => {},
    onOpenReasoningPicker: () => { opened += 1; },
    onOpenSession: () => {},
    onPause: () => {},
    onRemoveAttachedFile: () => {},
    onSend: () => {},
    onTogglePlan: () => {},
    onUploadFile: () => {},
    pendingPause: false,
    pendingSend: false,
    pendingUpload: false,
    planMode: false,
    planPending: false,
  };
  let opened = 0;

  const h1 = createHarness();
  t.after(() => h1.unmount());
  const hiddenTree = h1.render(Composer, { ...baseProps, reasoningLevels: [], reasoningLevel: "" });
  assert.equal(walkNodes(hiddenTree, (n) => (n.props?.accessibilityLabel || "").startsWith("思考程度：")).length, 0);

  const h2 = createHarness();
  t.after(() => h2.unmount());
  const shownTree = h2.render(Composer, { ...baseProps, reasoningLevels: ["low", "high"], reasoningLevel: "high" });
  const chip = walkNodes(shownTree, (n) => n.props?.accessibilityLabel === "思考程度：高")[0];
  assert.ok(chip);
  assert.match(textContent(chip), /思考·高/);
  chip.props.onPress();
  assert.equal(opened, 1);
});

test("UX-02: setReasoningLevel sends session_generation_set with preserve_numeric_overrides=true", (t) => {
  const sent = [];
  const pending = [];
  const h = createHarness();
  t.after(() => h.unmount());
  const actions = h.render(useSessionSettingsActions, {
    activeRequestIDRef: { current: "" },
    isSessionBusy: () => false,
    requestSessionMapRef: { current: {} },
    resetActiveAssistant: () => {},
    sendEnvelope: (type, overrides) => {
      sent.push({ type, overrides });
      return true;
    },
    sessionID: "sess-1",
    sessionIDRef: { current: "sess-1" },
    setSessionLastUsage: () => {},
    setSessionPendingRequest: () => {},
    startPending: (action) => pending.push(["start", action]),
    stopPending: (action) => pending.push(["stop", action]),
  });

  actions.setReasoningLevel("high");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "session_generation_set");
  assert.equal(sent[0].overrides.session_id, "sess-1");
  assert.equal(sent[0].overrides.payload.preserve_numeric_overrides, true);
  assert.equal(sent[0].overrides.payload.settings.reasoning_level, "high");
  assert.deepEqual(pending, [["start", "generation"]]);
});

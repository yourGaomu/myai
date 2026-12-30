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
let changesUtils, sessionUtils, useImageModelState, ChangesPanel, MotionSettings;

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
    ActivityIndicator: "ActivityIndicator",
    Platform: { OS: "android", select: (c) => c.android ?? c.default },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: (styles) => styles },
    Switch: "Switch",
    Text: "Text",
    View: "View",
  },
  "@expo/vector-icons": { Feather: "Feather" },
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../../../hooks/useMotionConfig": {
    useMotion: () => ({
      busySlot: null,
      pickAndSaveSlot: async () => ({ ok: false }),
      resetAllSlots: () => {},
      resetSlot: () => {},
      settings: { customSlots: {}, motionEnabled: true, reduceMotion: false },
      systemReduceMotion: false,
      updateMotionFlag: () => {},
      updateSlotAdjustments: () => {},
    }),
  },
  "../../../utils/motionRegistry": {
    motionSlotSpecs: [],
  },
  "../../common/CharacterAvatar": { CharacterAvatar: "CharacterAvatar" },
  "../../common/ConfirmModal": { ConfirmModal: "ConfirmModal" },
  "../common/ConfirmModal": { ConfirmModal: "ConfirmModal" },
  "../common/listStyles": { useListStyles: () => ({}) },
  "../common/MotionEffects": { SkeletonRows: "SkeletonRows" },
  "../common/Segmented": { Segmented: "Segmented" },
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
  changesUtils = require("../src/utils/changes.ts");
  sessionUtils = require("../src/utils/session.ts");
  ({ useImageModelState } = require("../src/hooks/useImageModelState.ts"));
  ({ ChangesPanel } = require("../src/components/changes/ChangesPanel.tsx"));
  ({ MotionSettings } = require("../src/components/settings/sections/MotionSettings.tsx"));
} finally {
  Module._load = originalLoad;
}

const srcRoot = path.join(__dirname, "..", "src");
const readSrc = (...parts) => fs.readFileSync(path.join(srcRoot, ...parts), "utf8");

test("UI-11: sessionStreamCard uses two-row layout giving titles full width with balanced actions", () => {
  const settingsSrc = readSrc("components", "settings", "SettingsPanel.tsx");
  assert.match(settingsSrc, /styles\.sessionStreamTopRow/);
  assert.match(settingsSrc, /styles\.sessionStreamFooterRow/);
  assert.match(settingsSrc, /<Text numberOfLines=\{2\} style=\{styles\.sessionStreamTitle\}>/);
  assert.match(settingsSrc, /sessionStreamCard:\s*\{[\s\S]*flexDirection:\s*"column"/);
  assert.doesNotMatch(settingsSrc, /styles\.sessionStreamLeft/);
  assert.doesNotMatch(settingsSrc, /styles\.sessionStreamRight/);
});

test("UI-14 & UI-15: ChangesPanel hides false empty message while loading and localizes backend hints", (t) => {
  assert.equal(
    changesUtils.localizeChangesMessage("Changes are compared with the SQLite workspace history baseline."),
    "变更会与 SQLite 工作区历史基线进行对比",
  );
  assert.equal(
    changesUtils.localizeChangesMessage("Reverted checkpoint cp-123."),
    "已回滚至快照 cp-123",
  );
  assert.equal(
    changesUtils.formatChangesHint({
      changesClean: true,
      changesCount: 0,
      changesMessage: "",
      clientToken: "tok",
      pendingChanges: true,
    }),
    "正在读取未提交变更…",
  );

  const h = createHarness();
  t.after(() => h.unmount());
  const loadingTree = h.render(ChangesPanel, {
    buttonFeedback: (s) => s,
    changes: [],
    changesClean: true,
    changesMessage: "",
    clientToken: "tok",
    historyCheckpoints: [],
    historyMessage: "",
    onOpenChange: () => {},
    onPreviewHistory: () => {},
    onRevertHistory: () => {},
    pendingChanges: true,
    pendingDiff: false,
    pendingHistory: false,
    pendingRevert: false,
    selectedChange: "",
  });
  const loadingText = textContent(loadingTree);
  assert.match(loadingText, /正在读取未提交变更…/);
  assert.doesNotMatch(loadingText, /工作区没有未提交的改动/);
  assert.equal(walkNodes(loadingTree, (n) => n.type?.name === "Loading").length, 1);

  const loadedTree = h.render(ChangesPanel, {
    buttonFeedback: (s) => s,
    changes: [{ path: "a.ts", status: "modified" }],
    changesClean: false,
    changesMessage: "Changes are compared with the SQLite workspace history baseline.",
    clientToken: "tok",
    historyCheckpoints: [],
    historyMessage: "",
    onOpenChange: () => {},
    onPreviewHistory: () => {},
    onRevertHistory: () => {},
    pendingChanges: false,
    pendingDiff: false,
    pendingHistory: false,
    pendingRevert: false,
    selectedChange: "",
  });
  const loadedText = textContent(loadedTree);
  assert.match(loadedText, /变更会与 SQLite 工作区历史基线进行对比/);
  assert.doesNotMatch(loadedText, /Changes are compared with/);
});

test("UI-17: image model summary reports loading before first fetch and MobileAppScreen preloads list", (t) => {
  assert.equal(
    sessionUtils.imageModelSummaryValue({ connected: true, count: 0, loaded: false, loading: false }),
    "读取中…",
  );
  assert.equal(
    sessionUtils.imageModelSummaryValue({ connected: true, count: 0, loaded: true, loading: true }),
    "读取中…",
  );
  assert.equal(
    sessionUtils.imageModelSummaryValue({ connected: true, count: 1, loaded: true, loading: false }),
    "1 个",
  );
  assert.equal(
    sessionUtils.imageModelSummaryValue({ connected: true, count: 0, loaded: true, loading: false }),
    "未配置",
  );

  const h = createHarness();
  t.after(() => h.unmount());
  let state = h.render(useImageModelState);
  assert.equal(state.loaded, false);
  state.applyList({ models: [{ id: "img-1" }], default_model_id: "img-1" });
  state = h.render(useImageModelState);
  assert.equal(state.loaded, true);
  assert.equal(state.models.length, 1);
  state.clear();
  state = h.render(useImageModelState);
  assert.equal(state.loaded, false);
  assert.equal(state.models.length, 0);

  const appSrc = readSrc("screens", "MobileAppScreen.tsx");
  assert.match(appSrc, /imageModelActions\.refresh\(\)/);
  assert.match(appSrc, /imageModelLoaded:\s*imageModelState\.loaded/);
});

test("UI-18 & Observation #1: remaining sub-containers pad bottom safe area, remove redundant scroll, and boost search placeholder", () => {
  const pairingSrc = readSrc("components", "startup", "PairingScreen.tsx");
  assert.match(pairingSrc, /bottomSafeSpacer/);
  const imageModalSrc = readSrc("components", "settings", "ImageModelSettingsSection.tsx");
  assert.doesNotMatch(imageModalSrc, /<ScrollView\b/);
  const filesSrc = readSrc("components", "files", "FilesPanel.tsx");
  assert.match(filesSrc, /placeholderTextColor=\{palette\.ink3\}/);
  const changeDetailSrc = readSrc("components", "changes", "ChangeDetailPanel.tsx");
  assert.match(changeDetailSrc, /contentContainerStyle=\{styles\.historyContent\}/);
});

test("UI-19: MotionSettings renders 6 stage buttons as balanced 2x3 equal-width grid", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const tree = h.render(MotionSettings);
  const rows = walkNodes(tree, (n) => n.type === "View" && flattenStyles(n.props.style).flexDirection === "row" && n.key?.startsWith?.("stage-row-"));
  assert.equal(rows.length, 2);
  const rowLabels = rows.map((row) =>
    walkNodes(row, (n) => n.type === "Pressable").map((btn) => {
      assert.equal(flattenStyles(btn.props.style({ pressed: false })).flex, 1);
      return textContent(btn);
    }),
  );
  assert.deepEqual(rowLabels, [
    ["待机", "思考中", "执行中"],
    ["子代理", "待确认", "完成"],
  ]);
});

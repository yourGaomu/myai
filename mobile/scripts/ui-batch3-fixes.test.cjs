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
  if (typeof node.type === "function" && node.props?.text) return String(node.props.text);
  return textContent(node.props?.children);
}

function flattenStyles(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyles));
  return typeof style === "object" ? style : {};
}

const react = makeReact();
let themeMod, darkPalette, mockTheme, formMod;
const scrollCalls = [];

const ModalStub = ({ children, footer, footerBanner, scrollRef, title, visible }) => {
  if (scrollRef) {
    scrollRef.current = {
      scrollTo: (opts) => scrollCalls.push(["scrollTo", opts]),
      scrollToEnd: (opts) => scrollCalls.push(["scrollToEnd", opts]),
    };
  }
  return visible ? jsx("ResponsiveFormModal", { title, footer, footerBanner }, [children, footerBanner, footer]) : null;
};

const stubs = {
  react,
  "react/jsx-runtime": { Fragment: "Fragment", jsx, jsxs: jsx },
  "react-native": {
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
  "../../theme/ThemeProvider": {
    useAppTheme: () => mockTheme,
    useThemedStyles: (factory) => factory(mockTheme),
  },
  "../common/ButtonContent": {
    ButtonContent: ({ text }) => jsx("Text", {}, text),
  },
  "../common/ResponsiveFormModal": {
    ResponsiveFormModal: ModalStub,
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
  formMod = require("../src/components/settings/ThirdPartyModelFormModal.tsx");
} finally {
  Module._load = originalLoad;
}

test("UI-20: every input has a persistent label, custom provider is explained, and Ollama spans full row", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const form = formMod.createEmptyModelForm("openai-chat-completions");
  const tree = h.render(formMod.ThirdPartyModelFormModal, {
    busy: false,
    buttonFeedback: (s) => s,
    editingModelID: "",
    error: "",
    fieldErrors: {},
    form,
    loading: false,
    onChange: () => {},
    onClose: () => {},
    onSave: () => {},
    onTest: () => {},
    visible: true,
  });

  const text = textContent(tree);
  for (const label of ["模型 ID *", "服务地址 *", "API 密钥 *", "显示名称（可选）", "服务商标识（可选）", "厂商模型名（可选）"]) {
    assert.ok(text.includes(label), `Missing label: ${label}`);
  }
  assert.match(text, /默认 custom/);

  const ollamaCard = walkNodes(tree, (n) => n.props?.accessibilityRole === "radio" && textContent(n).includes("Ollama"))[0];
  const ollamaStyle = typeof ollamaCard.props.style === "function" ? ollamaCard.props.style({ pressed: false }) : ollamaCard.props.style;
  assert.equal(flattenStyles(ollamaStyle).flexBasis, "100%");
});

test("UI-21: advanced capabilities start collapsed and expand without orphan rows", (t) => {
  const h = createHarness();
  t.after(() => h.unmount());
  const props = {
    busy: false,
    buttonFeedback: (s) => s,
    editingModelID: "",
    error: "",
    fieldErrors: {},
    form: formMod.createEmptyModelForm("openai-chat-completions"),
    loading: false,
    onChange: () => {},
    onClose: () => {},
    onSave: () => {},
    onTest: () => {},
    visible: true,
  };
  let tree = h.render(formMod.ThirdPartyModelFormModal, props);
  // 默认折叠，看不到推理等级和推理参数 JSON
  assert.equal(walkNodes(tree, (n) => textContent(n) === "max").length, 0);
  assert.equal(walkNodes(tree, (n) => n.props?.accessibilityLabel === "推理参数映射 JSON").length, 0);

  // 展开高级设置
  walkNodes(tree, (n) => n.type === "Pressable" && textContent(n).includes("高级设置"))[0].props.onPress();
  tree = h.render(formMod.ThirdPartyModelFormModal, props);
  const fullText = textContent(tree);
  assert.match(fullText, /必选/);
  assert.match(fullText, /仅声明/);
  for (const level of ["low", "medium", "high", "xhigh", "max"]) {
    const pill = walkNodes(tree, (n) => n.props?.accessibilityRole === "checkbox" && textContent(n) === level)[0];
    assert.ok(pill, `Missing reasoning level: ${level}`);
    const pillStyle = typeof pill.props.style === "function" ? pill.props.style({ pressed: false }) : pill.props.style;
    assert.equal(flattenStyles(pillStyle).flex, 1);
  }
});

test("UI-22: API key placeholder dynamically follows protocol and auth mode", () => {
  for (const protocol of ["anthropic-messages", "google-generative-ai", "mistral-chat", "openai-chat-completions"]) {
    const ph = formMod.modelApiKeyPlaceholder(protocol, "bearer", false);
    assert.doesNotMatch(ph, /无认证服务可留空/);
    assert.match(ph, /必填/);
  }
  const ollamaPh = formMod.modelApiKeyPlaceholder("ollama-chat", "none", false);
  assert.match(ollamaPh, /无认证/);
  const editPh = formMod.modelApiKeyPlaceholder("anthropic-messages", "bearer", true);
  assert.match(editPh, /保留原密钥/);
});

test("UI-23: empty submit surfaces Chinese banner error using 服务地址, highlights fields, and scrolls to first error", (t) => {
  scrollCalls.length = 0;
  const emptyForm = formMod.createEmptyModelForm("openai-chat-completions");
  const result = formMod.validateModelForm(emptyForm, false);
  assert.equal(result.config, null);
  assert.equal(result.error, "模型 ID 和服务地址不能为空。");
  assert.doesNotMatch(result.error, /Base URL/i);
  assert.equal(result.firstErrorField, "id");
  assert.ok(result.fieldErrors.id);
  assert.ok(result.fieldErrors.baseURL);

  const h = createHarness();
  t.after(() => h.unmount());
  const tree = h.render(formMod.ThirdPartyModelFormModal, {
    busy: false,
    buttonFeedback: (s) => s,
    editingModelID: "",
    error: result.error,
    fieldErrors: result.fieldErrors,
    form: emptyForm,
    loading: false,
    onChange: () => {},
    onClose: () => {},
    onSave: (scrollToField) => scrollToField(result.firstErrorField),
    onTest: (scrollToField) => scrollToField(result.firstErrorField),
    visible: true,
  });

  const modal = walkNodes(tree, (n) => n.type === ModalStub)[0];
  assert.ok(modal);
  ModalStub(modal.props);
  assert.match(textContent(modal.props.footerBanner), /模型 ID 和服务地址不能为空。/);
  assert.match(textContent(tree), /请填写模型 ID/);
  assert.match(textContent(tree), /请填写服务地址/);

  walkNodes(modal.props.footer, (n) => n.type === "Pressable" && textContent(n).includes("测试连接"))[0].props.onPress();
  assert.ok(scrollCalls.length >= 1);
  assert.equal(scrollCalls[0][0], "scrollTo");
});

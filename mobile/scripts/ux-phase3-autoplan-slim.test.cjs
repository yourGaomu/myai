const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const settingsSrc = fs.readFileSync(
  path.join(__dirname, "..", "src", "components", "settings", "SettingsPanel.tsx"),
  "utf8",
);

const autoPlanBlock = settingsSrc.slice(
  settingsSrc.indexOf("const autoPlanSection ="),
  settingsSrc.indexOf("const subagentSection ="),
);

test("UX-15: Auto Plan uses Segmented tabs for 策略与配置 / 判断记录 and removes standalone contextNote card", () => {
  assert.ok(autoPlanBlock.length > 0);
  assert.match(autoPlanBlock, /<Segmented\b/);
  assert.match(autoPlanBlock, /label:\s*"策略与配置"/);
  assert.match(autoPlanBlock, /判断记录/);
  assert.doesNotMatch(autoPlanBlock, /styles\.contextNote\b/);
  assert.match(autoPlanBlock, /activeAutoPlanTab === "config"/);
  assert.match(autoPlanBlock, /activeAutoPlanTab === "traces"/);
});

test("UX-15: Configured Jev collapses to compact summary card with quick actions and expands with 2-column thresholds", () => {
  assert.match(settingsSrc, /const isJevConfigured = Boolean\(effectiveIntentConfig\.has_api_key && effectiveIntentConfig\.strategy === "jev"\);/);
  assert.match(autoPlanBlock, /styles\.jevConfigSummaryBox/);
  assert.match(autoPlanBlock, /text="修改配置"/);
  assert.match(autoPlanBlock, /text="查看记录"/);
  assert.match(autoPlanBlock, /text="收起"/);
  assert.match(autoPlanBlock, /styles\.thresholdGrid/);
  assert.match(settingsSrc, /thresholdGrid:\s*\{[\s\S]*flexDirection:\s*"row"/);
  assert.match(settingsSrc, /thresholdCol:\s*\{[\s\S]*flex:\s*1[\s\S]*minWidth:\s*0/);
});

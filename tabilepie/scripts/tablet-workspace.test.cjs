const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename,
  });
  module._compile(outputText, filename);
};
const { tabletLayout } = require('../src/utils/tabletLayout.ts');
const { canExecutePlan, planProgress } = require('../src/utils/planState.ts');

test('changing panes and resizing never squeeze the conversation below its reading width', () => {
  for (let width = 320; width <= 1700; width++) {
    for (const preference of [{}, { sessions: false }, { inspector: true }, { sessions: true, inspector: true }]) {
      const layout = tabletLayout(width, true, preference);
      assert.ok(layout.mainWidth >= Math.min(width, 442), `too narrow at ${width}`);
      assert.ok(layout.mainWidth <= width);
      if (!layout.rail) assert.equal(layout.mainWidth, width);
    }
  }
});

test('compact workspaces can show details in place of the list without losing the preference for a wider window', () => {
  const preference = { inspector: true };
  const compact = tabletLayout(800, true, preference);
  assert.ok(compact.inspector && !compact.sessions);
  const wide = tabletLayout(1280, true, preference);
  assert.ok(wide.inspector && wide.sessions);
  const settings = tabletLayout(1280, false, preference);
  assert.ok(!settings.sessions && !settings.inspector && settings.mainWidth > wide.mainWidth);
  assert.equal(tabletLayout(520, true, preference).fitsInspector, false);
});

test('a skipped step counts toward progress and releases dependent steps without offering a finished plan again', () => {
  const plan = { status: 'draft', steps: [
    { id: 'a', status: 'done' }, { id: 'b', status: 'skipped' },
    { id: 'c', status: 'pending', dependencies: ['a','b'] }, { id: 'd', status: 'pending' },
  ] };
  assert.equal(planProgress(plan).percent, 50);
  assert.equal(planProgress(plan).waiting, false);
  assert.ok(canExecutePlan(plan));
  plan.steps[2].status = 'running';
  assert.equal(canExecutePlan(plan), false);
  plan.steps[2].status = 'done';
  plan.steps[3].status = 'skipped';
  assert.equal(planProgress(plan).percent, 100);
  assert.equal(canExecutePlan(plan), false);
  assert.equal(canExecutePlan({status:'draft', steps:[]}), false);
  assert.equal(canExecutePlan({status:'done', steps:[{status:'pending'}]}), false);
});

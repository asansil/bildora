import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { canvasSettled } from './fixtures/canvas.js';
import { closeApps } from './fixtures/close.js';
import { startTrace, stopTraces } from './fixtures/trace.js';

const FAKE_TOOL = resolve('examples/fixtures/fake-tool.mjs');
/** Where screenshots go when a run asks for them, for a person to look at. */
const SHOTS = process.env['BILDORA_SHOTS'];

function electronEnvironment(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
  );
  return { ...Object.fromEntries(inherited), ...extra };
}

let folder: string;
let dataDir: string;
let open: ElectronApplication[] = [];

async function launchShell(): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    cwd: resolve('apps/desktop'),
    env: electronEnvironment({ BILDORA_DATA_DIR: dataDir }),
  });
  open.push(app);
  await startTrace(app);
  const window = await app.firstWindow();
  await window.setViewportSize({ width: 1400, height: 900 });
  return { app, window };
}

async function shot(window: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await window.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function fakeTool(id: string, name: string, args: readonly string[]): Promise<void> {
  const directory = join(dataDir, 'tools', id);
  await mkdir(directory, { recursive: true });
  const list = args.map((argument) => `'${argument}'`).join(', ');
  await writeFile(
    join(directory, 'tool.yaml'),
    `schemaVersion: 1\nid: ${id}\nname: ${name}\nversion: 1.0.0\nlevel: 1\ninterpreter: node\nrun:\n  program: ${FAKE_TOOL}\n  args: [${list}]\n`,
  );
}

function automationFile(id: string): string {
  return join(dataDir, 'workspaces', 'default', 'automations', `${id}.yaml`);
}

async function writeAutomation(id: string, body: string): Promise<void> {
  await writeFile(automationFile(id), `schemaVersion: 2\nid: ${id}\n${body}`);
}

function rail(window: Page, name: string): Locator {
  return window.getByRole('navigation').getByRole('button', { name, exact: true });
}

function automationsPanel(window: Page): Locator {
  return window.getByTestId('automations-panel');
}

async function openAutomation(window: Page, name: string): Promise<void> {
  if (!(await automationsPanel(window).isVisible())) {
    await rail(window, 'Automations').click();
  }
  await automationsPanel(window).getByRole('button', { name, exact: true }).dblclick();
  await expect(window.getByRole('tab', { name, selected: true })).toBeVisible();
  await canvasSettled(window);
}

/** Drags with the mouse, in steps, as a person would. */
async function drag(window: Page, target: Locator, by: { x: number; y: number }): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error('Nothing to drag');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await window.mouse.move(x, y);
  await window.mouse.down();
  await window.mouse.move(x + by.x / 2, y + by.y / 2, { steps: 5 });
  await window.mouse.move(x + by.x, y + by.y, { steps: 5 });
  await window.mouse.up();
}

function block(window: Page, id: string): Locator {
  return window.locator(`.react-flow__node[data-id="${id}"]`);
}

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'bildora-e2e-canvas-'));
  dataDir = join(folder, 'data');
  const workspace = join(dataDir, 'workspaces', 'default');
  await mkdir(join(workspace, 'automations'), { recursive: true });
  await writeFile(join(workspace, 'workspace.yaml'), 'formatVersion: 1\nname: Default\n');
});

test.afterEach(async () => {
  await stopTraces(open);
  await closeApps(open);
  open = [];
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const BRANCHED = `name: Branched
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - id: check
    type: if
    condition:
      match: all
      rules: [{ block: extract, field: exit-code, operator: equals, value: 0 }]
  - { id: report, type: run, tool: acme.report }
  - { id: notify, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
  - { from: extract, to: check }
  - { from: check, output: 'true', to: report }
  - { from: check, output: 'false', to: notify }
  - { from: extract, output: error, to: notify }
`;

test('a file with no positions opens laid out, and saving keeps the positions', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');

  await expect(window.getByTestId('canvas-block')).toHaveCount(5);
  // An If is labelled by its name; its rule is read back in what a screen reader hears.
  await expect(block(window, 'check').getByTestId('canvas-block')).toHaveAttribute(
    'aria-label',
    /If the exit code of extract is 0/,
  );
  const start = await block(window, 'start').boundingBox();
  const extract = await block(window, 'extract').boundingBox();
  expect(extract?.x).toBeGreaterThan((start?.x ?? 0) + (start?.width ?? 0));
  await shot(window, 'branched');

  // Laying out is not an edit, so there is nothing to save until a block moves.
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await window.getByRole('menuitem', { name: 'Selection' }).click();
  await window.getByRole('menuitem', { name: 'Tidy up all' }).click();
  await drag(window, block(window, 'extract'), { x: 0, y: 120 });
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  // Save is also disabled while it writes, so the file is read once it has changed.
  await expect.poll(() => readFile(automationFile('branched'), 'utf8')).toContain('positions:');
  const text = await readFile(automationFile('branched'), 'utf8');
  expect(text).toMatch(/report:\s*\n\s+x:/);
});

test('a decision is built with the mouse, and the run shows the path it took', async () => {
  test.setTimeout(90_000);
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Decide');
  const library = window.getByTestId('block-library');
  const settings = window.getByTestId('block-settings');

  await library.getByRole('button', { name: 'Extract' }).click();
  await library.getByRole('button', { name: 'If', exact: true }).click();
  await expect(settings).toHaveAttribute('data-block-id', 'If1');
  await settings.getByRole('combobox', { name: 'Value' }).click();
  await settings.getByRole('option', { name: 'exit code, whole number' }).click();
  await settings.getByLabel('With', { exact: true }).fill('0');
  await expect(settings.getByRole('combobox', { name: 'Value' })).toHaveValue(
    'Extract1 › exit code',
  );
  // The If's first free output is True; with True taken, the next block goes on False.
  await library.getByRole('button', { name: 'Report' }).click();
  await block(window, 'If1').click();
  await library.getByRole('button', { name: 'Report' }).click();
  await expect(window.locator('.react-flow__edge')).toHaveCount(4);

  // While a connection is drawn, Start is never a target, and blocks ahead of it are.
  const handle = block(window, 'Report2').locator('[data-output="next"]');
  const box = await handle.boundingBox();
  if (box === null) throw new Error('No handle');
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window.mouse.down();
  await window.mouse.move(box.x + 60, box.y + 60, { steps: 4 });
  await expect(block(window, 'start')).not.toHaveClass(/is-target/);
  await expect(block(window, 'Extract1')).not.toHaveClass(/is-target/);
  await shot(window, 'connecting');
  await window.mouse.up();

  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('tab', { name: 'Decide', selected: true })).toBeVisible();
  await shot(window, 'decision');
  await window.getByRole('button', { name: 'Run', exact: true }).click();
  const state = (id: string) => block(window, id).getByTestId('canvas-block');
  await expect(state('Report1')).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });
  await expect(state('Report2')).toHaveAttribute('data-state', 'skipped');
  await expect(window.locator('.react-flow__edge.edge--taken')).toHaveCount(3);
  await shot(window, 'run-view');

  await window.getByRole('button', { name: 'Back to editing' }).click();
  await window.getByRole('tab', { name: 'Past runs' }).click();
  await window.getByTestId('automation-runs').getByRole('button').first().click();
  await expect(state('Report2')).toHaveAttribute('data-state', 'skipped');
  await expect(window.getByRole('button', { name: 'Back to editing' })).toBeVisible();
});

test('notes and groups are kept in the file, and a group moves its blocks', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');

  await window.getByTestId('block-library').getByRole('button', { name: 'Note' }).click();
  await window.getByTestId('note-settings').getByLabel('Text').fill('Runs every night');
  await expect(window.getByTestId('canvas-note')).toHaveText('Runs every night');

  await block(window, 'start').click();
  await block(window, 'extract').click({ modifiers: ['Control'] });
  await expect(window.getByTestId('selection-settings')).toContainText('2 blocks selected');
  await window.keyboard.press('Control+g');
  const settings = window.getByTestId('group-settings');
  await settings.getByLabel('Name').fill('Prepare');
  await expect(window.getByTestId('canvas-group')).toContainText('Prepare');

  const before = await block(window, 'extract').boundingBox();
  await drag(window, window.locator('.frame-header'), { x: 0, y: 80 });
  const after = await block(window, 'extract').boundingBox();
  expect(Math.round((after?.y ?? 0) - (before?.y ?? 0))).toBeGreaterThan(40);
  await shot(window, 'notes-groups');

  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect
    .poll(() => readFile(automationFile('branched'), 'utf8'))
    .toContain('Runs every night');
  const text = await readFile(automationFile('branched'), 'utf8');
  expect(text).toMatch(/groups:\s*\n\s+- id: group\s*\n\s+name: Prepare/);
});

test('undo and redo step through edits, and typing a name undoes as one', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).pressSequentially('Night');
  const library = window.getByTestId('block-library');
  await library.getByRole('button', { name: 'Extract' }).click();
  await library.getByRole('button', { name: 'Wait for time' }).click();
  await expect(window.getByTestId('canvas-block')).toHaveCount(3);

  // Focus on the canvas rather than a field, where Ctrl+Z belongs to the text.
  await window.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
  await window.keyboard.press('Control+z');
  await expect(window.getByTestId('canvas-block')).toHaveCount(2);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(window.getByTestId('canvas-block')).toHaveCount(1);
  await window.keyboard.press('Control+y');
  await expect(window.getByTestId('canvas-block')).toHaveCount(2);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(window.getByLabel('Name', { exact: true })).toHaveValue('');
  await expect(window.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await window.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(window.getByLabel('Name', { exact: true })).toHaveValue('Night');
});

test('a flow is built from the keyboard alone, with one Tab stop for the canvas', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Keys');
  const canvas = window.getByTestId('canvas');
  const announcer = window.getByTestId('announcer');
  await canvas.focus();

  /** Adds a block after the focused one, through the A dialog and its search box. */
  async function addWithKeys(label: string): Promise<void> {
    await window.keyboard.press('a');
    await window.keyboard.type(label);
    // The search keeps the keyboard: Enter takes the first block that matches.
    await window.keyboard.press('Enter');
    await expect(canvas).toBeFocused();
  }

  await window.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('data-focused', 'start');
  await addWithKeys('Extract');
  await expect(canvas).toHaveAttribute('data-focused', 'Extract1');
  await expect(announcer).toHaveText('Added after Start');
  await addWithKeys('If');
  await addWithKeys('Report');
  await window.keyboard.press('ArrowLeft');
  await expect(canvas).toHaveAttribute('data-focused', 'If1');
  await addWithKeys('Wait for time');
  await expect(canvas).toHaveAttribute('data-focused', 'Wait1');

  // C connects the wait's Next output to Report, chosen from the blocks that can follow.
  await window.keyboard.press('c');
  await window.keyboard.type('Report');
  await window.keyboard.press('Enter');
  await expect(announcer).toHaveText('Connected Wait1, Next, to Report1');
  await expect(window.locator('.react-flow__edge')).toHaveCount(5);
  const focusedBlock = window.locator(
    `[id="${(await canvas.getAttribute('aria-activedescendant')) ?? ''}"]`,
  );
  await expect(focusedBlock).toHaveAttribute(
    'aria-label',
    /Wait1, Wait for time\. Next goes to Report1/,
  );

  // Delete keeps focus on the canvas, on a neighbouring block.
  await window.keyboard.press('Delete');
  await expect(window.getByTestId('canvas-block')).toHaveCount(4);
  await expect(canvas).toBeFocused();
  await expect(canvas).not.toHaveAttribute('data-focused', 'Wait1');
  await expect(announcer).toHaveText('Deleted Wait1');

  // Tab leaves the canvas at once: no block or connection is a stop of its own.
  await window.keyboard.press('Tab');
  await expect(canvas).not.toBeFocused();
  await expect(window.locator('.react-flow__node:focus, .react-flow__edge:focus')).toHaveCount(0);
  await expect(window.locator(':focus')).toHaveCount(1);

  // The blocks list reads the same structure, and choosing a block focuses it on the canvas.
  await window.getByRole('tab', { name: 'Blocks list' }).click();
  const outline = window.getByTestId('outline');
  await expect(outline).toContainText('True goes to Report1');
  await outline.getByRole('button', { name: /^Extract/ }).click();
  await expect(canvas).toBeFocused();
  await expect(canvas).toHaveAttribute('data-focused', 'Extract1');
});

/** An exit code rule for a Switch case, in the file's own shape. */
function exitCodeIs(code: number): string {
  return `{ match: all, rules: [{ block: extract, field: exit-code, operator: equals, value: ${String(code)} }] }`;
}

const FORKED = `name: Forked
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - id: route
    type: switch
    cases:
      - { id: busy, condition: ${exitCodeIs(3)} }
      - { id: ok, condition: ${exitCodeIs(0)} }
  - { id: fork, type: parallel }
  - { id: left, type: run, tool: acme.report }
  - { id: right, type: run, tool: acme.report }
  - { id: meet, type: join, parallel: fork }
  - { id: other, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
  - { from: extract, to: route }
  - { from: route, output: busy, to: other }
  - { from: route, output: ok, to: fork }
  - { from: route, output: default, to: other }
  - { from: fork, to: left }
  - { from: fork, to: right }
  - { from: left, to: meet }
  - { from: right, to: meet }
`;

test('a Switch takes the case that holds, and parallel branches meet at the Join', async () => {
  test.setTimeout(90_000);
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('forked', FORKED);
  const { window } = await launchShell();
  await openAutomation(window, 'Forked');
  const settings = window.getByTestId('block-settings');

  // Each case is an output of its own, and Default comes after them.
  const outputs = block(window, 'route').locator('[data-output]');
  await expect(outputs).toHaveCount(3);
  await block(window, 'route').click();
  await settings.getByRole('button', { name: 'Add a case' }).click();
  await expect(settings.getByTestId('switch-case')).toHaveCount(3);
  await expect(outputs).toHaveCount(4);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(outputs).toHaveCount(3);

  await block(window, 'meet').click();
  await settings.getByLabel('If a branch fails').selectOption({
    label: 'Let the other branches finish',
  });
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect
    .poll(() => readFile(automationFile('forked'), 'utf8'))
    .toContain('onBranchFailure: let-finish');
  await shot(window, 'switch-parallel');

  await window.getByRole('button', { name: 'Run', exact: true }).click();
  const state = (id: string) => block(window, id).getByTestId('canvas-block');
  await expect(state('meet')).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });
  await expect(state('left')).toHaveAttribute('data-state', 'completed');
  await expect(state('right')).toHaveAttribute('data-state', 'completed');
  await expect(state('other')).toHaveAttribute('data-state', 'skipped');
  await shot(window, 'switch-parallel-run');
});

test('a Parallel comes alone, its Join is added from the library, and branches are led to it from the keyboard', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Both');
  const library = window.getByTestId('block-library');

  // A Join ends a Parallel, so it waits for one.
  const join = library.getByRole('button', { name: 'Join', exact: true });
  await expect(join).toBeDisabled();
  await library.getByRole('button', { name: 'Parallel', exact: true }).click();
  await expect(window.getByTestId('canvas-block')).toHaveCount(2);
  await expect(join).toBeEnabled();
  await join.click();
  await expect(block(window, 'Join1')).toBeVisible();
  await expect(join).toBeDisabled();
  await expect(window.locator('.react-flow__edge')).toHaveCount(1);
  // With the Parallel selected, each tool added becomes a branch of its own. The canvas showed
  // the Join, which may have left the Parallel under the side panel's edge.
  await block(window, 'Parallel1').dispatchEvent('click');
  await expect(window.getByTestId('block-settings')).toHaveAttribute('data-block-id', 'Parallel1');
  await library.getByRole('button', { name: 'Extract' }).click();
  await block(window, 'Parallel1').click();
  await library.getByRole('button', { name: 'Report' }).click();
  await expect(window.locator('.react-flow__edge')).toHaveCount(3);

  const canvas = window.getByTestId('canvas');
  const outline = window.getByTestId('outline');
  await window.getByRole('tab', { name: 'Blocks list' }).click();
  for (const [id, name] of [
    ['Extract1', 'Extract'],
    ['Report1', 'Report'],
  ] as const) {
    await outline.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(canvas).toBeFocused();
    await expect(canvas).toHaveAttribute('data-focused', id);
    // A tool has two outputs, so C asks which first: Next comes first.
    await window.keyboard.press('c');
    await expect(window.getByTestId('connect-outputs')).toBeVisible();
    await window.keyboard.press('Enter');
    // The search keeps the keyboard: Enter takes the first block that matches.
    await window.keyboard.type('Join');
    await window.keyboard.press('Enter');
    await expect(canvas).toBeFocused();
  }
  await expect(window.locator('.react-flow__edge')).toHaveCount(5);
  await window.getByRole('tab', { name: /^Problems/ }).click();
  await expect(window.getByText('No problems. This automation can run.')).toBeVisible();
  await shot(window, 'parallel-built');
});

test('Enter picks a block up, arrow keys move it, and the move undoes as one', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');
  // Arrow keys go by where blocks are, so wait until the file has been laid out.
  await expect(block(window, 'extract')).toBeVisible();
  const canvas = window.getByTestId('canvas');
  const announcer = window.getByTestId('announcer');
  await canvas.focus();
  await window.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('data-focused', 'start');
  await window.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('data-focused', 'extract');

  /**
   * Where Extract is from Start, which holds still however the view pans. Both are read at once,
   * since the view may move to show the next block between two reads.
   */
  async function offset(): Promise<{ x: number; y: number }> {
    const read: unknown = await window.evaluate(`(() => {
      const box = (id) => document.querySelector('.react-flow__node[data-id="' + id + '"]').getBoundingClientRect();
      const from = box('start');
      const at = box('extract');
      return { x: Math.round(at.x - from.x), y: Math.round(at.y - from.y) };
    })()`);
    return read as { x: number; y: number };
  }
  const before = await offset();
  await window.keyboard.press('Enter');
  await expect(announcer).toHaveText('extract selected. Arrow keys move it, Escape stops.');
  for (let press = 0; press < 3; press += 1) await window.keyboard.press('ArrowDown');
  await window.keyboard.press('Escape');
  await expect(announcer).toHaveText('extract stays here.');
  // Each press adds its step, however fast they come.
  await expect.poll(async () => (await offset()).y - before.y).toBeGreaterThan(40);
  const moved = await offset();
  expect(moved.x).toBe(before.x);

  // Out of moving, arrows go back to choosing blocks, and the block stays put.
  await window.keyboard.press('ArrowRight');
  await expect(canvas).not.toHaveAttribute('data-focused', 'extract');
  expect(await offset()).toEqual(moved);
  await window.keyboard.press('Control+z');
  await expect.poll(offset).toEqual(before);
});

test('a flow of 200 blocks opens laid out, pans with the middle button, and shows a far block', async () => {
  test.setTimeout(90_000);
  const waits = Array.from({ length: 199 }, (_item, index) => `w${String(index + 1)}`);
  const blocks = waits.map(
    (id, index) => `  - { id: ${id}, type: wait-for-time, seconds: ${String(index + 1)} }`,
  );
  const connections = waits.map(
    (id, index) => `  - { from: ${index === 0 ? 'start' : (waits[index - 1] ?? '')}, to: ${id} }`,
  );
  await writeAutomation(
    'long',
    `name: Long\nblocks:\n  - { id: start, type: start }\n${blocks.join('\n')}\nconnections:\n${connections.join('\n')}\n`,
  );
  const { window } = await launchShell();
  await openAutomation(window, 'Long');
  await expect(block(window, 'start')).toBeVisible({ timeout: 20_000 });
  const viewport = window.locator('.react-flow__viewport');
  const transform = (await viewport.getAttribute('style')) ?? '';
  const pane = await window.locator('.react-flow__pane').boundingBox();
  if (pane === null) throw new Error('No canvas');
  await window.mouse.move(pane.x + pane.width / 2, pane.y + 20);
  await window.mouse.down({ button: 'middle' });
  await window.mouse.move(pane.x + pane.width / 2 - 400, pane.y + 20, { steps: 8 });
  await window.mouse.up({ button: 'middle' });
  await expect(viewport).not.toHaveAttribute('style', transform);

  await window.getByRole('tab', { name: 'Blocks list' }).click();
  await window
    .getByTestId('outline')
    .getByRole('button', { name: /^w199 · / })
    .click();
  await expect(block(window, 'w199')).toBeInViewport();
  await shot(window, 'long');
});

/** A connection, by the words a screen reader says for it. */
function connection(window: Page, from: string, output: string, to: string): Locator {
  return window.locator(`.react-flow__edge[aria-label="From ${from}, ${output}, to ${to}"]`);
}

/** Clicks a connection's line, wherever its curve runs. */
async function clickConnection(
  target: Locator,
  kind: 'click' | 'dblclick' = 'click',
): Promise<void> {
  await target.locator('.react-flow__edge-interaction').dispatchEvent(kind);
}

test('a selected connection is deleted alone, by Delete or a double-click', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');
  await expect(block(window, 'extract')).toBeVisible();
  const edges = window.locator('.react-flow__edge');
  await expect(edges).toHaveCount(5);
  // No arrowhead: the input's triangle ends a connection, in the color of what comes in.
  await expect(window.locator('marker')).toHaveCount(0);
  await expect(block(window, 'notify').locator('.handle--in')).toHaveAttribute(
    'data-tone',
    'error',
  );

  // A block clicked first keeps keyboard focus, which Delete must not fall back to.
  await block(window, 'extract').click();
  await clickConnection(connection(window, 'Start', 'Next', 'extract'));
  await expect(connection(window, 'Start', 'Next', 'extract')).toHaveClass(/selected/);
  await expect(block(window, 'extract').locator('.handle--in')).toHaveAttribute(
    'data-tone',
    'accent',
  );
  await shot(window, 'edge-selected');
  await window.keyboard.press('Delete');
  await expect(edges).toHaveCount(4);
  await expect(window.getByTestId('canvas-block')).toHaveCount(5);

  await clickConnection(connection(window, 'extract', 'Next', 'check'));
  await window.keyboard.press('Delete');
  await expect(edges).toHaveCount(3);
  await clickConnection(connection(window, 'extract', 'Error', 'notify'), 'dblclick');
  await expect(edges).toHaveCount(2);
  await expect(window.getByTestId('canvas-block')).toHaveCount(5);

  // A click on the empty canvas lets go of the block too, so Delete then removes nothing.
  await window.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
  await expect(window.getByTestId('canvas')).not.toHaveAttribute('data-focused');
  await window.getByTestId('canvas').press('Delete');
  await expect(window.getByTestId('canvas-block')).toHaveCount(5);
});

test('a port under the pointer names itself and lights up where it leads', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');
  await expect(block(window, 'extract')).toBeVisible();
  const tooltip = window.getByTestId('port-tooltip');
  await expect(tooltip).toHaveCount(0);

  const error = await block(window, 'extract').locator('[data-output="error"]').boundingBox();
  if (error === null) throw new Error('The Error port is not on screen.');
  await window.mouse.move(error.x + error.width / 2, error.y + error.height / 2);
  await expect(tooltip).toHaveRole('tooltip');
  await expect(tooltip).toContainText('Error');
  await expect(tooltip).toContainText('Continues here if this step fails');
  await expect(connection(window, 'extract', 'Error', 'notify')).toHaveClass(/edge--port-hover/);
  await expect(block(window, 'notify').getByTestId('canvas-block')).toHaveClass(/is-port-peer/);
  await expect(block(window, 'report').getByTestId('canvas-block')).not.toHaveClass(/is-port-peer/);
  // The block's own tooltip stays away while one of its ports is named.
  await expect(block(window, 'extract').getByTestId('canvas-block')).not.toHaveAttribute('title');
  await shot(window, 'port-hover');

  // An input lets the pointer through to the connection under it, and is named all the same.
  const input = await block(window, 'extract').locator('.handle--in').boundingBox();
  if (input === null) throw new Error('The input is not on screen.');
  await window.mouse.move(input.x + input.width / 2, input.y + input.height / 2);
  await expect(tooltip).toContainText('Input');
  await expect(connection(window, 'Start', 'Next', 'extract')).toHaveClass(/edge--port-hover/);
  await expect(block(window, 'start').getByTestId('canvas-block')).toHaveClass(/is-port-peer/);

  await window.mouse.move(5, 5);
  await expect(tooltip).toHaveCount(0);
  await expect(window.locator('.is-port-peer')).toHaveCount(0);
});

const LINEAR = `name: Linear
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
  - { from: extract, to: report }
`;

test('a block is disabled from its card or Ctrl+E, and the run passes through it', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('linear', LINEAR);
  const { window } = await launchShell();
  await openAutomation(window, 'Linear');
  await block(window, 'extract').click();
  const card = window.getByTestId('block-settings');
  const menu = window.locator('.context-menu-root');
  const shown = (id: string) => block(window, id).getByTestId('canvas-block');

  // The card has one way into its actions: its ⋯ button, or a right-click on the name.
  await expect(card.getByRole('button', { name: 'Rename…' })).toHaveCount(0);
  await card.getByTestId('block-settings-name').click({ button: 'right' });
  // It is the canvas's menu for the block, plus Show on canvas.
  await expect(menu.getByRole('menuitem', { name: /^Show on canvas/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Copy ID/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Add after/ })).toBeVisible();
  await window.keyboard.press('Escape');
  await card.getByRole('button', { name: 'More actions' }).click();
  await shot(window, 'block-card-menu');
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Disabled/ })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await menu.getByRole('menuitemcheckbox', { name: /^Disabled/ }).click();
  await expect(shown('extract')).toHaveClass(/is-disabled/);
  await expect(card).toContainText('Disabled · ');

  // Ctrl+E turns it back on, and off again.
  await block(window, 'extract').click();
  await window.keyboard.press('Control+e');
  await expect(shown('extract')).not.toHaveClass(/is-disabled/);
  await window.keyboard.press('Control+e');
  await expect(shown('extract')).toHaveClass(/is-disabled/);
  await shot(window, 'block-disabled');

  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => readFile(automationFile('linear'), 'utf8'))
    .toMatch(/id: extract[\s\S]*disabled: true/);

  await window.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(shown('report')).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });
  await expect(shown('extract')).toHaveAttribute('data-state', 'disabled');
  await expect(shown('extract')).toHaveClass(/is-disabled/);
  await shot(window, 'run-disabled');
});

test('a note is written in place, and the writing undoes as one', async () => {
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Noted');
  await window.getByTestId('block-library').getByRole('button', { name: 'Note' }).click();
  const note = window.getByTestId('canvas-note');
  await expect(note).toHaveText('Double-click to write a note');

  await note.dblclick();
  const input = window.getByTestId('note-input');
  await expect(input).toBeFocused();
  await window.keyboard.type('Runs every morning');
  // Keys typed in the note never reach the canvas, where Delete would remove the note.
  await window.keyboard.press('Backspace');
  await window.keyboard.press('Escape');
  await expect(note).toHaveText('Runs every mornin');
  await expect(window.getByTestId('note-settings').getByLabel('Text')).toHaveValue(
    'Runs every mornin',
  );

  await window.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
  await window.keyboard.press('Control+z');
  await expect(note).toHaveText('Double-click to write a note');
});

test('a right-click on the canvas opens its menu, which adds where it was asked', async () => {
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Menus');
  await expect(window.getByTestId('canvas-block')).toHaveCount(1);

  // Start can be added after and connected, never deleted.
  await block(window, 'start').click({ button: 'right' });
  const menu = window.getByRole('menu', { name: 'Actions for Start' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    /^Add after/,
    /^Connect/,
    /^Rename…/,
    /^Select downstream/,
    /^Show uses/,
    /^Copy ID/,
  ]);
  await window.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  const pane = await window.locator('.react-flow__pane').boundingBox();
  if (pane === null) throw new Error('The canvas is not drawn');
  // Above Start, and far enough from the right edge that the new block shows whole.
  const at = { x: pane.x + 200, y: pane.y + 120 };
  await window.mouse.click(at.x, at.y, { button: 'right' });
  const canvasMenu = window.getByRole('menu', { name: 'Canvas actions' });
  await expect(canvasMenu.getByRole('menuitem', { name: 'Add block' })).toBeFocused();
  await canvasMenu.getByRole('menuitem', { name: 'Add block' }).click();
  await window
    .getByRole('menu', { name: 'Add block' })
    .getByRole('menuitem', { name: 'Tools' })
    .click();
  const tools = window.getByRole('menu', { name: 'Tools' });
  await expect(tools.getByRole('menuitem', { name: 'Report' }).locator('img, svg')).toHaveCount(1);
  await tools.getByRole('menuitem', { name: 'Report' }).click();
  await expect(canvasMenu).toBeHidden();
  await expect(window.getByTestId('canvas-block')).toHaveCount(2);
  // The new block's corner is where the menu was asked for.
  const added = await block(window, 'Report1').boundingBox();
  expect(Math.abs((added?.x ?? 0) - at.x)).toBeLessThan(4);
  expect(Math.abs((added?.y ?? 0) - at.y)).toBeLessThan(4);
  await expect(window.locator('.react-flow__edge')).toHaveCount(0);

  // Search… opens the add dialog at that point.
  await window.mouse.click(at.x, at.y + 360, { button: 'right' });
  await canvasMenu.getByRole('menuitem', { name: 'Add block' }).click();
  await window.getByRole('menuitem', { name: /^Search…/ }).click();
  const dialog = window.getByRole('dialog', { name: 'Add here' });
  await window.keyboard.type('Rep');
  await dialog.getByRole('option', { name: 'Report' }).click();
  await expect(window.getByTestId('canvas-block')).toHaveCount(3);
  await shot(window, 'canvas-menu');

  await block(window, 'Report1').click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^Delete/ }).click();
  await expect(window.getByTestId('canvas-block')).toHaveCount(2);
});

test('a tool dragged from the side panel becomes a block, and the library finds by name', async () => {
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Dragged');

  const library = window.getByTestId('block-library');
  await library.getByRole('searchbox').fill('repo');
  await expect(library.getByTestId('library-item')).toHaveText(['Report']);
  await library.getByRole('searchbox').fill('');

  await rail(window, 'Uncategorized').click();
  const row = window.locator('#tool-panel').getByRole('button', { name: 'Extract', exact: true });
  await row.first().dragTo(window.locator('.react-flow__pane'), {
    targetPosition: { x: 400, y: 300 },
  });
  await expect(block(window, 'Extract1')).toBeVisible();
});

test('a double-click on a block in a run goes back to editing it', async () => {
  test.setTimeout(60_000);
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('branched', BRANCHED);
  const { window } = await launchShell();
  await openAutomation(window, 'Branched');
  await expect(block(window, 'extract')).toBeVisible();
  await window.getByRole('button', { name: 'Run', exact: true }).click();
  const state = (id: string) => block(window, id).getByTestId('canvas-block');
  await expect(state('report')).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });

  await block(window, 'report').dblclick();
  await expect(window.getByRole('button', { name: 'Back to editing' })).toBeHidden();
  await expect(window.getByTestId('block-settings')).toHaveAttribute('data-block-id', 'report');
});

test('Save and run on a new automation asks for a name, then saves it and says what stops it', async () => {
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  await window.getByRole('button', { name: 'New automation' }).click();
  const refused = window.getByTestId('run-refused');

  await window.getByRole('button', { name: 'Save and run', exact: true }).click();
  await expect(refused).toHaveText('Give the automation a name before running it.');
  await expect(window.getByLabel('Name', { exact: true })).toBeFocused();
  await window.getByLabel('Name', { exact: true }).fill('Fresh');
  await expect(refused).toBeHidden();

  await window
    .getByTestId('block-library')
    .getByRole('button', { name: 'Parallel', exact: true })
    .click();
  await window.getByRole('button', { name: 'Save and run', exact: true }).click();
  await expect(window.getByRole('tab', { name: 'Fresh', selected: true })).toBeVisible();
  await expect(refused).toContainText(/problems? stops? this automation from running/);
  await expect(window.getByRole('tab', { name: /Problems/, selected: true })).toBeVisible();
  await expect(window.getByRole('button', { name: 'Run', exact: true })).toBeEnabled();
  expect(existsSync(automationFile('fresh'))).toBe(true);
});

test('the panels around the canvas resize and fold, and come back after a relaunch', async () => {
  test.setTimeout(60_000);
  await writeAutomation('branched', BRANCHED);
  const first = await launchShell();
  await openAutomation(first.window, 'Branched');
  const separator = (window: Page, name: string) => window.getByRole('separator', { name });
  const settings = (window: Page) => window.getByRole('complementary', { name: 'Block settings' });

  await drag(first.window, separator(first.window, 'Resize the blocks panel'), { x: 60, y: 0 });
  await expect(separator(first.window, 'Resize the blocks panel')).toHaveAttribute(
    'aria-valuenow',
    '260',
  );
  await separator(first.window, 'Resize the settings panel').focus();
  await first.window.keyboard.press('ArrowLeft');
  await first.window.keyboard.press('ArrowLeft');
  await expect(separator(first.window, 'Resize the settings panel')).toHaveAttribute(
    'aria-valuenow',
    '332',
  );
  await drag(first.window, separator(first.window, 'Resize the lower panel'), { x: 0, y: -100 });
  await expect(separator(first.window, 'Resize the lower panel')).toHaveAttribute(
    'aria-valuenow',
    '280',
  );

  await shot(first.window, 'canvas-panels-resized');
  // The handle in the middle of a divider folds its panel.
  await foldHandle(first.window, 'Resize the settings panel', 'Hide settings');
  await expect(settings(first.window)).toBeHidden();
  // Dragging a divider most of the way to its edge folds the panel too.
  await drag(first.window, separator(first.window, 'Resize the lower panel'), { x: 0, y: 260 });
  await expect(first.window.locator('.flow-lower-body')).toBeHidden();
  await expect(separator(first.window, 'Resize the lower panel')).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await shot(first.window, 'canvas-panels-folded');
  const layout = join(dataDir, 'workspaces', 'default', 'workspace.yaml');
  await expect.poll(() => readFile(layout, 'utf8')).toContain('lowerCollapsed: true');
  await first.app.close();

  const { window } = await launchShell();
  await openAutomation(window, 'Branched');
  await expect(separator(window, 'Resize the blocks panel')).toHaveAttribute(
    'aria-valuenow',
    '260',
  );
  await expect(settings(window)).toBeHidden();
  await expect(window.locator('.flow-lower-body')).toBeHidden();

  // Choosing a tab of the folded lower panel opens it again, at the height it was left.
  await window.getByRole('tab', { name: 'Blocks list' }).click();
  await expect(window.locator('.flow-lower-body')).toBeVisible();
  await expect(separator(window, 'Resize the lower panel')).toHaveAttribute('aria-valuenow', '280');
  await foldHandle(window, 'Resize the settings panel', 'Show settings');
  await expect(settings(window)).toBeVisible();
  await expect(separator(window, 'Resize the settings panel')).toHaveAttribute(
    'aria-valuenow',
    '332',
  );
  await foldHandle(window, 'Resize the blocks panel', 'Hide blocks');
  await expect(window.getByTestId('block-library')).toBeHidden();
  await foldHandle(window, 'Resize the blocks panel', 'Show blocks');
  await expect(window.getByTestId('block-library')).toBeVisible();
  // Dragged to its edge the panel folds, and dragged out again it opens where the pointer is.
  await drag(window, separator(window, 'Resize the blocks panel'), { x: -240, y: 0 });
  await expect(window.getByTestId('block-library')).toBeHidden();
  await drag(window, separator(window, 'Resize the blocks panel'), { x: 230, y: 0 });
  await expect(window.getByTestId('block-library')).toBeVisible();
  await expect(separator(window, 'Resize the blocks panel')).toHaveAttribute(
    'aria-valuenow',
    '230',
  );
});

/** Points at a divider, then at the fold handle that shows in its middle, and clicks it. */
async function foldHandle(window: Page, divider: string, handle: string): Promise<void> {
  // Near one end of the line: the handle itself covers its middle.
  const line = window.getByRole('separator', { name: divider });
  const box = await line.boundingBox();
  if (box === null) throw new Error('The divider is not on screen');
  await line.hover({ position: { x: box.width / 2, y: Math.min(10, box.height / 2) } });
  await window.getByRole('button', { name: handle }).click();
}

/** The connections drawn, each as "from output to". */
async function connectionsShown(window: Page): Promise<string[]> {
  const edges = await window.locator('.react-flow__edge').all();
  const ids = await Promise.all(edges.map((edge) => edge.getAttribute('data-id')));
  return ids.map((id) => (id ?? '').split('\u0000').join(' ')).sort();
}

/** Where on the screen the middle of a connection's line is, along the curve itself. */
async function connectionMiddle(
  window: Page,
  from: string,
  output: string,
  to: string,
): Promise<{ x: number; y: number }> {
  const selector = `.react-flow__edge[aria-label="From ${from}, ${output}, to ${to}"] .react-flow__edge-path`;
  // The point half way along the path, in the path's own units, is placed on the screen through
  // the path's box there: the view only moves and scales it.
  const script = `(() => {
    const line = document.querySelector(${JSON.stringify(selector)});
    if (line === null) return null;
    const point = line.getPointAtLength(line.getTotalLength() / 2);
    const own = line.getBBox();
    const shown = line.getBoundingClientRect();
    const scale = shown.width / (own.width || 1);
    return { x: shown.left + (point.x - own.x) * scale, y: shown.top + (point.y - own.y) * scale };
  })()`;
  let last = '';
  let middle = { x: 0, y: 0 };
  // A canvas just opened is still settling: connections appear once their blocks are measured,
  // and the view fits them. Two readings in a row that agree mean it has settled.
  await expect
    .poll(
      async () => {
        const found: unknown = await window.evaluate(script);
        if (typeof found !== 'object' || found === null || !('x' in found) || !('y' in found)) {
          last = '';
          return false;
        }
        const { x, y } = found as { x: number; y: number };
        const now = `${String(x)},${String(y)}`;
        const settled = now === last;
        last = now;
        middle = { x, y };
        return settled;
      },
      { intervals: [100] },
    )
    .toBe(true);
  return middle;
}

const SPACED = `name: Spaced
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
positions:
  start: { x: 0, y: 0 }
  extract: { x: 700, y: 0 }
  report: { x: 300, y: 160 }
`;

/**
 * Drops a block from the library onto the canvas with Shift held. A drag the test drives does not
 * carry Shift into its drag events, so this sends them as the library would.
 */
async function dropWithShift(
  window: Page,
  choice: Record<string, string>,
  at: { x: number; y: number },
): Promise<void> {
  const dataTransfer = await window.evaluateHandle(
    `(() => { const data = new DataTransfer(); data.setData('application/x-bildora-block', ${JSON.stringify(JSON.stringify(choice))}); return data; })()`,
  );
  const canvas = window.getByTestId('canvas');
  const init = { dataTransfer, shiftKey: true, clientX: at.x, clientY: at.y, bubbles: true };
  await canvas.dispatchEvent('dragover', init);
  await canvas.dispatchEvent('drop', init);
}

/** Drags with the mouse from a block's middle to a point of the screen, in steps. */
async function dragTo(window: Page, target: Locator, to: { x: number; y: number }): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error('Nothing to drag');
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window.mouse.down();
  await window.mouse.move(to.x, to.y - 40, { steps: 5 });
  await window.mouse.move(to.x, to.y, { steps: 5 });
}

test('a block goes into a connection only with Shift, and that undoes as one', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('spaced', SPACED);
  const { window } = await launchShell();
  await openAutomation(window, 'Spaced');
  await expect(block(window, 'report')).toBeVisible();
  const splice = window.locator('.react-flow__edge.edge--pending');
  const middle = await connectionMiddle(window, 'Start', 'Next', 'extract');

  // Without Shift, a block let go over a connection only moves, so none goes in by accident.
  await dragTo(window, block(window, 'report'), middle);
  await expect(splice).toHaveCount(0);
  await window.mouse.up();
  await expect.poll(() => connectionsShown(window)).toEqual(['start next extract']);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();

  await window.keyboard.down('Shift');
  await dragTo(window, block(window, 'report'), middle);
  await expect(splice).toHaveCount(2);
  await shot(window, 'splice-preview');
  await window.mouse.up();
  await window.keyboard.up('Shift');
  await expect(splice).toHaveCount(0);
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next extract', 'start next report']);

  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => connectionsShown(window)).toEqual(['start next extract']);
});

test('a block dropped with Shift from the library or the side panel goes into a connection', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('spaced', SPACED);
  const { window } = await launchShell();
  await openAutomation(window, 'Spaced');
  await expect(block(window, 'report')).toBeVisible();
  const pane = window.locator('.react-flow__pane');
  const at = async (from: string, output: string, to: string) => {
    const middle = await connectionMiddle(window, from, output, to);
    const area = await pane.boundingBox();
    if (area === null) throw new Error('The canvas is not drawn');
    return { x: middle.x - area.x, y: middle.y - area.y };
  };
  const library = window.getByTestId('block-library');
  const wait = library.getByRole('button', { name: 'Wait for time', exact: true });

  // Without Shift, the new block is only placed where it was dropped.
  await wait.dragTo(pane, { targetPosition: await at('Start', 'Next', 'extract') });
  await expect(block(window, 'Wait1')).toBeVisible();
  await expect.poll(() => connectionsShown(window)).toEqual(['start next extract']);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(block(window, 'Wait1')).toHaveCount(0);

  const middle = (from: string, output: string, to: string) =>
    connectionMiddle(window, from, output, to);
  await dropWithShift(window, { kind: 'wait-for-time' }, await middle('Start', 'Next', 'extract'));
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['Wait1 next extract', 'start next Wait1']);

  // An If goes on through True or False, so it is only placed where it was dropped.
  const before = await connectionsShown(window);
  await dropWithShift(window, { kind: 'if' }, await middle('Start', 'Next', 'Wait1'));
  await expect(block(window, 'If1')).toBeVisible();
  expect(await connectionsShown(window)).toEqual(before);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();

  // A tool from the side panel is offered the same way, as a Run tool block.
  await dropWithShift(
    window,
    { kind: 'run', tool: 'acme.report' },
    await middle('Wait1', 'Next', 'extract'),
  );
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['Report1 next extract', 'Wait1 next Report1', 'start next Wait1']);
});

/** Small enough to open whole and centred, so every port is in view. */
const CLOSE = `name: Close
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
positions:
  start: { x: 0, y: 0 }
  extract: { x: 260, y: 0 }
  report: { x: 260, y: 160 }
`;

/**
 * Drags a block from the library over a point and drops it there, with or without Shift, as the
 * library would. `hold` runs while it is over the point, before the drop.
 */
async function dropFromLibrary(
  window: Page,
  choice: Record<string, string>,
  at: { x: number; y: number },
  options: { shift?: boolean; hold?: () => Promise<void> } = {},
): Promise<void> {
  const dataTransfer = await window.evaluateHandle(
    `(() => { const data = new DataTransfer(); data.setData('application/x-bildora-block', ${JSON.stringify(JSON.stringify(choice))}); return data; })()`,
  );
  const canvas = window.getByTestId('canvas');
  const init = {
    dataTransfer,
    shiftKey: options.shift ?? true,
    clientX: at.x,
    clientY: at.y,
    bubbles: true,
  };
  await canvas.dispatchEvent('dragover', init);
  await options.hold?.();
  await canvas.dispatchEvent('drop', init);
}

/** Waits until the view stops moving: two reads of where something is drawn agree. */
async function steady(window: Page, target: Locator): Promise<void> {
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await target.boundingBox());
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/** Shows the whole flow, since each new block is brought into sight and the view moves. */
async function showAll(window: Page): Promise<void> {
  await steady(window, block(window, 'start'));
  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Scale' }).click();
  await window.getByRole('menuitem', { name: 'Scale to fit' }).click();
  await steady(window, block(window, 'start'));
}

test('Shift joins a block from the library to the block or port it is dropped on', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('close', CLOSE);
  const { window } = await launchShell();
  await openAutomation(window, 'Close');
  await expect(block(window, 'report')).toBeVisible();
  const middle = async (target: Locator) => {
    const box = await target.boundingBox();
    if (box === null) throw new Error('Not drawn');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const hint = window.locator('.canvas-shift-hint');
  const wait = { kind: 'wait-for-time' };

  // Without Shift, a block over another only says what Shift does, and is placed beside it.
  await dropFromLibrary(window, wait, await middle(block(window, 'report')), {
    shift: false,
    hold: async () => {
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText('Hold Shift to connect it');
    },
  });
  await expect(hint).toBeHidden();
  await expect(block(window, 'Wait1')).toBeVisible();
  await expect.poll(() => connectionsShown(window)).toEqual(['start next extract']);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(block(window, 'Wait1')).toHaveCount(0);

  // On a block's body, it follows from the first free output.
  await steady(window, block(window, 'start'));
  await dropFromLibrary(window, wait, await middle(block(window, 'report')));
  await expect(block(window, 'Wait1')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next Wait1', 'start next extract']);

  // On a block's input, it comes before it.
  await showAll(window);
  const input = block(window, 'report').locator('.react-flow__handle.target');
  await dropFromLibrary(window, wait, await middle(input));
  await expect(block(window, 'Wait2')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['Wait2 next report', 'report next Wait1', 'start next extract']);

  // On an output that leads somewhere, it goes in between.
  await showAll(window);
  const next = block(window, 'start').locator('.react-flow__handle.source');
  await dropFromLibrary(window, wait, await middle(next));
  await expect(block(window, 'Wait3')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['Wait2 next report', 'Wait3 next extract', 'report next Wait1', 'start next Wait3']);
});

test('a block Shift-dragged on the canvas onto another joins it, and moves beside it', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('close', CLOSE);
  const { window } = await launchShell();
  await openAutomation(window, 'Close');
  await expect(block(window, 'report')).toBeVisible();
  const hint = window.locator('.canvas-shift-hint');
  const centre = async (target: Locator) => {
    const box = await target.boundingBox();
    if (box === null) throw new Error('Not drawn');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  // Without Shift, a block over another shows the hint and only moves.
  await dragTo(window, block(window, 'report'), await centre(block(window, 'extract')));
  await expect(hint).toBeVisible();
  await window.mouse.up();
  await expect(hint).toBeHidden();
  await expect.poll(() => connectionsShown(window)).toEqual(['start next extract']);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();

  // With Shift, let go on a block's body, it follows that block and moves beside it.
  await steady(window, block(window, 'extract'));
  await window.keyboard.down('Shift');
  await dragTo(window, block(window, 'report'), await centre(block(window, 'extract')));
  await expect(window.locator('.react-flow__node.is-target[data-id="extract"]')).toHaveCount(1);
  await window.mouse.up();
  await window.keyboard.up('Shift');
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next report', 'start next extract']);
  const extractBox = await block(window, 'extract').boundingBox();
  const reportBox = await block(window, 'report').boundingBox();
  expect(reportBox?.x ?? 0).toBeGreaterThan((extractBox?.x ?? 0) + (extractBox?.width ?? 0));

  // Shift-dragged out and let go on Start's taken Next, it goes in between.
  await showAll(window);
  await window.keyboard.down('Shift');
  await dragTo(
    window,
    block(window, 'report'),
    await centre(block(window, 'start').locator('.react-flow__handle.source')),
  );
  await window.mouse.up();
  await window.keyboard.up('Shift');
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next extract', 'start next report']);
});

const CHAIN = `name: Chain
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
  - { id: send, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
  - { from: extract, to: report }
  - { from: report, to: send }
positions:
  start: { x: 0, y: 0 }
  extract: { x: 280, y: 0 }
  report: { x: 0, y: -220 }
  send: { x: 380, y: -200 }
`;

test('Shift takes a block out of the flow, joining its neighbours, or moves it elsewhere', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  const all = ['extract next report', 'report next send', 'start next extract'];
  await expect.poll(() => connectionsShown(window)).toEqual(all);

  const box = await block(window, 'extract').boundingBox();
  if (box === null) throw new Error('Extract is not drawn');
  await window.keyboard.down('Shift');
  await dragTo(window, block(window, 'extract'), {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2 + 160,
  });
  // Held with Shift, the block is already out, and what came before it leads past it.
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next send', 'start next report']);
  await shot(window, 'block-taken-out');
  await window.mouse.up();
  await window.keyboard.up('Shift');
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next send', 'start next report']);

  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => connectionsShown(window)).toEqual(all);

  const middle = await connectionMiddle(window, 'report', 'Next', 'send');
  await window.keyboard.down('Shift');
  await dragTo(window, block(window, 'extract'), middle);
  // Over another connection, the block is drawn in it, with the connection it replaces faint.
  await expect(window.locator('.react-flow__edge.edge--pending')).toHaveCount(2);
  await expect(window.locator('.react-flow__edge.edge--replaced')).toHaveCount(1);
  await shot(window, 'block-moving-in');
  await window.mouse.up();
  await window.keyboard.up('Shift');
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'report next extract', 'start next report']);
});

/** The middle of an element on the screen, once two readings in a row agree. */
async function middleOf(target: Locator): Promise<{ x: number; y: number }> {
  let last = '';
  let middle = { x: 0, y: 0 };
  await expect
    .poll(
      async () => {
        const box = await target.boundingBox();
        const now = box === null ? '' : JSON.stringify(box);
        const settled = now !== '' && now === last;
        last = now;
        if (box !== null) middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        return settled;
      },
      { intervals: [100] },
    )
    .toBe(true);
  return middle;
}

/** Presses the left button at one point and lets go at another, in steps. */
async function pull(
  window: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await window.mouse.move(from.x, from.y);
  await window.mouse.down();
  await window.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await window.mouse.move(to.x, to.y, { steps: 5 });
  await window.mouse.up();
}

test('a left drag on the canvas selects blocks, and the middle button pans', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');
  const viewport = window.locator('.react-flow__viewport');
  const transform = (await viewport.getAttribute('style')) ?? '';

  // From the empty canvas below Start to the middle of Extract: both are touched.
  const start = await middleOf(block(window, 'start'));
  const extract = await middleOf(block(window, 'extract'));
  await pull(window, { x: start.x - 60, y: start.y + 80 }, extract);
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
  await expect(viewport).toHaveAttribute('style', transform);
  await shot(window, 'box-selection');

  await window.mouse.move(start.x - 60, start.y + 120);
  await window.mouse.down({ button: 'middle' });
  await window.mouse.move(start.x + 40, start.y + 120, { steps: 5 });
  await window.mouse.up({ button: 'middle' });
  await expect(viewport).not.toHaveAttribute('style', transform);
});

test('either end of a connection moves to another block, and let go on nothing it goes', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next report', 'report next send', 'start next extract']);
  const end = (from: string, to: string, side: 'source' | 'target') =>
    connection(window, from, 'Next', to).locator(`.react-flow__edgeupdater-${side}`);

  // The input end is taken straight from the block it points to, and let go on another one.
  await connectionMiddle(window, 'extract', 'Next', 'report');
  await pull(
    window,
    await middleOf(end('extract', 'report', 'target')),
    await middleOf(block(window, 'send')),
  );
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'report next send', 'start next extract']);

  // Let go on the empty canvas, the connection is removed, and that undoes.
  const box = await block(window, 'start').boundingBox();
  if (box === null) throw new Error('Start is not drawn');
  await pull(window, await middleOf(end('Start', 'extract', 'target')), {
    x: box.x + box.width / 2,
    y: box.y + 160,
  });
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'report next send']);
  await window.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'report next send', 'start next extract']);

  // A chosen connection's output end moves to another block's output, which then leads there.
  await clickConnection(connection(window, 'report', 'Next', 'send'));
  const next = block(window, 'start').locator('[data-output="next"]');
  await pull(window, await middleOf(end('report', 'send', 'source')), await middleOf(next));
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'start next send']);
});

const NEAR = `name: Near
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
positions:
  start: { x: 0, y: 0 }
  extract: { x: 280, y: 0 }
  report: { x: 0, y: 180 }
`;

test('a connection let go on a block joins it, and Shift+Space adds a block at the pointer', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('near', NEAR);
  const { window } = await launchShell();
  await openAutomation(window, 'Near');
  await expect(block(window, 'report')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');

  const output = block(window, 'report').locator('[data-output="next"]');
  await pull(window, await middleOf(output), await middleOf(block(window, 'extract')));
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next extract', 'start next extract']);

  const start = await middleOf(block(window, 'start'));
  const at = { x: start.x, y: start.y - 150 };
  await window.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
  await window.mouse.move(at.x, at.y);
  await window.keyboard.press('Shift+Space');
  const dialog = window.getByRole('dialog', { name: 'Add here' });
  await expect(dialog).toBeVisible();
  await window.keyboard.type('Rep');
  await dialog.getByRole('option', { name: 'Report' }).click();
  await expect(block(window, 'Report1')).toBeVisible();
  const added = await block(window, 'Report1').boundingBox();
  if (added === null) throw new Error('The new block is not drawn');
  expect(Math.abs(added.x - at.x)).toBeLessThan(40);
  expect(Math.abs(added.y - at.y)).toBeLessThan(40);
});

const PAIR = `name: Pair
blocks:
  - { id: start, type: start }
  - { id: extract, type: run, tool: acme.extract }
  - { id: report, type: run, tool: acme.report }
  - { id: send, type: run, tool: acme.report }
connections:
  - { from: start, to: extract }
  - { from: report, to: send }
positions:
  start: { x: 0, y: 0 }
  extract: { x: 280, y: 0 }
  report: { x: 0, y: -150 }
  send: { x: 300, y: -150 }
`;

/** Opens Pair and draws a box from left of Report to the middle of Send, which takes both. */
async function boxReportAndSend(window: Page): Promise<void> {
  await openAutomation(window, 'Pair');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');
  const report = await middleOf(block(window, 'report'));
  const send = await middleOf(block(window, 'send'));
  await pull(window, { x: report.x - 140, y: report.y - 60 }, send);
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
}

test('copied blocks paste at the pointer with their connection, selected, and undo as one', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('pair', PAIR);
  const { window } = await launchShell();
  await boxReportAndSend(window);
  await window.keyboard.press('Control+c');

  const start = await middleOf(block(window, 'start'));
  const at = { x: start.x - 60, y: start.y + 140 };
  await window.mouse.move(at.x, at.y);
  await window.keyboard.press('Control+v');
  await expect(block(window, 'report1')).toBeVisible();
  await expect(block(window, 'send1')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['report next send', 'report1 next send1', 'start next extract']);
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
  await expect(window.locator('.react-flow__node-block.selected[data-id="report1"]')).toHaveCount(
    1,
  );
  // The copy's top-left corner, Report's, lands where the pointer was.
  const pasted = await block(window, 'report1').boundingBox();
  if (pasted === null) throw new Error('The pasted block is not drawn');
  expect(Math.abs(pasted.x - at.x)).toBeLessThan(4);
  expect(Math.abs(pasted.y - at.y)).toBeLessThan(4);
  await shot(window, 'pasted');

  await window.keyboard.press('Control+z');
  await expect(block(window, 'report1')).toHaveCount(0);
  await expect(block(window, 'send1')).toHaveCount(0);
});

/** Where a block is on the canvas, from the transform the canvas gives it. */
async function placeOf(window: Page, id: string): Promise<{ x: number; y: number }> {
  const style = (await block(window, id).getAttribute('style')) ?? '';
  const match = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(style);
  if (match === null) throw new Error(`${id} has no position`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

/** A canvas option in View > Options, which the menu bar opens. */
async function canvasOption(window: Page, name: string): Promise<Locator> {
  await window.getByRole('menuitem', { name: 'View' }).click();
  await window
    .getByRole('menu', { name: 'View' })
    .getByRole('menuitem', { name: 'Options' })
    .click();
  return window.getByRole('menu', { name: 'Options' }).getByRole('menuitemcheckbox', { name });
}

async function toggleOption(window: Page, name: string): Promise<void> {
  await (await canvasOption(window, name)).click();
  await expect(window.getByRole('menu', { name: 'View' })).toHaveCount(0);
}

async function optionIs(window: Page, name: string, on: boolean): Promise<void> {
  await expect(await canvasOption(window, name)).toHaveAttribute('aria-checked', String(on));
  await window.keyboard.press('Escape');
  await window.keyboard.press('Escape');
  await expect(window.getByRole('menu', { name: 'View' })).toHaveCount(0);
}

test('the canvas options snap, turn connections and hide the grid and navigator, after a relaunch too', async () => {
  test.setTimeout(60_000);
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const first = await launchShell();
  await openAutomation(first.window, 'Chain');
  await expect(block(first.window, 'send')).toBeVisible();
  const path = (window: Page) =>
    window
      .locator(
        '.react-flow__edge[aria-label="From Start, Next, to extract"] .react-flow__edge-path',
      )
      .getAttribute('d');
  const grid = (window: Page) => window.locator('.react-flow__background');
  const navigator = (window: Page) => window.locator('.react-flow__minimap');
  await connectionMiddle(first.window, 'Start', 'Next', 'extract');
  expect(await path(first.window)).toContain('C');
  // The option buttons have left the canvas: zoom in, zoom out and fit stay.
  await expect(first.window.locator('.react-flow__controls-button')).toHaveCount(3);
  await optionIs(first.window, 'Show grid', true);
  await optionIs(first.window, 'Show navigator', true);
  await expect(grid(first.window)).toHaveCount(1);
  await expect(navigator(first.window)).toHaveCount(1);

  await toggleOption(first.window, 'Snap to grid');
  await toggleOption(first.window, 'Right angles');
  await toggleOption(first.window, 'Show grid');
  await toggleOption(first.window, 'Show navigator');
  await optionIs(first.window, 'Snap to grid', true);
  await optionIs(first.window, 'Right angles', true);
  await expect.poll(() => path(first.window)).not.toContain('C');
  await expect(grid(first.window)).toHaveCount(0);
  await expect(navigator(first.window)).toHaveCount(0);

  await drag(first.window, block(first.window, 'report'), { x: 37, y: 23 });
  await expect
    .poll(async () => {
      const { x, y } = await placeOf(first.window, 'report');
      return x % 16 === 0 && y % 16 === 0 && x !== 0;
    })
    .toBe(true);
  await shot(first.window, 'canvas-grid-right-angles');
  const layout = join(dataDir, 'workspaces', 'default', 'workspace.yaml');
  await expect.poll(() => readFile(layout, 'utf8')).toContain('hideNavigator: true');
  expect(await readFile(layout, 'utf8')).toContain('hideGrid: true');
  await first.app.close();

  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await optionIs(window, 'Snap to grid', true);
  await optionIs(window, 'Show grid', false);
  await optionIs(window, 'Show navigator', false);
  await expect(grid(window)).toHaveCount(0);
  await expect(navigator(window)).toHaveCount(0);
  await expect.poll(() => path(window)).not.toContain('C');

  await toggleOption(window, 'Right angles');
  await toggleOption(window, 'Show grid');
  await toggleOption(window, 'Show navigator');
  await expect.poll(() => path(window)).toContain('C');
  await expect(grid(window)).toHaveCount(1);
  await expect(navigator(window)).toHaveCount(1);
  await expect.poll(() => readFile(layout, 'utf8')).not.toContain('hideGrid');
});

test('Delete removes every block a selection box took', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('pair', PAIR);
  const { window } = await launchShell();
  await boxReportAndSend(window);
  await window.keyboard.press('Delete');
  await expect(block(window, 'report')).toHaveCount(0);
  await expect(block(window, 'send')).toHaveCount(0);
  await expect(block(window, 'extract')).toBeVisible();
});

test('a right-click on a selection box, or on a block in it, opens the block menu for all of them', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('pair', PAIR);
  const { window } = await launchShell();
  await boxReportAndSend(window);
  const selection = window.locator('.react-flow__nodesselection-rect');
  await expect(selection).toBeVisible();
  await selection.click({ button: 'right' });
  const menu = window.getByRole('menu', { name: /^Actions for / });
  // What needs one block is greyed, and the rest acts on both.
  for (const name of [/^Add after/, /^Connect/, /^Rename…/, /^Test…/, /^Copy ID/]) {
    await expect(menu.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
  }
  await expect(menu.getByRole('menuitem', { name: /^Duplicate/ })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);

  // Chosen with Ctrl+click there is no frame, and a right-click on either block keeps both.
  await window.keyboard.press('Escape');
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(0);
  await block(window, 'report').click();
  await block(window, 'send').click({ modifiers: ['Control'] });
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
  await block(window, 'report').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await window.getByRole('menuitem', { name: /^Duplicate/ }).click();
  await expect(block(window, 'report1')).toBeVisible();
  await expect(block(window, 'send1')).toBeVisible();
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
});

/** The view's pan and zoom, from the transform the canvas gives its viewport. */
async function viewOf(window: Page): Promise<{ x: number; y: number; zoom: number }> {
  const style = (await window.locator('.react-flow__viewport').getAttribute('style')) ?? '';
  const match = /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(style);
  if (match === null) throw new Error('The view has no transform');
  return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) };
}

test('the wheel moves the view, Shift+wheel moves it sideways, and Ctrl+wheel zooms', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');
  const start = await middleOf(block(window, 'start'));
  await window.mouse.move(start.x - 60, start.y + 120);

  const before = await viewOf(window);
  await window.mouse.wheel(0, 100);
  await expect.poll(async () => (await viewOf(window)).y).toBeLessThan(before.y - 20);
  const scrolled = await viewOf(window);
  expect(scrolled.zoom).toBe(before.zoom);
  expect(scrolled.x).toBe(before.x);

  await window.keyboard.down('Shift');
  await window.mouse.wheel(0, 100);
  await window.keyboard.up('Shift');
  await expect.poll(async () => (await viewOf(window)).x).toBeLessThan(scrolled.x - 20);
  expect((await viewOf(window)).zoom).toBe(before.zoom);

  await window.keyboard.down('Control');
  await window.mouse.wheel(0, -100);
  await window.keyboard.up('Control');
  await expect.poll(async () => (await viewOf(window)).zoom).toBeGreaterThan(before.zoom);
});

/**
 * Opens the empty canvas's menu below Start, where Chain has nothing, or at the first empty spot of
 * the canvas when that one is out of sight or taken.
 */
async function canvasMenuBelowStart(window: Page): Promise<Locator> {
  const start = await middleOf(block(window, 'start'));
  const read: unknown = await window.evaluate(`(() => {
    const pane = document.querySelector('[role="tabpanel"]:not([hidden]) .react-flow__pane');
    if (pane === null) return null;
    const box = pane.getBoundingClientRect();
    const empty = (x, y) => x > box.left && x < box.right && y > box.top && y < box.bottom &&
      document.elementFromPoint(x, y) === pane;
    if (empty(${String(start.x)}, ${String(start.y + 160)})) {
      return { x: ${String(start.x)}, y: ${String(start.y + 160)} };
    }
    for (let y = box.top + 40; y < box.bottom - 40; y += 40) {
      for (let x = box.left + 40; x < box.right - 40; x += 40) {
        if (empty(x, y)) return { x, y };
      }
    }
    return null;
  })()`);
  if (read === null) throw new Error('The canvas has no empty spot in sight');
  const spot = read as { x: number; y: number };
  await window.mouse.click(spot.x, spot.y, { button: 'right' });
  const menu = window.getByRole('menu', { name: 'Canvas actions' });
  await expect(menu).toBeVisible();
  return menu;
}

test('the canvas menu scales the view and tidies up, and its submenus work from the keyboard', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');

  const menu = await canvasMenuBelowStart(window);
  const addBlock = menu.getByRole('menuitem', { name: 'Add block' });
  await expect(addBlock).toBeFocused();
  await window.keyboard.press('ArrowRight');
  await expect(window.getByRole('menuitem', { name: /^Search…/ })).toBeFocused();
  await window.keyboard.press('Escape');
  await expect(window.getByRole('menu', { name: 'Add block' })).toHaveCount(0);
  await expect(addBlock).toBeFocused();
  await window.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Scale' }).click();
  await window.getByRole('menuitemcheckbox', { name: '200%', exact: true }).click();
  await expect.poll(async () => (await viewOf(window)).zoom).toBe(2);
  await shot(window, 'canvas-scale-200');
  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Scale' }).click();
  await expect(window.getByRole('menuitemcheckbox', { name: '200%', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(window.getByRole('menuitemcheckbox', { name: '100%', exact: true })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await window.getByRole('menuitem', { name: 'Default scale' }).click();
  await expect.poll(async () => (await viewOf(window)).zoom).toBe(1);

  // Chain draws Report above Start; tidied up, it follows Extract to the right.
  expect((await placeOf(window, 'report')).x).toBeLessThan((await placeOf(window, 'extract')).x);
  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Arrange' }).click();
  await window.getByRole('menuitem', { name: 'Tidy up all' }).click();
  await expect
    .poll(async () => (await placeOf(window, 'report')).x > (await placeOf(window, 'extract')).x)
    .toBe(true);
});

test('Scale to rectangle zooms to a box drawn on the canvas, and Escape cancels it', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');
  const opened = await viewOf(window);

  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Scale' }).click();
  await window.getByRole('menuitem', { name: 'Scale to rectangle' }).click();
  await expect(window.getByTestId('scale-rectangle')).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(window.getByTestId('scale-rectangle')).toHaveCount(0);
  expect((await viewOf(window)).zoom).toBe(opened.zoom);

  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Scale' }).click();
  await window.getByRole('menuitem', { name: 'Scale to rectangle' }).click();
  const start = await block(window, 'start').boundingBox();
  if (start === null) throw new Error('Start is not drawn');
  await pull(
    window,
    { x: start.x - 10, y: start.y - 10 },
    { x: start.x + start.width + 10, y: start.y + start.height + 10 },
  );
  await expect(window.getByTestId('scale-rectangle')).toHaveCount(0);
  await expect.poll(async () => (await viewOf(window)).zoom).toBeGreaterThan(1.5);
  // Start now fills the canvas's width or height.
  await expect
    .poll(async () => (await block(window, 'start').boundingBox())?.width ?? 0)
    .toBeGreaterThan(start.width * 1.5);
});

test('a block menu duplicates and takes out, and Selection selects downstream', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');

  await block(window, 'extract').click({ button: 'right' });
  const menu = window.getByRole('menu', { name: 'Actions for extract' });
  await expect(menu.locator('[role^="menuitem"]')).toHaveText([
    /^Add after/,
    /^Connect/,
    /^Replace/,
    /^Rename…/,
    /^Open tool/,
    /^Test…/,
    /^Run from here…/,
    /^Cut/,
    /^Copy/,
    /^Duplicate/,
    /^Disabled/,
    /^Take out/,
    /^Group/,
    /^Select/,
    /^Show uses/,
    /^Copy ID/,
    /^Delete/,
  ]);
  await menu.getByRole('menuitem', { name: /^Duplicate/ }).click();
  await expect(block(window, 'extract1')).toBeVisible();
  await expect(window.locator('.react-flow__node-block.selected[data-id="extract1"]')).toHaveCount(
    1,
  );

  await block(window, 'report').click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^Take out/ }).click();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'start next extract']);
  await block(window, 'report').click({ button: 'right' });
  await expect(window.getByRole('menuitem', { name: /^Take out/ })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await window.keyboard.press('Escape');
  // Its copy sits a grid step down and right, over its middle.
  await block(window, 'extract').click({ position: { x: 8, y: 8 } });
  await window.getByRole('menuitem', { name: 'Selection' }).click();
  await window.getByRole('menuitem', { name: 'Select downstream' }).click();
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);
  await expect(window.locator('.react-flow__node-block.selected[data-id="send"]')).toHaveCount(1);

  // Ctrl+D duplicates the selection one grid step away.
  await window.keyboard.press('Control+d');
  await expect(block(window, 'extract2')).toBeVisible();
  await expect(block(window, 'send1')).toBeVisible();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual(['extract next send', 'extract2 next send1', 'start next extract']);
  const original = await placeOf(window, 'extract');
  expect(await placeOf(window, 'extract2')).toEqual({ x: original.x + 16, y: original.y + 16 });

  // Ctrl+S saves the flow, wherever the focus is in the tab.
  await window.getByLabel('Name', { exact: true }).click();
  await window.keyboard.press('Control+s');
  await expect(window.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect.poll(() => readFile(automationFile('chain'), 'utf8')).toContain('send1');
});

test('a block menu adds after it and connects it from submenus', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  await connectionMiddle(window, 'Start', 'Next', 'extract');

  // A block with two outputs asks which one first.
  await block(window, 'extract').click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^Connect/ }).click();
  await window
    .getByRole('menu', { name: 'Connect' })
    .getByRole('menuitem', { name: 'Error' })
    .click();
  await window.getByRole('menu', { name: 'Error' }).getByRole('menuitem', { name: 'send' }).click();
  await expect.poll(() => connectionsShown(window)).toContain('extract error send');

  await block(window, 'send').click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^Add after/ }).click();
  await window
    .getByRole('menu', { name: 'Add after' })
    .getByRole('menuitem', { name: 'Tools' })
    .click();
  await window
    .getByRole('menu', { name: 'Tools' })
    .getByRole('menuitem', { name: 'Report' })
    .click();
  await expect(block(window, 'Report1')).toBeVisible();
  await expect.poll(() => connectionsShown(window)).toContain('send next Report1');
});

test('a connection menu inserts a block into it, and a group frame menu selects and ungroups', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();

  const middle = await connectionMiddle(window, 'Start', 'Next', 'extract');
  await window.mouse.click(middle.x, middle.y, { button: 'right' });
  const lineMenu = window.getByRole('menu', { name: 'Connection actions' });
  await expect(lineMenu.getByRole('menuitem')).toHaveText([/^Insert block/, /^Delete/]);
  await lineMenu.getByRole('menuitem', { name: /^Insert block/ }).click();
  await window
    .getByRole('menu', { name: 'Insert block' })
    .getByRole('menuitem', { name: 'Tools' })
    .click();
  await window
    .getByRole('menu', { name: 'Tools' })
    .getByRole('menuitem', { name: 'Report' })
    .click();
  await expect
    .poll(() => connectionsShown(window))
    .toEqual([
      'Report1 next extract',
      'extract next report',
      'report next send',
      'start next Report1',
    ]);

  await block(window, 'report').click();
  await block(window, 'send').click({ modifiers: ['Control'] });
  await window.keyboard.press('Control+g');
  await expect(window.getByTestId('canvas-group')).toHaveCount(1);
  await block(window, 'extract').click();

  const header = window.locator('.frame-header');
  await header.click({ button: 'right' });
  const frameMenu = window.getByRole('menu', { name: /^Actions for / });
  await expect(frameMenu.locator('[role^="menuitem"]')).toHaveText([
    /^Rename…/,
    /^Select blocks/,
    /^Ungroup/,
  ]);
  await frameMenu.getByRole('menuitem', { name: /^Select blocks/ }).click();
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(2);

  await header.click({ button: 'right' });
  await frameMenu.getByRole('menuitem', { name: /^Rename…/ }).click();
  await expect(window.getByTestId('group-settings').getByLabel('Name')).toBeFocused();

  await header.click({ button: 'right' });
  await frameMenu.getByRole('menuitem', { name: /^Ungroup/ }).click();
  await expect(window.getByTestId('canvas-group')).toHaveCount(0);
});

test('in a run view, a block and the canvas have menus that only look', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await window.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(block(window, 'send').getByTestId('canvas-block')).toHaveAttribute(
    'data-state',
    'completed',
    { timeout: 30_000 },
  );
  await expect(window.getByRole('button', { name: 'Back to editing' })).toBeVisible();

  await block(window, 'extract').click({ button: 'right' });
  const menu = window.getByRole('menu', { name: 'Actions for extract' });
  await expect(menu.getByRole('menuitem')).toHaveText([/^Show result/, /^Show uses/, /^Copy ID/]);
  await window.keyboard.press('Escape');

  const start = await middleOf(block(window, 'start'));
  await window.mouse.click(start.x, start.y + 160, { button: 'right' });
  const canvasMenu = window.getByRole('menu', { name: 'Canvas actions' });
  await expect(canvasMenu.getByRole('menuitem')).toHaveText([/^Select all/, /^Scale/, /^Options/]);
  await canvasMenu.getByRole('menuitem', { name: 'Options' }).click();
  await expect(
    window.getByRole('menu', { name: 'Options' }).getByRole('menuitemcheckbox'),
  ).toHaveText([/^Show grid/, /^Right angles/, /^Show navigator/]);
});

test('the menus act on the automation on view, and are disabled for other tabs', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();

  const selection = window.getByRole('menuitem', { name: 'Selection' });
  await selection.click();
  await window.getByRole('menuitem', { name: /^Select all blocks/ }).click();
  await expect(window.locator('.react-flow__node-block.selected')).toHaveCount(4);
  await window.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(window.getByRole('menuitem', { name: /^Delete/ })).not.toHaveAttribute(
    'aria-disabled',
  );
  await window.keyboard.press('Escape');

  await rail(window, 'Run history').click();
  await selection.click();
  const items = window.getByRole('menu', { name: 'Selection' }).locator('[role^="menuitem"]');
  await expect(items).toHaveCount(11);
  for (const item of await items.all()) {
    await expect(item).toHaveAttribute('aria-disabled', 'true');
  }
  await window.keyboard.press('Escape');
  await window.getByRole('menuitem', { name: 'View' }).click();
  await expect(window.getByRole('menuitem', { name: 'Scale' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await window.keyboard.press('Escape');

  await window.getByRole('tab', { name: 'Chain' }).click();
  await selection.click();
  await expect(window.getByRole('menuitem', { name: 'Deselect all' })).not.toHaveAttribute(
    'aria-disabled',
  );
});

test('the header has icon buttons with tooltips, and F5 saves and runs', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await openAutomation(window, 'Chain');
  await expect(block(window, 'send')).toBeVisible();
  const header = window.locator('.flow-header');
  await expect(header.getByRole('button')).toHaveCount(4);
  await expect(header.getByRole('button', { name: 'Undo' })).toHaveAttribute(
    'title',
    'Undo (Ctrl+Z)',
  );
  await expect(header.getByRole('button', { name: 'Redo' })).toHaveAttribute(
    'title',
    'Redo (Ctrl+Y)',
  );
  await expect(header.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
    'title',
    'Save (Ctrl+S)',
  );
  await expect(header.getByRole('button', { name: 'Run', exact: true })).toHaveAttribute(
    'title',
    'Run (F5)',
  );
  await shot(window, 'header');

  await drag(window, block(window, 'report'), { x: 0, y: 40 });
  const saveAndRun = header.getByRole('button', { name: 'Save and run', exact: true });
  await expect(saveAndRun).toHaveAttribute('title', 'Save and run (F5)');
  await window.getByTestId('canvas').focus();
  await window.keyboard.press('F5');
  await expect(header.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  const state = block(window, 'send').getByTestId('canvas-block');
  await expect(state).toHaveAttribute('data-state', 'completed', { timeout: 30_000 });
});

test('the sidebar menu opens, renames, duplicates and deletes an automation', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  const row = (name: string) => automationsPanel(window).getByRole('button', { name, exact: true });

  await row('Chain').click({ button: 'right' });
  const menu = window.getByRole('menu', { name: 'Actions for Chain' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Open', /^Rename…/, 'Duplicate', /^Delete/]);
  await menu.getByRole('menuitem', { name: /^Rename…/ }).click();
  await expect(window.getByRole('tab', { name: 'Chain', selected: true })).toBeVisible();
  await expect(window.getByLabel('Name', { exact: true })).toBeFocused();

  // F2 on a row does the same.
  await row('Chain').focus();
  await window.keyboard.press('F2');
  await expect(window.getByLabel('Name', { exact: true })).toBeFocused();

  await row('Chain').click({ button: 'right' });
  await window.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(row('Chain copy')).toBeVisible();
  await expect(window.getByRole('tab', { name: 'Chain copy', selected: true })).toBeVisible();

  // The menu opens from the keyboard too, and Delete asks first.
  await row('Chain copy').focus();
  await window.keyboard.press('Shift+F10');
  await expect(window.getByRole('menu', { name: 'Actions for Chain copy' })).toBeVisible();
  await window.keyboard.press('End');
  await window.keyboard.press('Enter');
  const dialog = window.getByRole('dialog', { name: 'Delete Chain copy?' });
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(row('Chain copy')).toHaveCount(0);
  await expect(window.getByRole('tab', { name: 'Chain copy' })).toHaveCount(0);
  await expect(row('Chain')).toBeVisible();
});

test('Delete on a selected automation in the sidebar asks before deleting it', async () => {
  await fakeTool('acme.extract', 'Extract', ['exit', '0']);
  await fakeTool('acme.report', 'Report', ['exit', '0']);
  await writeAutomation('chain', CHAIN);
  const { window } = await launchShell();
  await rail(window, 'Automations').click();
  const row = automationsPanel(window).getByRole('button', { name: 'Chain', exact: true });
  const dialog = window.getByRole('dialog', { name: 'Delete Chain?' });

  await row.click();
  await expect(window.getByRole('tab', { name: 'Chain', selected: true })).toBeVisible();
  await expect(row).toBeFocused();
  await window.keyboard.press('Delete');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeVisible();

  await row.focus();
  await window.keyboard.press('Delete');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
  await expect(window.getByRole('tab', { name: 'Chain' })).toHaveCount(0);
});

test('a tool shows its program icon in the library, on its block, in the menu and in search', async () => {
  const program = join(folder, 'report.bat');
  await writeFile(program, '@echo off\r\n');
  const directory = join(dataDir, 'tools', 'acme.report');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'tool.yaml'),
    `schemaVersion: 1\nid: acme.report\nname: Report\nversion: 1.0.0\nlevel: 1\nrun:\n  program: '${program}'\n`,
  );
  await writeAutomation(
    'single',
    `name: Single
blocks:
  - { id: start, type: start }
  - { id: report, type: run, tool: acme.report }
connections:
  - { from: start, to: report }
positions:
  start: { x: 0, y: 0 }
  report: { x: 280, y: 0 }
`,
  );
  const { window } = await launchShell();
  await openAutomation(window, 'Single');
  await expect(block(window, 'report')).toBeVisible();

  const png = /^data:image\/png;base64,/;
  await expect(block(window, 'report').locator('img.program-icon')).toHaveAttribute('src', png);
  const row = window.getByTestId('library-item').filter({ hasText: 'Report' });
  await expect(row.locator('img.program-icon')).toHaveAttribute('src', png);

  const menu = await canvasMenuBelowStart(window);
  await menu.getByRole('menuitem', { name: 'Add block' }).click();
  await window
    .getByRole('menu', { name: 'Add block' })
    .getByRole('menuitem', { name: 'Tools' })
    .click();
  const item = window
    .getByRole('menu', { name: 'Tools' })
    .getByRole('menuitem', { name: 'Report' });
  await expect(item.locator('img.program-icon')).toHaveAttribute('src', png);
  await window.keyboard.press('Escape');
  await window.keyboard.press('Escape');
  await window.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await (await canvasMenuBelowStart(window)).getByRole('menuitem', { name: 'Add block' }).click();
  await window.getByRole('menuitem', { name: /^Search…/ }).click();
  const choice = window.getByTestId('add-choices').getByRole('option', { name: 'Report' });
  await expect(choice.locator('img.program-icon')).toHaveAttribute('src', png);
  await shot(window, 'canvas-program-icons');
});

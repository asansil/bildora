import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { closeApps } from './fixtures/close.js';
import { startTrace, stopTraces } from './fixtures/trace.js';

const MANIFEST = resolve('examples/level-1-file-report/tool.yaml');
const MENU_MANIFEST = resolve('examples/level-1-menu-cli/tool.yaml');
const CHECK_MANIFEST = resolve('examples/level-1-file-check/tool.yaml');
const SECRET = 'e2e-Secret-Value-4711';

function electronEnvironment(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
  );
  return { ...Object.fromEntries(inherited), ...extra };
}

let folder: string;
let dataDir: string;
let sample: string;
let open: ElectronApplication[] = [];
let problems: string[] = [];

async function launchShell(): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    cwd: resolve('apps/desktop'),
    env: electronEnvironment({ BILDORA_DATA_DIR: dataDir }),
  });
  open.push(app);
  await startTrace(app);
  const window = await app.firstWindow();
  window.on('console', (message) => {
    if (message.type() === 'error' || /Content Security Policy/i.test(message.text())) {
      problems.push(message.text());
    }
  });
  return { app, window };
}

async function stubPicker(app: ElectronApplication, paths: readonly string[]): Promise<void> {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [...filePaths] });
  }, paths);
}

async function importSample(app: ElectronApplication, window: Page): Promise<void> {
  await stubPicker(app, [MANIFEST]);
  await window.getByRole('menuitem', { name: 'File' }).click();
  await window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await expect(window.getByTestId('manifest-row')).toContainText('filesystem.read');
  await window.getByRole('button', { name: 'Import 1 tool' }).click();
  await expect(window.getByRole('heading', { name: 'File Report', level: 1 })).toBeVisible();
}

function consoleOf(window: Page) {
  return window.getByTestId('console');
}

async function runSample(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Run', exact: true }).click();
}

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'bildora-e2e-level1-'));
  dataDir = join(folder, 'data');
  sample = join(folder, 'notes.txt');
  await writeFile(sample, 'one two three\nfour five\nsix\n');
  problems = [];
});

test.afterEach(async () => {
  await stopTraces(open);
  await closeApps(open);
  open = [];
  await rm(folder, { recursive: true, force: true });
});

test('runs a declared tool from its form, and records the run', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);

  await runSample(window);
  await expect(window.getByText('This field is required.')).toBeVisible();

  await window.getByLabel('File (required)').fill(sample);
  await window.getByLabel('Longest lines').fill('abc');
  await runSample(window);
  await expect(window.getByText('Enter a whole number.')).toBeVisible();

  await window.getByLabel('Longest lines').fill('1');
  await window.getByLabel('Report title').fill('My notes');
  await window.getByLabel('Show each step').check();
  await window.getByLabel('Signing token').fill(SECRET);
  await runSample(window);

  await expect(consoleOf(window)).toContainText('My notes');
  await expect(consoleOf(window)).toContainText('Words: 6');
  await expect(consoleOf(window)).toContainText('Signed with a token');
  await expect(window.locator('.tool-header .state-badge')).toHaveAttribute(
    'data-state',
    'completed',
  );

  await window.getByRole('button', { name: 'History', exact: true }).click();
  await window.locator('.history-row').first().click();
  const detail = window.getByTestId('history-detail');
  await expect(detail).toContainText('File Report');
  await expect(window.getByTestId('history-output')).toContainText('Words: 6');
  await expect(window.getByTestId('history-output')).not.toContainText('bildora-progress');
  await expect(window.getByTestId('history-parameters')).toContainText('notes.txt');
  await expect(window.getByTestId('history-parameters')).toContainText('Secret, not recorded');

  for (const file of await readdir(dataDir)) {
    if (file.startsWith('history.db')) {
      expect(await readFile(join(dataDir, file), 'latin1')).not.toContain(SECRET);
    }
  }
  expect(problems).toEqual([]);
});

test('shows progress, takes typed input and can be stopped', async () => {
  const script = join(folder, 'slow.mjs');
  await writeFile(
    script,
    `console.log('::bildora-progress {"percent":40,"message":"Waiting for you"}');
console.log('READY');
process.stdin.setEncoding('utf8');
process.stdin.once('data', (data) => {
  console.log('TYPED ' + data.trim());
  setInterval(() => undefined, 1000);
});`,
  );
  await writeFile(
    join(folder, 'tool.yaml'),
    `schemaVersion: 1
id: slow
name: Slow
version: 1.0.0
level: 1
interpreter: node
run:
  program: slow.mjs
`,
  );
  const { app, window } = await launchShell();
  await stubPicker(app, [join(folder, 'tool.yaml')]);
  await window.getByRole('menuitem', { name: 'File' }).click();
  await window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await window.getByRole('button', { name: 'Import 1 tool' }).click();

  await runSample(window);
  await expect(consoleOf(window)).toContainText('READY');
  await expect(window.getByTestId('run-progress')).toContainText('Waiting for you');
  await expect(window.getByTestId('status')).toContainText('1 task running');

  await consoleOf(window).click();
  await window.keyboard.type('hello');
  await window.keyboard.press('Enter');
  await expect(consoleOf(window)).toContainText('TYPED hello');

  await window.getByRole('button', { name: 'Stop' }).click();
  await expect(window.locator('.tool-header .state-badge')).toHaveAttribute(
    'data-state',
    'cancelled',
  );
  await expect(window.getByTestId('status')).toHaveText('Ready');
  expect(problems).toEqual([]);
});

test('keeps values in a profile and secrets out of it', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);

  await window.getByLabel('Report title').fill('Saved title');
  await window.getByLabel('Signing token').fill(SECRET);
  await window.getByRole('button', { name: 'Save as…' }).click();
  await window.getByRole('dialog').getByLabel('Name').fill('Nightly');
  await window.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(window.getByLabel('Profile')).toHaveValue('nightly');

  const file = join(
    dataDir,
    'workspaces',
    'default',
    'tools',
    'bildora.sample.file-report',
    'profiles',
    'nightly.yaml',
  );
  const text = await readFile(file, 'utf8');
  expect(text).toContain('Saved title');
  expect(text).not.toContain(SECRET);

  await window.getByLabel('Profile').selectOption('');
  await expect(window.getByLabel('Report title')).toHaveValue('');
  await window.getByLabel('Profile').selectOption('nightly');
  await expect(window.getByLabel('Report title')).toHaveValue('Saved title');
  await expect(window.getByLabel('Signing token')).toHaveValue('');
  await expect(window.getByLabel('Signing token')).toHaveAttribute(
    'placeholder',
    'Saved in the credential store',
  );

  await window.getByLabel('File (required)').fill(sample);
  await runSample(window);
  await expect(consoleOf(window)).toContainText('Signed with a token');

  await window.locator('[role="tabpanel"]:visible .tool-more').click();
  await window.getByRole('menuitem', { name: 'Remove' }).click();
  await window.getByRole('dialog').getByRole('button', { name: 'Remove tool' }).click();
  await expect(window.getByRole('heading', { name: 'File Report', level: 1 })).toBeHidden();

  // Removing the tool took the secret with it, and left the run as evidence.
  await window.getByRole('button', { name: 'Run history' }).click();
  await expect(window.locator('.history-row')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('a block shows its profile’s values and the defaults, dimmed, in fields it leaves empty', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByLabel('Report title').fill('Saved title');
  await window.getByLabel('Show each step').check();
  await window.getByRole('button', { name: 'Save as…' }).click();
  await window.getByRole('dialog').getByLabel('Name').fill('Nightly');
  await window.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(window.getByLabel('Profile')).toHaveValue('nightly');

  await window
    .getByRole('navigation')
    .getByRole('button', { name: 'Automations', exact: true })
    .click();
  await window.getByRole('button', { name: 'New automation' }).click();
  await window.getByLabel('Name', { exact: true }).fill('Reports');
  await window.getByTestId('block-library').getByRole('button', { name: 'File Report' }).click();
  const settings = window.getByTestId('block-settings');
  const title = settings.getByLabel('Report title', { exact: true });
  // Before a profile, only the tool's defaults show.
  await expect(title).not.toHaveAttribute('placeholder');
  await expect(settings.getByLabel('Longest lines', { exact: true })).toHaveAttribute(
    'placeholder',
    '3',
  );
  await expect(settings.getByLabel('Longest lines', { exact: true })).toHaveAttribute(
    'title',
    'Tool default',
  );
  // A list shows the default as chosen, once, and dims only that choice.
  const format = settings.getByLabel('Format', { exact: true });
  await expect(format).toHaveClass(/is-inherited/);
  await expect(format).toHaveValue('text');
  await expect(format.locator('option')).toHaveText(['text', 'json']);
  await expect(format.locator('option.is-inherited')).toHaveText('text');
  await format.selectOption('json');
  await expect(format).not.toHaveClass(/is-inherited/);
  await expect(format.locator('option.is-inherited')).toHaveCount(0);

  await settings.getByLabel('Profile').selectOption('nightly');
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute('placeholder', 'Saved title');
  await expect(title).toHaveAttribute('title', 'From the profile Nightly');

  // The profile's tick shows dimmed, and a click clears it for this block alone.
  const steps = settings.getByLabel('Show each step', { exact: true });
  await expect(steps).toBeChecked();
  await expect(settings.locator('.field-check.is-inherited')).toHaveCount(1);
  await steps.click();
  await expect(steps).not.toBeChecked();
  await expect(settings.locator('.field-check.is-inherited')).toHaveCount(0);

  // A value of the block's own hides the profile's, and the field's menu brings it back.
  await title.fill('Own title');
  await expect(title).not.toHaveAttribute('title');
  await title.click({ button: 'right' });
  await window.getByRole('menuitem', { name: 'Use the profile’s value' }).click();
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute('placeholder', 'Saved title');
  expect(problems).toEqual([]);
});

test('refuses a manifest it cannot use, and says why', async () => {
  const manifest = join(folder, 'tool.yaml');
  await writeFile(manifest, 'schemaVersion: 99\nid: future\n');
  const { app, window } = await launchShell();
  await stubPicker(app, [manifest]);

  await window.getByRole('menuitem', { name: 'File' }).click();
  await window.getByRole('menuitem', { name: 'Add a tool…' }).click();

  await expect(window.getByTestId('refused-manifest')).toContainText('Update Bildora');
  await expect(window.getByRole('button', { name: 'Import 0 tools' })).toBeDisabled();
});

test('ends a console run on close and records it as cancelled', async () => {
  const script = join(folder, 'hang.mjs');
  await writeFile(script, `console.log('READY');\nsetInterval(() => undefined, 1000);`);
  await writeFile(
    join(folder, 'tool.yaml'),
    `schemaVersion: 1
id: hang
name: Hang
version: 1.0.0
level: 1
interpreter: node
run:
  program: hang.mjs
`,
  );
  const first = await launchShell();
  await stubPicker(first.app, [join(folder, 'tool.yaml')]);
  await first.window.getByRole('menuitem', { name: 'File' }).click();
  await first.window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await first.window.getByRole('button', { name: 'Import 1 tool' }).click();
  await runSample(first.window);
  await expect(consoleOf(first.window)).toContainText('READY');

  await first.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () => Promise.resolve({ response: 0, checkboxChecked: false });
  });
  const closed = first.app.waitForEvent('close');
  await first.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await closed;
  open = [];

  const second = await launchShell();
  await second.window.getByRole('button', { name: 'Run history' }).click();
  await second.window.locator('.history-row').first().click();
  await expect(second.window.getByTestId('history-detail')).toContainText('Cancelled');
});

test('answers a console menu by hand or with the script, and remembers the choice', async () => {
  const first = await launchShell();
  await stubPicker(first.app, [MENU_MANIFEST]);
  await first.window.getByRole('menuitem', { name: 'File' }).click();
  await first.window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await first.window.getByRole('button', { name: 'Import 1 tool' }).click();
  const window = first.window;
  await expect(window.getByRole('heading', { name: 'Greeting Writer', level: 1 })).toBeVisible();

  const choice = window.getByLabel('Answer with the script');
  await expect(choice).not.toBeChecked();
  await expect(window.getByLabel('Name (required)')).toHaveCount(0);
  await expect(window.getByLabel('Capitals')).toBeVisible();

  await runSample(window);
  await expect(consoleOf(window)).toContainText('Format [csv/json]:');
  await consoleOf(window).click();
  await window.keyboard.type('csv');
  await window.keyboard.press('Enter');
  await expect(consoleOf(window)).toContainText('Your name:');
  await window.keyboard.type('Bob');
  await window.keyboard.press('Enter');
  await expect(consoleOf(window)).toContainText('Continue? [y/n]');
  await window.keyboard.type('y');
  await window.keyboard.press('Enter');
  await expect(consoleOf(window)).toContainText('Hello, Bob');
  await expect(window.locator('.tool-header .state-badge')).toHaveAttribute(
    'data-state',
    'completed',
  );

  await choice.check();
  await runSample(window);
  await expect(window.getByText('This field is required.')).toBeVisible();
  await window.getByLabel('Name (required)').fill('Ada');
  await window.getByLabel('Format').selectOption('json');
  await runSample(window);
  await expect(consoleOf(window)).toContainText('"greeting": "Hello, Ada"');
  await expect(window.locator('.tool-header .state-badge')).toHaveAttribute(
    'data-state',
    'completed',
  );

  await first.app.close();
  open = [];
  const second = await launchShell();
  await expect(
    second.window.getByRole('heading', { name: 'Greeting Writer', level: 1 }),
  ).toBeVisible();
  await expect(second.window.getByLabel('Answer with the script')).toBeChecked();
  await expect(second.window.getByLabel('Name (required)')).toBeVisible();
  expect(problems).toEqual([]);
});

test('Browse picks a folder for a path that names one, and a file of the allowed kinds otherwise', async () => {
  const { app, window } = await launchShell();
  await stubPicker(app, [CHECK_MANIFEST]);
  await window.getByRole('menuitem', { name: 'File' }).click();
  await window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await window.getByRole('button', { name: 'Import 1 tool' }).click();
  await expect(window.getByRole('heading', { name: 'File Check', level: 1 })).toBeVisible();

  // Each Browse answers with what was asked for, so the field shows which dialog opened.
  await app.evaluate(
    ({ dialog }, base) => {
      dialog.showOpenDialog = (...args: unknown[]) => {
        const options = args.at(-1) as {
          properties?: string[];
          filters?: { extensions: string[] }[];
        };
        const kind = options.properties?.includes('openDirectory') ? 'folder' : 'file';
        const allowed = options.filters?.map(({ extensions }) => extensions.join('-')) ?? ['any'];
        return Promise.resolve({
          canceled: false,
          filePaths: [`${base}-${kind}-${allowed.join('+')}`],
        });
      };
    },
    join(folder, 'picked'),
  );
  // The fields come in the manifest's order: File, then Summary folder.
  const browse = window.getByRole('button', { name: 'Browse…' });
  await browse.nth(0).click();
  await expect(window.getByLabel('File (required)')).toHaveValue(
    `${join(folder, 'picked')}-file-txt-log-md-csv`,
  );
  await browse.nth(1).click();
  await expect(window.getByLabel('Summary folder (required)')).toHaveValue(
    `${join(folder, 'picked')}-folder-any`,
  );
  expect(problems).toEqual([]);
});

test('Edit form… opens the editor on the form a tool already has, section by section', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);

  await window.getByRole('button', { name: 'Edit form…' }).click();
  await expect(window.getByRole('tab', { name: 'Form · File Report' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const editor = window.getByTestId('form-editor');
  await expect(editor.getByLabel('Name')).toHaveValue('File Report');
  await expect(editor.getByLabel('Interpreter')).toHaveValue('node');
  await expect(editor.getByLabel('Description')).toHaveValue(
    'Counts the lines, words and bytes of a text file.',
  );

  // Id, version and leftover programs wait under More.
  await expect(editor.getByLabel('Version')).toBeHidden();
  await editor.getByText('More: id, version and programs it leaves running').click();
  await expect(editor.getByLabel('Id', { exact: true })).toHaveValue('bildora.sample.file-report');
  await expect(editor.getByLabel('Version')).toHaveValue('1.0.0');
  await expect(editor.getByLabel('When it ends')).toHaveValue('end');

  // Emptying the description and writing it back leaves nothing to save.
  const formTab = window.getByRole('tab', { name: /^Form · File Report/ });
  await editor.getByLabel('Description').fill('');
  await expect(formTab).toHaveAccessibleName('Form · File Report, unsaved');
  await editor.getByLabel('Description').fill('Counts the lines, words and bytes of a text file.');
  await expect(formTab).toHaveAccessibleName('Form · File Report');
  await expect(editor.getByRole('heading', { level: 2 })).toHaveText([
    'Identity',
    'Parameters',
    'Results',
    'Permissions',
    'Console answers',
    'Preview',
  ]);

  const parameters = editor.getByRole('list', { name: 'Parameters' });
  await expect(parameters.getByRole('button', { name: /^Longest lines/ })).toContainText(
    'Whole number',
  );
  await expect(parameters.getByRole('button', { name: /^Signing token/ })).toContainText(
    'variable REPORT_TOKEN',
  );
  await expect(editor.getByText('secret, never shared')).toBeVisible();
  await expect(editor.getByRole('checkbox', { name: /Read files/ })).toBeChecked();
  await expect(editor.getByRole('checkbox', { name: /Use the network/ })).not.toBeChecked();

  // Permissions are ticked from the fixed list; taking one back leaves nothing to save.
  const network = editor.getByRole('checkbox', { name: 'Use the network' });
  await network.check();
  await expect(formTab).toHaveAccessibleName('Form · File Report, unsaved');
  await network.uncheck();
  await expect(formTab).toHaveAccessibleName('Form · File Report');
  await expect(editor).toContainText('No answers.');

  // Opening it again goes back to the same tab rather than a second one.
  await window.getByRole('tab', { name: 'File Report', exact: true }).click();
  await window.getByRole('button', { name: 'Edit form…' }).click();
  await expect(window.getByRole('tab', { name: /^Form · / })).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('parameters open one at a time, change type and reach, and move from their menu', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  const editor = window.getByTestId('form-editor');
  const formTab = window.getByRole('tab', { name: /^Form · File Report/ });
  const parameters = editor.getByRole('list', { name: 'Parameters' });
  // The row itself, not its ⋯ button, whose name repeats the parameter's.
  const row = (name: RegExp) => parameters.locator('.parameter-row').filter({ hasText: name });

  // One row open at a time: opening another closes the first.
  await row(/Longest lines/).click();
  await expect(row(/Longest lines/)).toHaveAttribute('aria-expanded', 'true');
  const top = editor.getByRole('group', { name: 'Longest lines' });
  await expect(top.getByLabel('Default')).toHaveValue('3');
  await row(/Minimum length/).click();
  await expect(row(/Longest lines/)).toHaveAttribute('aria-expanded', 'false');
  await row(/Minimum length/).click();

  // A whole number becomes a folder, and keeps its flag; File and Folder are types of their own.
  await row(/Longest lines/).click();
  await top.getByLabel('Type').selectOption('Folder');
  await expect(row(/Longest lines/)).toContainText('Folder');
  await expect(row(/Longest lines/)).toContainText('--top');
  await expect(top.getByLabel('Allowed extensions')).toHaveCount(0);
  await expect(formTab).toHaveAccessibleName('Form · File Report, unsaved');

  // How it reaches the program: a variable starts from the name.
  await top.getByRole('radio', { name: 'Environment variable' }).check();
  await expect(top.getByLabel('Variable name')).toHaveValue('TOP');
  await expect(row(/Longest lines/)).toContainText('variable TOP');

  // A secret cannot be offered to later blocks.
  await row(/Report title/).click();
  const title = editor.getByRole('group', { name: 'Report title' });
  await expect(title.getByRole('checkbox', { name: /Offer to later blocks/ })).toBeChecked();
  await title.getByRole('checkbox', { name: /Secret/ }).check();
  await expect(title.getByRole('checkbox', { name: /Offer to later blocks/ })).toBeDisabled();
  await expect(title.getByRole('checkbox', { name: /Offer to later blocks/ })).not.toBeChecked();

  // The row's menu duplicates, moves and deletes; the keys do the same on a focused row.
  await row(/Show each step/).click({ button: 'right' });
  await window.getByRole('menuitem', { name: /Duplicate/ }).click();
  await expect(row(/Show each step copy/)).toBeVisible();
  await row(/Show each step copy/).click({ button: 'right' });
  await expect(window.getByRole('menuitem', { name: /Move down/ })).toBeEnabled();
  await window.getByRole('menuitem', { name: /Move up/ }).click();
  const labels = () => parameters.locator('.parameter-row > span:first-child').allTextContents();
  expect((await labels()).slice(-4)).toEqual([
    'Report title',
    'Show each step copy',
    'Show each step',
    'Signing token',
  ]);
  await row(/Show each step copy/).press('Alt+ArrowDown');
  await row(/Show each step copy/).press('Delete');
  expect(await labels()).not.toContain('Show each step copy');

  await editor.getByRole('button', { name: 'Add parameter' }).click();
  const added = editor.getByRole('group', { name: 'Parameter 8' });
  await expect(added.getByLabel('Name in links')).toHaveValue('parameter8');
  await added.getByLabel('Label').fill('Pages');
  await expect(row(/Pages/)).toContainText('by position');
  expect(problems).toEqual([]);
});

test('results open as rows, change kind and format, and fill their columns from a sample file', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  const editor = window.getByTestId('form-editor');
  const results = editor.getByRole('list', { name: 'What it creates' });
  const row = (name: RegExp) => results.locator('.parameter-row').filter({ hasText: name });
  await expect(editor).toContainText('Nothing yet.');

  // A new Data result opens, reading a JSON file with a first field.
  await editor
    .getByRole('group', { name: 'Add result:' })
    .getByRole('button', { name: 'Data' })
    .click();
  await expect(row(/data1/)).toHaveAttribute('aria-expanded', 'true');
  await expect(row(/data1/)).toContainText('Data · JSON');
  const data = editor.getByRole('group', { name: 'data1', exact: true });
  await expect(data.getByLabel('File to read')).toHaveText('result.json');
  await expect(data.getByRole('textbox', { name: 'count · Name' })).toBeVisible();

  // As CSV it reads another file, and a sample fills its columns with their types.
  await data.getByLabel('Format').selectOption('CSV');
  await expect(data.getByLabel('File to read')).toHaveText('result.csv');
  const csv = join(folder, 'sizes.csv');
  await writeFile(csv, 'File name;width;done\nC:\\a.jpg;800;true\nC:\\b.jpg;1024;false\n');
  await stubPicker(app, [csv]);
  await data.getByRole('button', { name: 'Fill from a sample file…' }).click();
  await expect(data.getByRole('status')).toContainText(
    'Filled from sizes.csv with 3 values and their types.',
  );
  await expect(data.getByRole('textbox', { name: 'fileName · Heading in the file' })).toHaveValue(
    'File name',
  );
  await expect(data.getByRole('combobox', { name: 'fileName · Type' })).toHaveValue('path');
  await expect(data.getByRole('combobox', { name: 'width · Type' })).toHaveValue('integer');
  await expect(row(/data1/)).toContainText('3 values · result.csv');

  // A file that does not hold the format says why, and changes nothing.
  const broken = join(folder, 'broken.json');
  await writeFile(broken, '[1, 2]');
  await data.getByLabel('Format').selectOption('JSON');
  await stubPicker(app, [broken]);
  await data.getByRole('button', { name: 'Fill from a sample file…' }).click();
  await expect(data.getByRole('alert')).toHaveText(
    'Could not fill from broken.json: It does not hold one JSON object.',
  );
  await expect(row(/data1/)).toContainText('3 values · result.json');

  // Folder keeps the name and path; its row says so.
  await data.getByRole('group', { name: 'It is' }).getByRole('button', { name: 'Folder' }).click();
  await expect(row(/data1/)).toContainText('Folder');
  await expect(data.getByLabel('Folder it creates')).toHaveText('result.json');

  // The row's menu duplicates and deletes, as for parameters.
  await row(/data1/).click({ button: 'right' });
  await window.getByRole('menuitem', { name: /Duplicate/ }).click();
  await expect(row(/data2/)).toBeFocused();
  await row(/data2/).press('Delete');
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await expect(window.getByRole('tab', { name: /^Form · File Report/ })).toHaveAccessibleName(
    'Form · File Report, unsaved',
  );
  expect(problems).toEqual([]);
});

test('console answers and result paths take parameters as chips by typing a brace', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  const editor = window.getByTestId('form-editor');
  const formTab = window.getByRole('tab', { name: /^Form · File Report/ });
  const answers = editor.getByRole('list', { name: 'Console answers' });
  await expect(editor).toContainText('No answers.');

  // A new answer waits for a text and types a parameter, chosen from what `{` lists.
  await editor.getByRole('button', { name: 'Add answer' }).click();
  await expect(answers.getByRole('listitem')).toHaveCount(1);
  await answers.getByLabel('Wait for this text').fill('Overwrite? (y/n)');
  const send = answers.getByRole('combobox', { name: 'Then type' });
  await send.click();
  await send.pressSequentially('{rep');
  const choices = editor.getByRole('listbox');
  await expect(choices.getByRole('option')).toHaveText([/^Report title/]);
  await send.press('Enter');
  await expect(choices).toBeHidden();
  await expect(send.locator('.reference-chip')).toHaveText('Report title');

  // `}` after a whole name inserts it too, and Esc keeps a plain brace.
  await send.pressSequentially(' {top}');
  await expect(send.locator('.reference-chip')).toHaveText(['Report title', 'Longest lines']);
  await send.pressSequentially(' {');
  await expect(choices.getByRole('option')).not.toHaveCount(0);
  await send.press('Escape');
  await expect(choices).toBeHidden();
  await expect(send).toHaveText('Report title Longest lines {');
  await expect(formTab).toHaveAccessibleName('Form · File Report, unsaved');

  // Renaming a parameter keeps the chip, which now refers to the new name.
  const parameters = editor.getByRole('list', { name: 'Parameters' });
  await parameters.getByRole('button', { name: /^Report title/ }).click();
  await editor
    .getByRole('group', { name: 'Report title' })
    .getByLabel('Name in links')
    .fill('heading');
  await expect(send.locator('.reference-chip').first()).toHaveAttribute(
    'data-reference',
    '{{params.heading}}',
  );

  // An answer's ⋯ button opens its menu, as a parameter's row has.
  await answers.getByLabel('Give up after').fill('5');
  await answers.getByRole('button', { name: 'Actions for Answer 1', exact: true }).click();
  await window.getByRole('menuitem', { name: /Duplicate/ }).click();
  await expect(answers.getByRole('listitem')).toHaveCount(2);
  await expect(answers.getByLabel('Give up after').nth(1)).toHaveValue('5');
  await answers.getByRole('button', { name: 'Actions for Answer 2', exact: true }).click();
  await window.getByRole('menuitem', { name: /Delete/ }).click();
  await expect(answers.getByRole('listitem')).toHaveCount(1);

  // A result path offers the same, leaving out the secret token.
  await editor
    .getByRole('group', { name: 'Add result:' })
    .getByRole('button', { name: 'File' })
    .click();
  const path = editor
    .getByRole('group', { name: 'file1', exact: true })
    .getByLabel('File it writes');
  await path.click();
  await path.press('Home');
  await path.pressSequentially('{');
  await expect(choices.getByRole('option')).toHaveCount(6);
  await expect(choices.getByRole('option', { name: /Signing token/ })).toHaveCount(0);
  await path.press('Enter');
  await expect(path.locator('.reference-chip')).toHaveText('File');
  expect(problems).toEqual([]);
});

test('the preview shows the form, its command line and the file as the form is edited', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  const editor = window.getByTestId('form-editor');
  const preview = editor.getByTestId('form-preview');
  const command = preview.getByTestId('preview-command');

  // The form starts from the defaults, and a value the run needs shows where it goes.
  await expect(preview.getByLabel('Longest lines')).toHaveValue('3');
  await expect(command).toHaveText('node report.mjs --file <File> --format text --top 3');

  // Values typed in the preview try the form out; a secret never shows.
  await preview.getByLabel('Report title').fill('Week 4');
  await preview.getByLabel('Show each step').check();
  await preview.getByLabel('Signing token').fill('do-not-show');
  await expect(command).toHaveText(
    'node report.mjs --file <File> --format text --top 3 --title "Week 4" --verbose',
  );
  await expect(preview.getByTestId('preview-environment')).toHaveText(
    'Environment: REPORT_TOKEN=••••••',
  );

  // Editing the form changes the preview: a new flag, and a field that becomes required.
  await editor
    .getByRole('list', { name: 'Parameters' })
    .locator('.parameter-row')
    .filter({ hasText: /Longest lines/ })
    .click();
  const top = editor.getByRole('group', { name: 'Longest lines' });
  await top.getByRole('textbox', { name: 'Flag' }).fill('--longest');
  await expect(command).toContainText('--longest 3');
  await top.getByLabel('Label').fill('Lines to list');
  await expect(preview.getByLabel('Lines to list')).toHaveValue('3');

  // A form the schema refuses has no command line yet, but its file still shows.
  const renamed = editor.getByRole('group', { name: 'Lines to list' });
  await renamed.getByRole('textbox', { name: 'Flag' }).fill('longest');
  await expect(preview).toContainText('The command line shows once the form has no problems.');
  await preview.getByRole('button', { name: 'tool.yaml' }).click();
  const file = preview.getByTestId('preview-file');
  await expect(file).toContainText('id: bildora.sample.file-report');
  await expect(file).toContainText('label: Lines to list');
  await expect(file).toContainText('flag: longest');
  await expect(file).not.toContainText('required: false');
  await expect(file).not.toContainText('do-not-show');
  expect(problems).toEqual([]);
});

test('problems are listed at the top, marked on their row and field, and keep the form from saving', async () => {
  const { app, window } = await launchShell();
  await importSample(app, window);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  const editor = window.getByTestId('form-editor');
  const save = editor.getByRole('button', { name: 'Save' });
  const list = editor.getByTestId('form-problems');
  await expect(save).toBeEnabled();
  await expect(list).toHaveCount(0);

  // A flag without its dashes: the list names the parameter, the row and the field show it.
  const row = editor
    .getByRole('list', { name: 'Parameters' })
    .locator('.parameter-row')
    .filter({ hasText: /Longest lines/ });
  await row.click();
  const flag = editor.getByRole('group', { name: 'Longest lines' }).getByRole('textbox', {
    name: 'Flag',
  });
  await flag.fill('top');
  await expect(list).toContainText('1 problem to fix before saving');
  await expect(list).toContainText(
    'Longest lines: A flag starts with -, -- or /, such as --width.',
  );
  await expect(flag).toHaveAttribute('aria-invalid', 'true');
  await expect(row.getByRole('img', { name: 'Has problems' })).toBeVisible();
  await expect(save).toBeDisabled();

  // An empty name adds a second problem; picking it in the list focuses its field.
  const name = editor.getByLabel('Name', { exact: true });
  await name.fill('');
  await expect(list).toContainText('2 problems to fix before saving');
  await list.getByRole('button', { name: 'Name' }).click();
  await expect(name).toBeFocused();

  // Picking a problem in a closed row opens it at the field.
  await row.click();
  await expect(flag).toBeHidden();
  await list.getByRole('button', { name: 'Longest lines' }).click();
  await expect(flag).toBeFocused();

  await flag.fill('--top');
  await name.fill('File Report');
  await expect(list).toHaveCount(0);
  await expect(flag).not.toHaveAttribute('aria-invalid');
  await expect(save).toBeEnabled();
  expect(problems).toEqual([]);
});

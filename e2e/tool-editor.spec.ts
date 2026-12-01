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

/** A script that writes the sizes of three files as CSV into the folder it is given. */
const MEASURE = `import argparse
import os

parser = argparse.ArgumentParser()
parser.add_argument('--out', required=True)
args = parser.parse_args()
rows = [('a.txt', 3), ('b.txt', 14), ('c.txt', 159)]
with open(os.path.join(args.out, 'sizes.csv'), 'w', newline='') as sizes:
    sizes.write('File name;Bytes\\n')
    for name, size in rows:
        sizes.write(f'{name};{size}\\n')
print(f'Total: {len(rows)}', flush=True)
`;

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
  await window.setViewportSize({ width: 1400, height: 900 });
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

/**
 * Drops files on the app as Explorer would. A file input gives files that keep their path on
 * disk, which is what the app reads from a drop.
 */
async function dropFiles(window: Page, paths: readonly string[]): Promise<void> {
  const id = 'e2e-drop-source';
  await window.evaluate(
    `(() => { const input = document.createElement('input'); input.type = 'file'; input.multiple = true; input.id = '${id}'; input.hidden = true; document.body.append(input); })()`,
  );
  await window.locator(`#${id}`).setInputFiles([...paths]);
  const dataTransfer = await window.evaluateHandle(
    `(() => { const data = new DataTransfer(); for (const file of document.getElementById('${id}').files) data.items.add(file); return data; })()`,
  );
  const shell = window.locator('.shell');
  await shell.dispatchEvent('dragover', { dataTransfer, bubbles: true, cancelable: true });
  await shell.dispatchEvent('drop', { dataTransfer, bubbles: true, cancelable: true });
  await window.evaluate(`document.getElementById('${id}').remove()`);
}

/** Empties a one-line value field and types into it, with `{` opening its list. */
async function retype(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.press('Control+a');
  await field.press('Delete');
  await field.pressSequentially(text);
}

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'bildora-e2e-editor-'));
  dataDir = join(folder, 'data');
  const workspace = join(dataDir, 'workspaces', 'default');
  await mkdir(join(workspace, 'automations'), { recursive: true });
  await writeFile(join(workspace, 'workspace.yaml'), 'formatVersion: 1\nname: Default\n');
  problems = [];
});

test.afterEach(async () => {
  await stopTraces(open);
  await closeApps(open);
  open = [];
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('a dropped Python script gets a form, saved beside it, and runs from it', async () => {
  test.setTimeout(90_000);
  const scripts = join(folder, 'scripts');
  await mkdir(scripts);
  const program = join(scripts, 'measure.py');
  await writeFile(program, MEASURE);
  const sample = join(folder, 'sample.csv');
  await writeFile(sample, 'File name;Bytes\nnotes.txt;12\nplan.txt;40\n');
  const { app, window } = await launchShell();

  // The drop leads to the review, whose Form column opens the editor after the import.
  await dropFiles(window, [program]);
  const review = window.getByTestId('import-review');
  await expect(review).toContainText('1 program found. Nothing has been run.');
  await expect(review.getByRole('textbox', { name: /Name/ }).first()).toHaveValue('Measure');
  await review.getByRole('checkbox', { name: 'Create a form for Measure' }).check();
  await review.getByRole('button', { name: 'Import 1 tool' }).click();
  await expect(window.getByRole('tab', { name: 'Form · Measure' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const editor = window.getByTestId('form-editor');
  await expect(editor.getByLabel('Name')).toHaveValue('Measure');

  // A folder parameter, named with a flag and required.
  await editor.getByRole('button', { name: 'Add parameter' }).click();
  const parameter = editor.getByRole('group', { name: 'Parameter 1' });
  await parameter.getByLabel('Label').fill('Output folder');
  const output = editor.getByRole('group', { name: 'Output folder' });
  await output.getByLabel('Type', { exact: true }).selectOption('Folder');
  await output.getByRole('radio', { name: 'Named, with a flag' }).check();
  await output.getByLabel('Flag', { exact: true }).fill('--out');
  await output.getByRole('checkbox', { name: /Required/ }).check();

  // A CSV result in that folder, its columns filled from a sample file.
  await editor
    .getByRole('group', { name: 'Add result:' })
    .getByRole('button', { name: 'Data' })
    .click();
  const data = editor.getByRole('group', { name: 'data1', exact: true });
  await data.getByLabel('Format').selectOption('CSV');
  const path = data.getByLabel('File to read');
  await retype(path, '{output');
  await path.press('Enter');
  await path.pressSequentially('\\sizes.csv');
  await expect(path.locator('.reference-chip')).toHaveText('Output folder');
  await stubPicker(app, [sample]);
  await data.getByRole('button', { name: 'Fill from a sample file…' }).click();
  await expect(data.getByRole('status')).toContainText('Filled from sample.csv');
  await expect(data.getByRole('combobox', { name: 'bytes · Type' })).toHaveValue('integer');
  await data.getByLabel('Name', { exact: true }).fill('sizes');

  // The preview shows the line a run would use, then Save writes the file beside the script.
  await expect(editor.getByTestId('form-preview')).toContainText('--out');
  const save = editor.getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  await save.click();
  const manifest = join(scripts, 'tool.yaml');
  await expect(window.getByTestId('tool-notice')).toHaveText(
    `Saved ${manifest}. Measure now has a form.`,
  );
  const text = await readFile(manifest, 'utf8');
  expect(text).toContain('program: measure.py\n');
  expect(text).toContain('flag: --out');
  expect(text).toContain('csv: ');
  expect(text).toContain('heading: File name');

  // The tool runs from the form it now has, and leaves its CSV where the form said.
  const out = join(folder, 'out');
  await mkdir(out);
  await window.getByLabel('Output folder (required)').fill(out);
  await window.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(window.locator('.tool-header .state-badge')).toHaveAttribute(
    'data-state',
    'completed',
    { timeout: 30_000 },
  );
  await expect(window.getByTestId('console')).toContainText('Total: 3');
  expect(existsSync(join(out, 'sizes.csv'))).toBe(true);
  expect(problems).toEqual([]);
});

const SIZES = `name: Sizes
blocks:
  - { id: start, type: start }
  - id: measure
    type: run
    tool: acme.measure
    values: { out: { expression: run.folder } }
  - id: For1
    type: for
    items: { kind: rows, rows: { expression: steps.measure.outputs.sizes } }
  - id: Note1
    type: run
    tool: acme.note
    loop: For1
    values:
      file: { expression: 'join(loop.folder, "note.txt")' }
      text: { expression: loop.item.fileName }
connections:
  - { from: start, to: measure }
  - { from: measure, to: For1 }
  - { from: For1, output: body, to: Note1 }
`;

test('an automation goes through the rows of a CSV result in a For', async () => {
  test.setTimeout(120_000);
  const program = join(folder, 'measure.py');
  await writeFile(program, MEASURE);
  const tools = join(dataDir, 'tools');
  await mkdir(join(tools, 'acme.measure'), { recursive: true });
  await writeFile(
    join(tools, 'acme.measure', 'tool.yaml'),
    `schemaVersion: 1
id: acme.measure
name: Measure
version: 1.0.0
level: 1
interpreter: python
run:
  program: ${JSON.stringify(program)}
parameters:
  - { name: out, type: path, pick: folder, label: Output folder, flag: --out, required: true }
outputs:
  - name: sizes
    csv: '{{params.out}}/sizes.csv'
    columns:
      - { name: fileName, type: string, heading: File name }
      - { name: bytes, type: integer, heading: Bytes }
`,
  );
  await mkdir(join(tools, 'acme.note'), { recursive: true });
  await writeFile(
    join(tools, 'acme.note', 'tool.yaml'),
    `schemaVersion: 1
id: acme.note
name: Note
version: 1.0.0
level: 1
interpreter: node
run:
  program: ${FAKE_TOOL}
  args: [write]
parameters:
  - { name: file, type: path, label: File, required: true }
  - { name: text, type: string, label: Text }
`,
  );
  await writeFile(
    join(dataDir, 'workspaces', 'default', 'automations', 'sizes.yaml'),
    `schemaVersion: 2\nid: sizes\n${SIZES}`,
  );
  const { window } = await launchShell();
  await window
    .getByRole('navigation')
    .getByRole('button', { name: 'Automations', exact: true })
    .click();
  await window
    .getByTestId('automations-panel')
    .getByRole('button', { name: 'Sizes', exact: true })
    .dblclick();
  await canvasSettled(window);
  const node = (id: string) => window.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(node('For1').locator('.loop-header')).toContainText('For each row of');

  await window.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(node('For1').getByTestId('canvas-loop')).toHaveAttribute('data-state', 'completed', {
    timeout: 60_000,
  });

  // One round per row, each reading its row's column.
  const rounds = node('For1').getByTestId('loop-rounds');
  await expect(rounds.getByTestId('loop-round')).toHaveText('Round 3 / 3');
  await expect(rounds.locator('[data-state="completed"]')).toHaveCount(3);
  await rounds.getByRole('button', { name: 'Previous round' }).click();
  await node('Note1').click();
  await expect(window.getByTestId('run-details-round')).toHaveText('For1 round 2');
  await window.getByRole('tab', { name: 'Data' }).click();
  await expect(window.getByTestId('data-received')).toContainText('b.txt');
  await expect(window.getByTestId('data-received')).toContainText('loop.item.fileName');
  expect(problems).toEqual([]);
});

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { startTrace, stopTraces } from './fixtures/trace.js';

/** VS Code leaks ELECTRON_RUN_AS_NODE to child processes, which stops Electron opening a window. */
function electronEnvironment(extra: Record<string, string> = {}): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
  );
  return { ...Object.fromEntries(inherited), ...extra };
}

interface Session {
  readonly app: ElectronApplication;
  readonly window: Page;
}

let folder: string;
let dataDir: string;
let open: ElectronApplication[] = [];
/** Tools a test started, which a failing test would otherwise leave running. */
let toolPids: number[] = [];

async function launchShell(): Promise<Session> {
  const app = await electron.launch({
    args: ['.'],
    cwd: resolve('apps/desktop'),
    env: electronEnvironment({ BILDORA_DATA_DIR: dataDir }),
  });
  open.push(app);
  await startTrace(app);
  return { app, window: await app.firstWindow() };
}

async function stubPicker(app: ElectronApplication, paths: readonly string[]): Promise<void> {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [...filePaths] });
  }, paths);
}

async function stubCloseAnswer(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    dialog.showMessageBox = () => Promise.resolve({ response: answer, checkboxChecked: false });
  }, response);
}

/** Native menus cannot be driven from a page, so this picks the item as soon as one pops up. */
async function stubMenuChoice(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ Menu }, choice) => {
    Menu.prototype.popup = function popup(this: Electron.Menu, options) {
      this.items.find((item) => item.label === choice)?.click();
      options?.callback?.();
    };
  }, label);
}

function categoryButton(window: Page, name: string): Locator {
  return window.getByRole('navigation').getByRole('button', { name });
}

async function workAreaWidth(window: Page): Promise<number> {
  const box = await window.getByRole('main').boundingBox();
  if (box === null) {
    throw new Error('The work area is not on screen');
  }
  return box.width;
}

async function addTool(
  session: Session,
  program: string,
  name: string,
  category?: string,
): Promise<void> {
  await stubPicker(session.app, [program]);
  await session.window.getByRole('menuitem', { name: 'File' }).click();
  await session.window.getByRole('menuitem', { name: 'Add a tool…' }).click();
  await session.window.getByLabel('Name').fill(name);
  if (category !== undefined) {
    await session.window.getByLabel('Category').fill(category);
  }
  await session.window.getByRole('button', { name: 'Add tool' }).click();
  await expect(session.window.getByRole('heading', { name, level: 1 })).toBeVisible();
}

/** A script that records its pid, then stays alive until something ends it. */
async function hangingScript(): Promise<{ program: string; pidFile: string }> {
  const pidFile = join(folder, 'pid.txt');
  const program = join(folder, 'hang.mjs');
  await writeFile(
    program,
    `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => undefined, 1000);`,
  );
  return { program, pidFile };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readPid(pidFile: string): Promise<number> {
  await expect.poll(() => existsSync(pidFile), { timeout: 15_000 }).toBe(true);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  toolPids.push(pid);
  return pid;
}

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'bildora-e2e-'));
  dataDir = join(folder, 'data');
  await mkdir(dataDir);
  open = [];
  toolPids = [];
});

test.afterEach(async () => {
  await stopTraces(open);
  for (const pid of toolPids.filter(isAlive)) {
    process.kill(pid);
  }
  for (const app of open) {
    await app
      .evaluate(({ app: electronApp }) => {
        electronApp.exit(0);
      })
      .catch(() => undefined);
  }
  await new Promise((done) => setTimeout(done, 200));
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('the shell opens sandboxed, with a welcome and no categories', async () => {
  const { window } = await launchShell();

  await expect(window).toHaveTitle('Bildora');
  await expect(window.getByTestId('welcome')).toBeVisible();
  await expect(window.getByTestId('status')).toHaveText('Ready');
  await expect(window.getByRole('navigation').getByRole('button')).toHaveText([
    'Workspaces',
    'Automations',
    'Run history',
    'Settings',
  ]);
  expect(await window.evaluate(() => typeof Reflect.get(globalThis, 'require'))).toBe('undefined');
});

test('a registered tool is still there after a restart', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');

  const first = await launchShell();
  await addTool(first, program, 'My Tool');
  // The open tab is stored a moment after it shows, so the restart waits for it.
  const stored = join(dataDir, 'workspaces', 'default', 'workspace.yaml');
  await expect.poll(() => readFile(stored, 'utf8').catch(() => '')).toContain('tool:my-tool');
  await first.app.close();

  const { window } = await launchShell();
  await expect(window.getByRole('heading', { name: 'My Tool', level: 1 })).toBeVisible();
});

test('launching shows the run and its exit code', async () => {
  const program = join(folder, 'fails.bat');
  await writeFile(program, '@echo off\r\nping -n 2 127.0.0.1 >nul\r\nexit /b 3\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Failing Tool');
  const { window } = session;

  await window.getByRole('button', { name: 'Launch' }).click();
  await expect(window.getByTestId('status')).toHaveText('1 task running');

  await expect(window.getByTestId('last-result')).toHaveText('Exit code 3', { timeout: 15_000 });
  await expect(window.getByTestId('run-failure')).toHaveText('The tool exited with code 3.');
  await expect(window.getByTestId('tool-details').locator('[data-state]')).toHaveText('Failed');
  await expect(window.getByTestId('status')).toHaveText('Ready');
});

test('Stop ends a running tool', async () => {
  const { program, pidFile } = await hangingScript();
  const session = await launchShell();
  await addTool(session, program, 'Hanging Tool');
  const { window } = session;

  await window.getByRole('button', { name: 'Launch' }).click();
  const pid = await readPid(pidFile);
  await window.getByRole('button', { name: 'Stop' }).click();

  await expect(window.getByTestId('tool-details').locator('[data-state]')).toHaveText('Cancelled');
  await expect.poll(() => isAlive(pid)).toBe(false);
});

test('a missing interpreter is explained, and blocks launching until it is fixed', async () => {
  const program = join(folder, 'tool.mjs');
  await writeFile(program, '');
  const session = await launchShell();
  await addTool(session, program, 'Script');
  const { window } = session;

  await window.locator('[role="tabpanel"]:visible .tool-more').click();
  await window.getByRole('menuitem', { name: 'Edit details' }).click();
  await window.getByLabel('Interpreter').fill('no-such-runtime');
  await window.getByRole('button', { name: 'Save' }).click();

  await expect(window.getByTestId('runtime-warning')).toContainText(
    'no-such-runtime is not installed',
  );
  await expect(window.getByRole('button', { name: 'Launch' })).toBeDisabled();
});

test('importing a folder asks for review, and runs nothing', async () => {
  const marker = join(folder, 'ran.txt');
  const source = join(folder, 'scripts');
  await mkdir(source);
  await writeFile(join(source, 'keep_me.bat'), `@echo x > "${marker}"\r\n`);
  await writeFile(join(source, 'leave_out.bat'), `@echo x > "${marker}"\r\n`);
  await writeFile(join(source, 'notes.txt'), '');
  const session = await launchShell();
  await stubPicker(session.app, [source]);
  const { window } = session;

  await window.getByRole('button', { name: 'Import from folder' }).click();
  const review = window.getByTestId('import-review');
  await expect(review).toContainText('2 programs found. Nothing has been run.');
  await review.getByRole('checkbox', { name: 'Import Leave Out' }).uncheck();
  await review.getByRole('button', { name: 'Import 1 tool' }).click();

  await expect(window.getByRole('heading', { name: 'Keep Me', level: 1 })).toBeVisible();
  await categoryButton(window, 'Scripts').click();
  await expect(window.getByRole('complementary').getByText('Keep Me')).toBeVisible();
  await expect(window.getByRole('complementary').getByText('Leave Out')).toHaveCount(0);
  expect(existsSync(marker)).toBe(false);
});

test('the side panel starts closed, and a category opens and closes it', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Alpha Tool', 'Alpha');
  await addTool(session, program, 'Beta Tool', 'Beta');
  const { window } = session;
  const panel = window.getByRole('complementary');
  const alpha = categoryButton(window, 'Alpha');
  const shown = window.getByRole('heading', { name: 'Beta Tool', level: 1 });

  await expect(panel).toHaveCount(0);
  const closedWidth = await workAreaWidth(window);

  await alpha.click();
  await expect(alpha).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('button', { name: 'Alpha Tool' })).toBeVisible();
  expect(await workAreaWidth(window)).toBeLessThan(closedWidth);
  await expect(shown).toBeVisible();

  await categoryButton(window, 'Beta').click();
  await expect(alpha).toHaveAttribute('aria-expanded', 'false');
  await expect(panel.getByRole('button', { name: 'Beta Tool' })).toBeVisible();

  await categoryButton(window, 'Beta').click();
  await expect(panel).toHaveCount(0);
  expect(await workAreaWidth(window)).toBe(closedWidth);
  await expect(shown).toBeVisible();

  await alpha.click();
  await panel.getByRole('button', { name: 'Alpha Tool' }).click();
  await expect(window.getByRole('heading', { name: 'Alpha Tool', level: 1 })).toBeVisible();
  await expect(panel).toBeVisible();
});

test('Settings opens over the work, leaving the panel and the tool as they were', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Alpha Tool', 'Alpha');
  const { window } = session;
  const tool = window.getByRole('heading', { name: 'Alpha Tool', level: 1 });

  await categoryButton(window, 'Alpha').click();
  await categoryButton(window, 'Settings').click();
  const settings = window.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await expect(categoryButton(window, 'Settings')).not.toHaveAttribute('aria-current', 'true');

  await window.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(window.getByRole('complementary')).toBeVisible();
  await expect(tool).toBeVisible();
});

test('a category shows its initial until it is given a logo, which is remembered', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const onePixelPng =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const logo = join(folder, 'logo.png');
  await writeFile(logo, Buffer.from(onePixelPng, 'base64'));
  const broken = join(folder, 'broken.png');
  await writeFile(broken, 'not an image');

  const first = await launchShell();
  await addTool(first, program, 'Alpha Tool', 'alpha');
  const image = (window: Page): Locator => categoryButton(window, 'alpha').locator('img');

  await expect(categoryButton(first.window, 'alpha')).toContainText('A');
  await expect(image(first.window)).toHaveCount(0);

  await stubPicker(first.app, [broken]);
  await stubMenuChoice(first.app, 'Change logo…');
  await categoryButton(first.window, 'alpha').click({ button: 'right' });
  await expect(first.window.getByRole('alert')).toContainText('damaged');
  await expect(image(first.window)).toHaveCount(0);

  await stubPicker(first.app, [logo]);
  await categoryButton(first.window, 'alpha').click({ button: 'right' });
  await expect(image(first.window)).toBeVisible();
  await expect
    .poll(() =>
      image(first.window).evaluate((element) => Reflect.get(element, 'naturalWidth') as number),
    )
    .toBe(1);
  await first.app.close();

  const second = await launchShell();
  await expect(image(second.window)).toBeVisible();

  await stubMenuChoice(second.app, 'Remove logo');
  await categoryButton(second.window, 'alpha').click({ button: 'right' });
  await expect(image(second.window)).toHaveCount(0);
  await expect(categoryButton(second.window, 'alpha')).toContainText('A');
});

test('a tool already added starts excluded on import', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Tool');
  await stubPicker(session.app, [folder]);
  const { window } = session;

  await window.getByRole('menuitem', { name: 'File' }).click();
  await window.getByRole('menuitem', { name: 'Import from folder…' }).click();

  const review = window.getByTestId('import-review');
  await expect(review).toContainText('Already added');
  await expect(review.getByRole('checkbox', { name: 'Import Tool' })).not.toBeChecked();
  await expect(review.getByRole('button', { name: /^Import/ })).toBeDisabled();
});

test('the palette finds and launches a tool from the keyboard', async () => {
  const { program, pidFile } = await hangingScript();
  const session = await launchShell();
  await addTool(session, program, 'Hanging Tool');
  const { window } = session;

  await window.keyboard.press('Control+k');
  await expect(window.getByRole('combobox')).toBeFocused();
  await window.keyboard.type('hang');
  await expect(window.getByRole('option')).toHaveCount(1);
  await window.keyboard.press('Enter');

  await expect(window.getByTestId('status')).toHaveText('1 task running');
  await readPid(pidFile);
  await window.getByRole('button', { name: 'Stop' }).click();
  await expect(window.getByTestId('status')).toHaveText('Ready');
});

test('the main menus work from the keyboard', async () => {
  const { window } = await launchShell();
  await expect(window.getByTestId('welcome')).toBeVisible();

  await window.keyboard.press('Alt');
  await expect(window.getByRole('menuitem', { name: 'File' })).toBeFocused();
  await window.keyboard.press('ArrowLeft');
  await expect(window.getByRole('menuitem', { name: 'Help' })).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(window.getByRole('menuitem', { name: 'About Bildora' })).toBeFocused();
  await window.keyboard.press('Enter');

  await expect(window.getByRole('dialog', { name: 'About Bildora' })).toBeVisible();
  await window.keyboard.press('Escape');
  await expect(window.getByRole('dialog')).toHaveCount(0);
});

test('a submenu opens from the keyboard and the pointer, and checks the current theme', async () => {
  const { app, window } = await launchShell();
  await expect(window.getByTestId('welcome')).toBeVisible();
  const view = window.getByRole('menu', { name: 'View' });
  const themes = window.getByRole('menu', { name: 'Theme' });
  const themeItem = view.getByRole('menuitem', { name: 'Theme' });

  // File, Edit, Selection, View.
  await window.keyboard.press('Alt');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('ArrowRight');
  await window.keyboard.press('ArrowRight');
  await expect(window.getByRole('menuitem', { name: 'View' })).toBeFocused();
  await window.keyboard.press('Enter');
  // Scale and Options wait for an automation; the side panel comes first, then the theme.
  await expect(view.getByRole('menuitemcheckbox', { name: 'Side panel' })).toBeFocused();
  await window.keyboard.press('ArrowDown');
  await expect(themeItem).toBeFocused();
  await expect(themeItem).toHaveAttribute('aria-haspopup', 'menu');
  await expect(themeItem).toHaveAttribute('aria-expanded', 'false');

  await window.keyboard.press('ArrowRight');
  await expect(themeItem).toHaveAttribute('aria-expanded', 'true');
  const system = themes.getByRole('menuitemcheckbox', { name: 'Follow Windows' });
  await expect(system).toBeFocused();
  await expect(system).toHaveAttribute('aria-checked', 'true');
  await expect(themes.getByRole('menuitemcheckbox', { name: 'Light' })).toHaveAttribute(
    'aria-checked',
    'false',
  );

  // Escape and ArrowLeft go back one level, and leave the menu above open.
  await window.keyboard.press('Escape');
  await expect(themes).toHaveCount(0);
  await expect(themeItem).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(system).toBeFocused();
  await window.keyboard.press('ArrowLeft');
  await expect(themes).toHaveCount(0);
  await expect(themeItem).toBeFocused();

  // The submenu sits beside its item, inside the window.
  await window.keyboard.press('ArrowRight');
  const item = await themeItem.boundingBox();
  const submenu = await themes.boundingBox();
  expect(item).not.toBeNull();
  expect(submenu).not.toBeNull();
  if (item !== null && submenu !== null) {
    expect(submenu.x).toBeGreaterThanOrEqual(item.x + item.width - 4);
    expect(Math.abs(submenu.y - item.y)).toBeLessThan(12);
  }

  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('ArrowDown');
  await expect(themes.getByRole('menuitemcheckbox', { name: 'Dark' })).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(view).toHaveCount(0);
  await expect
    .poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors))
    .toBe(true);

  // With the pointer: hovering the item opens its submenu, which shows the new theme checked.
  await window.getByRole('menuitem', { name: 'View' }).click();
  await themeItem.hover();
  await expect(themes.getByRole('menuitemcheckbox', { name: 'Dark' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await themes.getByRole('menuitemcheckbox', { name: 'Follow Windows' }).click();
  await expect(view).toHaveCount(0);
  await window.getByRole('menuitem', { name: 'View' }).click();
  await themeItem.click();
  await expect(themes.getByRole('menuitemcheckbox', { name: 'Follow Windows' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // A key then moves into the submenu the pointer opened.
  await window.keyboard.press('ArrowRight');
  await expect(themes.getByRole('menuitemcheckbox', { name: 'Follow Windows' })).toBeFocused();
  await window.keyboard.press('Escape');
  await window.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(window.getByRole('menuitem', { name: 'View' })).toBeFocused();
});

test('the theme changes, and is remembered', async () => {
  const first = await launchShell();
  await first.window.getByRole('button', { name: 'Settings' }).click();
  await first.window.getByRole('radio', { name: 'Dark' }).check();
  const isDark = (app: ElectronApplication): Promise<boolean> =>
    app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors);
  await expect.poll(() => isDark(first.app)).toBe(true);
  await first.window.getByRole('radio', { name: 'Light' }).check();
  await expect.poll(() => isDark(first.app)).toBe(false);
  await first.app.close();

  const stored = await readFile(join(dataDir, 'workspaces', 'default', 'workspace.yaml'), 'utf8');
  expect(stored).toContain('theme: light');
  const second = await launchShell();
  expect(await isDark(second.app)).toBe(false);
});

test('a damaged tool is reported, and an empty list still offers a way in', async () => {
  const broken = join(dataDir, 'tools', 'broken-tool');
  await mkdir(broken, { recursive: true });
  await writeFile(join(broken, 'tool.yaml'), 'not: [valid');

  const { window } = await launchShell();

  await expect(window.getByTestId('welcome')).toBeVisible();
  await window.getByRole('button', { name: /Problems/ }).click();
  const problems = window.getByRole('dialog', { name: 'Tools that cannot be read' });
  await expect(problems).toContainText('broken-tool');
  await problems.getByRole('button', { name: 'Close' }).click();
  await expect(window.getByTestId('welcome')).toBeVisible();
});

test('a program that moves is explained, and found again when it returns', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Tool');
  const { window } = session;

  await rm(program);
  await window.evaluate("window.dispatchEvent(new Event('focus'))");

  await expect(window.getByTestId('runtime-warning')).toContainText(
    'The program is no longer there',
  );
  await expect(window.getByRole('button', { name: 'Launch' })).toBeDisabled();

  await writeFile(program, '@echo off\r\n');
  await window.getByRole('button', { name: 'Check again' }).click();

  await expect(window.getByTestId('runtime-warning')).toHaveCount(0);
  await expect(window.getByRole('button', { name: 'Launch' })).toBeEnabled();
});

test('a program shows the icon Windows gives its file, and a plain one when it is missing', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Tool', 'Icons');
  const { window } = session;

  const png = /^data:image\/png;base64,/;
  await expect(window.locator('.tool-header img.program-icon')).toHaveAttribute('src', png);
  await categoryButton(window, 'Icons').click();
  const row = window.getByRole('complementary').getByRole('button', { name: 'Tool' });
  await expect(row.locator('img.program-icon')).toHaveAttribute('src', png);

  await rm(program);
  await session.app.close();
  const relaunched = await launchShell();
  await expect(relaunched.window.getByTestId('runtime-warning')).toBeVisible();
  await expect(relaunched.window.locator('.tool-header > svg.icon')).toBeVisible();
  await expect(relaunched.window.locator('.tool-header > img')).toHaveCount(0);
});

test('removing a tool forgets it and leaves the program alone', async () => {
  const program = join(folder, 'tool.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Tool');
  const { window } = session;

  await window.locator('[role="tabpanel"]:visible .tool-more').click();
  await window.getByRole('menuitem', { name: 'Remove' }).click();
  const confirm = window.getByRole('dialog', { name: 'Remove Tool?' });
  await expect(confirm).toContainText('nothing is deleted from your files');
  await confirm.getByRole('button', { name: 'Remove tool' }).click();

  await expect(window.getByTestId('welcome')).toBeVisible();
  expect(existsSync(program)).toBe(true);
  expect(existsSync(join(dataDir, 'workspaces', 'default', 'tools', 'tool'))).toBe(false);
});

test('a second instance leaves and keeps the first one open', async () => {
  const { app, window } = await launchShell();
  await expect(window.getByTestId('welcome')).toBeVisible();
  const electronPath = createRequire(resolve('apps/desktop/package.json'))('electron') as string;

  await promisify(execFile)(electronPath, ['.'], {
    cwd: resolve('apps/desktop'),
    env: electronEnvironment({ BILDORA_DATA_DIR: dataDir }),
    timeout: 15_000,
  });

  await expect(window.getByTestId('welcome')).toBeVisible();
  expect(app.windows()).toHaveLength(1);
});

test.describe('closing with a tool running', () => {
  async function runningTool(): Promise<Session & { pid: number }> {
    const { program, pidFile } = await hangingScript();
    const session = await launchShell();
    await addTool(session, program, 'Hanging Tool');
    await session.window.getByRole('button', { name: 'Launch' }).click();
    return { ...session, pid: await readPid(pidFile) };
  }

  test('Cancel keeps the app open', async () => {
    const { app, window, pid } = await runningTool();
    await stubCloseAnswer(app, 2);

    await window.getByRole('menuitem', { name: 'File' }).click();
    await window.getByRole('menuitem', { name: 'Exit' }).click();

    await expect(window.getByTestId('status')).toHaveText('1 task running');
    expect(isAlive(pid)).toBe(true);
  });

  test('End all stops the tool and closes', async () => {
    const { app, window, pid } = await runningTool();
    await stubCloseAnswer(app, 1);
    const closed = new Promise((done) => app.process().once('exit', done));

    await window.getByRole('menuitem', { name: 'File' }).click();
    // The click closes the app, which can happen before Playwright hears the click has ended.
    await window
      .getByRole('menuitem', { name: 'Exit' })
      .click()
      .catch(() => undefined);

    await closed;
    await expect.poll(() => isAlive(pid)).toBe(false);
  });

  test('Leave open closes the app and the tool stays', async () => {
    const { app, window, pid } = await runningTool();
    await stubCloseAnswer(app, 0);
    const closed = new Promise((done) => app.process().once('exit', done));

    await window.getByRole('menuitem', { name: 'File' }).click();
    // The click closes the app, which can happen before Playwright hears the click has ended.
    await window
      .getByRole('menuitem', { name: 'Exit' })
      .click()
      .catch(() => undefined);

    await closed;
    await new Promise((done) => setTimeout(done, 500));
    expect(isAlive(pid)).toBe(true);
  });
});

test('the PTY runner works inside Electron', async () => {
  const resultFile = join(folder, 'pty.json');
  const electronPath = createRequire(resolve('apps/desktop/package.json'))('electron') as string;

  await promisify(execFile)(
    electronPath,
    [resolve('e2e/fixtures/pty-in-electron.mjs'), resultFile],
    { env: electronEnvironment(), timeout: 30_000 },
  );

  const report = JSON.parse(await readFile(resultFile, 'utf8')) as {
    result: unknown;
    output: string;
    electron?: string;
  };
  expect(report.electron).toBeDefined();
  expect(report.result).toMatchObject({ status: 'completed', exitCode: 0 });
  expect(report.output).toContain('ARGS ["one"]');
});

test('a tool without a form opens the form editor from its view, its menu and the palette', async () => {
  const program = join(folder, 'resize.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Resize Images', 'Images');
  const { window } = session;
  const formTab = window.getByRole('tab', { name: /^Form · Resize Images/ });
  const editor = window.getByTestId('form-editor');

  await expect(window.getByTestId('no-form')).toContainText('No form yet');
  await window.getByRole('button', { name: 'Create form…' }).click();
  await expect(formTab).toHaveAttribute('aria-selected', 'true');
  await expect(editor.getByLabel('Name')).toHaveValue('Resize Images');
  await expect(editor.getByLabel('Category')).toHaveValue('Images');
  await expect(editor).toContainText(join(folder, 'tool.yaml'));

  // A change marks the tab, and closing it asks first.
  await editor.getByLabel('Name').fill('Resize');
  await expect(window.getByRole('tab', { name: 'Form · Resize Images, unsaved' })).toBeVisible();
  await window.keyboard.press('Control+w');
  await expect(window.getByRole('dialog')).toContainText(
    'The form has changes that are not saved.',
  );
  await window.getByRole('button', { name: 'Discard' }).click();
  await expect(formTab).toHaveCount(0);

  await categoryButton(window, 'Images').click();
  await window
    .getByRole('complementary')
    .getByRole('button', { name: 'Resize Images' })
    .click({ button: 'right' });
  await window.getByRole('menuitem', { name: 'Create form…' }).click();
  await expect(formTab).toHaveAttribute('aria-selected', 'true');
  await expect(editor.getByLabel('Name')).toHaveValue('Resize Images');
  await window.keyboard.press('Control+w');
  await expect(formTab).toHaveCount(0);

  await window.keyboard.press('Control+k');
  await window.keyboard.type('create form');
  await expect(window.getByRole('option')).toHaveCount(1);
  await window.keyboard.press('Enter');
  await expect(formTab).toHaveAttribute('aria-selected', 'true');
});

test('the import review opens the form editor for each program ticked in its Form column', async () => {
  const source = join(folder, 'scripts');
  await mkdir(source);
  await writeFile(join(source, 'one.bat'), '@echo off\r\n');
  await writeFile(join(source, 'two.bat'), '@echo off\r\n');
  const session = await launchShell();
  await stubPicker(session.app, [source]);
  const { window } = session;

  await window.getByRole('button', { name: 'Import from folder' }).click();
  const review = window.getByTestId('import-review');
  await review.getByRole('checkbox', { name: 'Create a form for Two' }).check();
  await review.getByRole('button', { name: 'Import 2 tools' }).click();

  await expect(window.getByRole('tab', { name: 'Form · Two' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(window.getByTestId('form-editor').getByLabel('Name')).toHaveValue('Two');
  await expect(window.getByRole('tab', { name: /^Form · One/ })).toHaveCount(0);
});

test('Save writes the form beside the program, registers it and opens the tool with its form', async () => {
  const program = join(folder, 'resize.bat');
  await writeFile(program, '@echo off\r\n');
  const session = await launchShell();
  await addTool(session, program, 'Resize Images', 'Images');
  const { window } = session;
  const editor = window.getByTestId('form-editor');
  const formTab = window.getByRole('tab', { name: /^Form · / });
  const manifest = join(folder, 'tool.yaml');

  await window.getByRole('button', { name: 'Create form…' }).click();
  await editor.getByText('More: id, version and programs it leaves running').click();
  await expect(editor.getByLabel('Id', { exact: true })).toHaveAttribute('readonly', '');
  await editor.getByLabel('Name').fill('Resize');
  await editor.getByRole('button', { name: 'Save' }).click();

  // The editor closes and the tool's tab shows the form it now has.
  await expect(formTab).toHaveCount(0);
  await expect(window.getByRole('heading', { name: 'Resize', level: 1 })).toBeVisible();
  await expect(window.getByTestId('tool-notice')).toHaveText(
    `Saved ${manifest}. Resize now has a form.`,
  );
  await expect(window.getByRole('button', { name: 'Edit form…' })).toBeVisible();
  const text = await readFile(manifest, 'utf8');
  expect(text).toContain('name: Resize\n');
  expect(text).toContain('level: 1\n');
  expect(text).toContain('program: resize.bat\n');

  // A comment written by hand stays when the editor saves the file it opened.
  await writeFile(manifest, `# Kept by hand.\n${text}`);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  await expect(editor.getByLabel('Name')).toHaveValue('Resize');
  await editor.getByLabel('Description').fill('Makes images smaller.');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(formTab).toHaveCount(0);
  await expect(window.getByTestId('tool-notice')).toHaveText(
    `Saved ${manifest}. The form of Resize is updated.`,
  );
  await expect(window.getByText('Makes images smaller.')).toBeVisible();
  const edited = await readFile(manifest, 'utf8');
  expect(edited).toMatch(/^# Kept by hand\.\n/);
  expect(edited).toContain('description: Makes images smaller.\n');
});

test('a tool.yaml the editor did not open asks first: Cancel, Open that file or Replace', async () => {
  const other = join(folder, 'other');
  await mkdir(other);
  const crop = join(other, 'crop.bat');
  await writeFile(crop, '@echo off\r\n');
  const manifest = join(other, 'tool.yaml');
  const broken = '# Not a form yet.\nschemaVersion: 1\n';
  await writeFile(manifest, broken);
  const session = await launchShell();
  await addTool(session, crop, 'Crop');
  const { window } = session;
  const editor = window.getByTestId('form-editor');
  const dialog = window.getByRole('dialog', { name: 'Replace the existing tool.yaml?' });

  await window.getByRole('button', { name: 'Create form…' }).click();
  await editor.getByText('More: id, version and programs it leaves running').click();
  const id = await editor.getByLabel('Id', { exact: true }).inputValue();
  await editor.getByLabel('Description').fill('Cuts images.');

  // Cancel leaves the file and the draft as they were.
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toContainText(`${manifest} is already there`);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor.getByLabel('Description')).toHaveValue('Cuts images.');
  expect(await readFile(manifest, 'utf8')).toBe(broken);

  // A file that is not a form cannot be opened, and says why.
  await editor.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Open that file' }).click();
  await expect(editor.getByTestId('form-save-note')).toContainText(
    `${manifest} cannot be opened as a form`,
  );

  // This tool's form, written by hand, opens in place of the draft and keeps its comment.
  await writeFile(
    manifest,
    `# Written by hand.\nschemaVersion: 1\nid: ${id}\nname: Crop by hand\nversion: 1.0.0\nlevel: 1\nrun:\n  program: crop.bat\n`,
  );
  await editor.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Open that file' }).click();
  await expect(editor.getByLabel('Name')).toHaveValue('Crop by hand');
  await expect(editor.getByLabel('Description')).toHaveValue('');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(window.getByTestId('tool-notice')).toHaveText(
    `Saved ${manifest}. Crop by hand now has a form.`,
  );
  expect(await readFile(manifest, 'utf8')).toMatch(/^# Written by hand\.\n/);

  // Replace writes the form over a file that is someone else's.
  await writeFile(manifest, broken);
  await window.getByRole('button', { name: 'Edit form…' }).click();
  await editor.getByLabel('Name').fill('Crop');
  await editor.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(window.getByTestId('tool-notice')).toHaveText(
    `Saved ${manifest}. The form of Crop is updated.`,
  );
  const replaced = await readFile(manifest, 'utf8');
  expect(replaced).not.toContain('#');
  expect(replaced).toContain('name: Crop\n');
});

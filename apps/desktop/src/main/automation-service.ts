import {
  DefinitionError,
  checkAutomation,
  findVisibleTool,
  getAutomation,
  getProfile,
  latestBaseRun,
  planTest,
  readBaseRun,
  listAutomations,
  newAutomationId,
  readCallTree,
  readPathVariables,
  removeAutomation,
  saveAutomation,
  startAutomationRun,
} from '@bildora/core';
import type {
  AutomationAt,
  AutomationRun,
  AutomationRunOptions,
  AutomationRunView,
  BaseRun,
  CallTree,
  ManualAnswer,
  PathVariables,
  Profile,
  ManualRequest,
  RecordedToolRun,
  RegisteredTool,
  RunHistory,
  ToolRegistry,
} from '@bildora/core';
import {
  AUTOMATION_SCHEMA_VERSION,
  automationFileSchema,
  blockingProblems,
  problemsOfIssues,
} from '@bildora/protocol';
import type { Automation, AutomationInputDeclaration, AutomationProblem } from '@bildora/protocol';
import type {
  ReceivedAutomationDraft,
  AutomationListView,
  AutomationProblemView,
  AutomationView,
  ParameterView,
  ScheduleStatusView,
  TestPlanView,
} from '../shared/ipc-contract.js';
import { viewOfParameter } from '../shared/parameter-view.js';
import type { ServiceRunRequest } from './run-service.js';
import type { ScheduleService } from './schedule-service.js';

/** How often a run's state reaches the shell. A chatty tool must not flood the page. */
const SHELL_UPDATE_MS = 33;

export interface AutomationServiceOptions {
  readonly dataDir: string;
  readonly registry: ToolRegistry;
  readonly history: RunHistory;
  /** The Workspace the shell is in now. */
  readonly workspaceId: () => string;
  readonly startStep: (
    tool: RegisteredTool,
    workspaceId: string,
    request: ServiceRunRequest,
  ) => Promise<RecordedToolRun>;
  readonly onChange: (views: readonly AutomationRunView[]) => void;
  /** Keeps scheduled tasks in step, where this computer can schedule. */
  readonly schedules?: ScheduleService;
}

/** A test of a block of a saved automation. */
export interface TestRequest {
  readonly id: string;
  readonly kind: 'block' | 'from';
  readonly blockId: string;
  readonly round?: string | undefined;
}

/** The inputs of the automation a Run automation block calls. */
function inputsOfCalled(calls: CallTree, blockId: string): readonly AutomationInputDeclaration[] {
  const called = calls.calls.get(blockId)?.automation;
  const start = called?.blocks.find(({ type }) => type === 'start');
  return start?.type === 'start' ? (start.inputs ?? []) : [];
}

/** An input as the form a tool's parameters use shows it. */
function inputParameterView(input: AutomationInputDeclaration): ParameterView {
  return {
    name: input.name,
    label: input.label ?? input.name,
    type: input.type,
    required: input.required === true,
    delivery: 'argument',
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.default === undefined ? {} : { default: input.default }),
    ...(input.type === 'choice' ? { choices: input.choices } : {}),
    ...(input.type === 'path' && input.pick !== undefined ? { pick: input.pick } : {}),
    ...(input.type === 'path' && input.extensions !== undefined
      ? { extensions: input.extensions }
      : {}),
  };
}

interface ActiveAutomation {
  readonly run: AutomationRun;
  readonly workspaceId: string;
  readonly automationId: string;
  /** Who is waiting for a person, by block. Answering a block settles it. */
  readonly answers: Map<string, (answer: ManualAnswer) => void>;
}

/** What the canvas sent, as the file would hold it. Empty sections are left out of the file. */
function fileOf(draft: ReceivedAutomationDraft, id: string): unknown {
  const { name, description, blocks, connections, positions, notes, groups } = draft;
  return {
    schemaVersion: AUTOMATION_SCHEMA_VERSION,
    id,
    name,
    ...(description === undefined ? {} : { description }),
    blocks,
    connections,
    ...(positions === undefined || Object.keys(positions).length === 0 ? {} : { positions }),
    ...(notes === undefined || notes.length === 0 ? {} : { notes }),
    ...(groups === undefined || groups.length === 0 ? {} : { groups }),
  };
}

type Parsed =
  | { readonly ok: true; readonly automation: Automation }
  | { readonly ok: false; readonly problems: AutomationProblem[] };

function parseDraft(draft: ReceivedAutomationDraft, id: string): Parsed {
  const file = fileOf(draft, id);
  const result = automationFileSchema.safeParse(file);
  return result.success
    ? { ok: true, automation: result.data }
    : { ok: false, problems: problemsOfIssues(result.error.issues, file) };
}

/**
 * Automations of the Workspace the shell is in, and the runs going on in this session. Rules stay
 * in core. Each step goes through `RunService`, so consoles and the status bar work as for any run.
 */
export class AutomationService {
  private readonly options: AutomationServiceOptions;
  private readonly active = new Map<string, ActiveAutomation>();
  private readonly lastFinished = new Map<string, AutomationRunView>();
  private updateTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: AutomationServiceOptions) {
    this.options = options;
  }

  /** Every automation `automation` can call, read from the Workspace's files. */
  private callTree(automation: Automation, workspaceId: string): Promise<CallTree> {
    const { dataDir } = this.options;
    return readCallTree(automation, (id) => getAutomation(dataDir, workspaceId, id));
  }

  private async problemsOf(
    automation: Automation,
    workspaceId: string,
  ): Promise<readonly AutomationProblem[]> {
    const { registry } = this.options;
    const calls = await this.callTree(automation, workspaceId);
    return checkAutomation(automation, registry, workspaceId, calls);
  }

  private async viewOf(automation: Automation, workspaceId: string): Promise<AutomationView> {
    const { id, name, description, blocks, connections } = automation;
    return {
      id,
      name,
      ...(description === undefined ? {} : { description }),
      blocks,
      connections,
      positions: automation.positions ?? {},
      notes: automation.notes ?? [],
      groups: automation.groups ?? [],
      problems: await this.problemsOf(automation, workspaceId),
    };
  }

  async list(): Promise<AutomationListView> {
    const { dataDir, workspaceId } = this.options;
    const id = workspaceId();
    const { automations, problems } = await listAutomations(dataDir, id);
    return {
      automations: await Promise.all(automations.map((item) => this.viewOf(item, id))),
      problems,
    };
  }

  /**
   * Stores an automation, new when it has no id. Nothing here runs it. A flow being built is stored
   * with its problems, which keep it from running; only a draft no file could hold is refused.
   */
  async save(draft: ReceivedAutomationDraft): Promise<AutomationView> {
    const { dataDir, workspaceId } = this.options;
    const workspace = workspaceId();
    const { automations } = await listAutomations(dataDir, workspace);
    const taken = automations.map(({ id }) => id);
    const id = draft.id ?? newAutomationId(draft.name, taken);
    const parsed = parseDraft(draft, id);
    if (!parsed.ok) {
      throw new DefinitionError(
        'The automation is not valid',
        parsed.problems.map(({ message }) => ({ path: '', message })),
      );
    }
    const saved = await saveAutomation(dataDir, workspace, parsed.automation);
    // A task that cannot follow now says so in the Start block; the file is saved either way.
    await this.options.schedules?.apply(workspace, saved).catch(() => undefined);
    return this.viewOf(saved, workspace);
  }

  /** What keeps a draft from running, for the canvas. Nothing is stored. */
  async check(draft: ReceivedAutomationDraft): Promise<readonly AutomationProblemView[]> {
    const { workspaceId } = this.options;
    const parsed = parseDraft(draft, draft.id ?? 'draft');
    return parsed.ok ? await this.problemsOf(parsed.automation, workspaceId()) : parsed.problems;
  }

  async remove(id: string): Promise<void> {
    const { dataDir, history, workspaceId } = this.options;
    const workspace = workspaceId();
    if (this.isRunning(workspace, id)) {
      throw new Error('This automation is running');
    }
    await removeAutomation(dataDir, workspace, id, history);
    await this.options.schedules
      ?.forget({ workspaceId: workspace, automationId: id })
      .catch(() => undefined);
    this.lastFinished.delete(`${workspace}/${id}`);
    this.sendChanges();
  }

  private async scheduleTarget(
    id: string,
  ): Promise<{ schedules: ScheduleService; target: AutomationAt }> {
    const { dataDir, workspaceId, schedules } = this.options;
    if (schedules === undefined) throw new Error('This computer cannot schedule automations');
    const workspace = workspaceId();
    const automation = await getAutomation(dataDir, workspace, id);
    if (automation === undefined) throw new Error('This automation no longer exists');
    return { schedules, target: { workspaceId: workspace, automation } };
  }

  /** How an automation's schedule stands on this computer. */
  async scheduleStatus(id: string): Promise<ScheduleStatusView> {
    const { schedules, target } = await this.scheduleTarget(id);
    return schedules.status(target);
  }

  /** Turns an automation's schedule on or off for this computer, as saved in its file. */
  async setSchedule(
    id: string,
    choice: { readonly on: boolean; readonly signedOut?: boolean | undefined },
  ): Promise<ScheduleStatusView> {
    const { schedules, target } = await this.scheduleTarget(id);
    return schedules.set(target, choice);
  }

  /** Tells whether an automation is going on in this session. The CLI's runs are its own. */
  isRunning(workspaceId: string, id: string): boolean {
    return [...this.active.values()].some(
      (entry) => entry.workspaceId === workspaceId && entry.automationId === id,
    );
  }

  /**
   * Reads a saved automation of the active Workspace that is not running, with every automation it
   * can call, read once so that checking and running see the same files.
   */
  private async runnable(
    id: string,
  ): Promise<{ automation: Automation; calls: CallTree; workspace: string }> {
    const { dataDir, workspaceId } = this.options;
    const workspace = workspaceId();
    if (this.isRunning(workspace, id)) {
      throw new Error('This automation is already running');
    }
    const automation = await getAutomation(dataDir, workspace, id);
    if (automation === undefined) {
      throw new Error('This automation no longer exists');
    }
    return { automation, calls: await this.callTree(automation, workspace), workspace };
  }

  /** Throws the first problem that keeps an automation from running. */
  private async refuseBroken(
    automation: Automation,
    workspace: string,
    calls: CallTree,
  ): Promise<void> {
    const [problem] = blockingProblems(
      await checkAutomation(automation, this.options.registry, workspace, calls),
    );
    if (problem !== undefined) {
      throw new Error(
        problem.blockId === undefined
          ? problem.message
          : `Block "${problem.blockId}": ${problem.message}`,
      );
    }
  }

  /**
   * Starts an automation of the active Workspace, whatever the user switches to afterwards. Inputs
   * that do not fit its Start block throw before anything runs.
   */
  async start(
    id: string,
    inputs?: Readonly<Record<string, string | number | boolean>>,
  ): Promise<AutomationRunView> {
    const { automation, calls, workspace } = await this.runnable(id);
    await this.refuseBroken(automation, workspace, calls);
    return this.launch(automation, workspace, calls, { inputs });
  }

  /**
   * What a test of a block reads: the latest run of its automation, tests included, and the tools,
   * profiles and path variables its values are worked out with.
   */
  private async testContext(automation: Automation, workspace: string) {
    const { dataDir, registry, history } = this.options;
    const latest = latestBaseRun(history.listAutomationRuns(workspace, automation.id));
    const base: BaseRun | undefined =
      latest === undefined ? undefined : await readBaseRun(history, automation, latest);
    const tools = new Map<string, RegisteredTool>();
    const profiles = new Map<string, Profile>();
    for (const block of automation.blocks) {
      if (block.type !== 'run') continue;
      const tool = await findVisibleTool(registry, workspace, block.tool).catch(() => undefined);
      if (tool === undefined) continue;
      tools.set(block.id, tool);
      if (block.profile === undefined) continue;
      const profile = await getProfile(tool, block.profile).catch(() => undefined);
      if (profile !== undefined) profiles.set(block.id, profile);
    }
    const pathVariables: PathVariables =
      (await readPathVariables(dataDir).catch(() => undefined)) ?? new Map<string, string>();
    return { base, latest, tools, profiles, pathVariables };
  }

  private async plan(request: TestRequest) {
    const { dataDir } = this.options;
    const { automation, calls, workspace } = await this.runnable(request.id);
    const context = await this.testContext(automation, workspace);
    const plan = planTest(
      automation,
      context.base,
      {
        kind: request.kind,
        blockId: request.blockId,
        round: request.round,
        dataDir,
        workspaceId: workspace,
      },
      { ...context, calls },
    );
    return { automation, calls, workspace, context, plan };
  }

  /**
   * Whether a block of a saved automation can be tested now, and the fields Test block opens with.
   * Nothing runs.
   */
  async planTest(request: TestRequest): Promise<TestPlanView> {
    const { calls, context, plan, automation } = await this.plan(request);
    const block = automation.blocks.find(({ id }) => id === request.blockId);
    let declared: readonly ParameterView[] = [];
    if (block?.type === 'run') {
      const manifest = context.tools.get(block.id)?.manifest;
      declared = manifest?.level === 1 ? manifest.parameters.map(viewOfParameter) : [];
    } else if (block?.type === 'run-automation') {
      declared = inputsOfCalled(calls, block.id).map(inputParameterView);
    }
    const fields = plan.fields?.flatMap((field) => {
      const parameter = declared.find(({ name }) => name === field.name);
      if (parameter === undefined) return [];
      return [
        {
          parameter,
          ...(field.value === undefined ? {} : { value: field.value }),
          ...(field.missing === undefined ? {} : { missing: field.missing }),
        },
      ];
    });
    return {
      ...(plan.blocker === undefined ? {} : { blocker: plan.blocker }),
      ...(plan.round === undefined ? {} : { round: plan.round }),
      ...(context.latest === undefined ? {} : { baseStartedAt: context.latest.startedAt }),
      ...(fields === undefined ? {} : { fields }),
    };
  }

  /**
   * Tests a block of a saved automation on what its latest run left: the block alone, with values
   * typed over its own, or the block and everything after it. Real tools run.
   */
  async test(
    request: TestRequest & {
      readonly values?: Readonly<Record<string, string | number | boolean>> | undefined;
    },
  ): Promise<AutomationRunView> {
    const { automation, calls, workspace, context, plan } = await this.plan(request);
    await this.refuseBroken(automation, workspace, calls);
    if (plan.blocker !== undefined) {
      throw new Error(`This test cannot start: ${plan.blocker.code}`);
    }
    return this.launch(automation, workspace, calls, {
      test: {
        kind: request.kind,
        blockId: request.blockId,
        round: plan.round,
        base: context.base,
        values: request.kind === 'block' ? request.values : undefined,
      },
    });
  }

  /** Starts a run of an automation already read and checked, and follows it. */
  private async launch(
    automation: Automation,
    workspace: string,
    calls: CallTree,
    extra: Pick<AutomationRunOptions, 'inputs' | 'test'>,
  ): Promise<AutomationRunView> {
    const { dataDir, registry, history } = this.options;
    const pathVariables = await readPathVariables(dataDir).catch(() => undefined);
    const entry: ActiveAutomation = {
      workspaceId: workspace,
      automationId: automation.id,
      answers: new Map(),
      run: startAutomationRun({
        automation,
        workspaceId: workspace,
        trigger: 'app',
        ...extra,
        calls,
        startCalled: (called) => this.startCalled(called),
        dataDir,
        history,
        pathVariables,
        findTool: (toolId) => findVisibleTool(registry, workspace, toolId),
        startStep: (tool, request) => this.options.startStep(tool, workspace, request),
        // No step begins before `startAutomationRun` returns, so `entry` is there by then.
        askForAction: (request) => this.waitForAnswer(entry, request),
        onChange: () => {
          this.scheduleUpdate();
        },
      }),
    };
    const { run } = entry;
    this.follow(entry);
    return run.view();
  }

  /** Keeps a run in view while it goes on, and as its automation's latest once it ends. */
  private follow(entry: ActiveAutomation): void {
    const { run, workspaceId, automationId } = entry;
    this.active.set(run.runId, entry);
    void run.result.then(() => {
      this.active.delete(run.runId);
      this.lastFinished.set(`${workspaceId}/${automationId}`, run.view());
      this.sendChanges();
    });
    this.scheduleUpdate();
  }

  /**
   * Starts a run a Run automation block calls. It is followed like any other, so its tab shows it
   * live, and a person answers its manual blocks under its own run.
   */
  private startCalled(options: AutomationRunOptions): AutomationRun {
    const entry: ActiveAutomation = {
      workspaceId: options.workspaceId,
      automationId: options.automation.id,
      answers: new Map(),
      run: startAutomationRun({
        ...options,
        askForAction: (request) => this.waitForAnswer(entry, request),
        onChange: () => {
          this.scheduleUpdate();
        },
      }),
    };
    this.follow(entry);
    return entry.run;
  }

  private waitForAnswer(
    entry: ActiveAutomation,
    { stepId, signal }: ManualRequest,
  ): Promise<ManualAnswer> {
    return new Promise((resolve) => {
      const settle = (answer: ManualAnswer): void => {
        signal.removeEventListener('abort', onAbort);
        entry.answers.delete(stepId);
        resolve(answer);
      };
      const onAbort = (): void => {
        settle('cancelled');
      };
      signal.addEventListener('abort', onAbort);
      entry.answers.set(stepId, settle);
    });
  }

  /**
   * Answers a manual block a run is waiting on, if it still is. With no block named, it answers the
   * ones waiting now, because a list has only one.
   */
  confirm(runId: string, stepId?: string): void {
    const answers = this.active.get(runId)?.answers;
    if (answers === undefined) {
      return;
    }
    for (const [id, settle] of [...answers]) {
      if (stepId === undefined || stepId === id) {
        settle('confirmed');
      }
    }
  }

  cancel(runId: string): void {
    this.active.get(runId)?.run.cancel();
  }

  /** Ends every automation, and settles once all of them have reported. */
  async cancelAll(): Promise<void> {
    const running = [...this.active.values()].map(({ run }) => {
      run.cancel();
      return run.result;
    });
    await Promise.all(running);
  }

  private scheduleUpdate(): void {
    this.updateTimer ??= setTimeout(() => {
      this.updateTimer = undefined;
      this.sendChanges();
    }, SHELL_UPDATE_MS);
  }

  private sendChanges(): void {
    this.options.onChange(this.views());
  }

  views(): readonly AutomationRunView[] {
    const running = [...this.active.values()].map(({ run }) => run.view());
    return [...running, ...this.lastFinished.values()];
  }

  isWorkspaceBusy(workspaceId: string): boolean {
    return [...this.active.values()].some((entry) => entry.workspaceId === workspaceId);
  }

  get activeCount(): number {
    return this.active.size;
  }
}

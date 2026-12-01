import { z } from 'zod';
import {
  AUTOMATION_BLOCK_LIMIT,
  AUTOMATION_CONNECTION_LIMIT,
  AUTOMATION_GROUP_LIMIT,
  AUTOMATION_NOTE_LIMIT,
  PATH_EXTENSION_PATTERN,
  PATH_EXTENSIONS_MAX,
  PATH_PICKS,
} from '@bildora/protocol';
import type {
  ToolManifest,
  AutomationBlock,
  AutomationConnection,
  AutomationGroup,
  AutomationNote,
  AutomationPosition,
  AutomationProblemCode,
  AutomationProblemParams,
  ManifestProblemCode,
  PathPick,
  ToolCsvColumn,
  ToolKeyValueKey,
  ToolOutputField,
} from '@bildora/protocol';

/** Longest path Windows accepts. */
const PATH_MAX_LENGTH = 32_767;
const TEXT_MAX_LENGTH = 1024;
const DROPPED_PATHS_MAX = 1000;
const REGISTRATIONS_MAX = 1000;
/** A value can be a long token, so this is far over what a form normally holds. */
const VALUE_MAX_LENGTH = 64 * 1024;
const VALUES_MAX = 200;
const CONSOLE_INPUT_MAX_LENGTH = 64 * 1024;
const CONSOLE_COLUMNS_MAX = 1000;
const CONSOLE_ROWS_MAX = 500;
const HISTORY_RUN_LIMIT_MAX = 100_000;
const WORKSPACE_NAME_MAX_LENGTH = 80;
const PATH_VARIABLE_NAME_MAX_LENGTH = 64;
const FAVORITES_MAX = 1000;
const SCRIPT_ANSWERS_MAX = 1000;
const CATEGORIES_MAX = 1000;
const WORKSPACE_TABS_MAX = 100;
/** As many folded settings sections as core keeps. */
const FOLDED_SECTIONS_MAX = 64;
export const PANEL_WIDTH_MIN = 180;
export const PANEL_WIDTH_MAX = 480;
export const PANEL_WIDTH_DEFAULT = 248;
/** The sizes an automation tab's panels may take, as core keeps them, with their defaults. */
export const AUTOMATION_PANEL_SIZES = {
  libraryWidth: { min: 160, max: 400, default: 200 },
  settingsWidth: { min: 220, max: 560, default: 300 },
  lowerHeight: { min: 96, max: 600, default: 180 },
} as const;

const textSchema = z.string().max(TEXT_MAX_LENGTH);
const pathSchema = z.string().min(1).max(PATH_MAX_LENGTH);
/** A drive path, a network share or a POSIX path: a registered program has no folder to start from. */
const absolutePathSchema = pathSchema.regex(/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/);
const idSchema = z.string().min(1).max(128);
const parameterNameSchema = z.string().min(1).max(128);
const valuesSchema = z
  .record(parameterNameSchema, z.union([z.string().max(VALUE_MAX_LENGTH), z.number(), z.boolean()]))
  .refine((values) => Object.keys(values).length <= VALUES_MAX);
const secretsSchema = z
  .record(parameterNameSchema, z.string().max(VALUE_MAX_LENGTH).nullable())
  .refine((values) => Object.keys(values).length <= VALUES_MAX);
/** Where a tool goes: `workspace` is always the active one, which only main can name. */
const toolScopeSchema = z.enum(['global', 'workspace']);
const workspaceNameSchema = z.string().min(1).max(WORKSPACE_NAME_MAX_LENGTH);
const columnsSchema = z.int().min(1).max(CONSOLE_COLUMNS_MAX);
const rowsSchema = z.int().min(1).max(CONSOLE_ROWS_MAX);

const toolDetailsFields = {
  name: textSchema.min(1),
  category: textSchema.optional(),
  description: textSchema.optional(),
  interpreter: textSchema.optional(),
};

export const noInputSchema = z.undefined();
export const editCommandSchema = z.enum(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']);
export const pickFolderSchema = z.strictObject({ recursive: z.boolean() });
/** Whether Browse picks a file or a folder, and for a file which extensions it may have. */
export const pickPathSchema = z.strictObject({
  pick: z.enum(PATH_PICKS),
  extensions: z.array(z.string().regex(PATH_EXTENSION_PATTERN)).max(PATH_EXTENSIONS_MAX).optional(),
});

/** What Browse asks the user for. */
export type PathRequest = z.infer<typeof pickPathSchema>;

/** The formats a result can be filled from a sample file in. */
export const SAMPLE_FORMATS = ['json', 'csv', 'keyValue'] as const;
export const readSampleSchema = z.strictObject({ format: z.enum(SAMPLE_FORMATS) });
export type SampleFormat = (typeof SAMPLE_FORMATS)[number];

/** Most fields a form preview may hold, and the longest text one may hold. */
const PREVIEW_FIELDS_MAX = 500;
const PREVIEW_TEXT_MAX = 32_768;

/**
 * A form editor's draft, which may not be a valid manifest yet, and what its preview form holds.
 * Secrets never come here: the preview sends a stand-in for them.
 */
export const formPreviewSchema = z.strictObject({
  manifest: z.record(z.string(), z.unknown()),
  form: z
    .record(
      z.string().max(PREVIEW_TEXT_MAX),
      z.union([z.string().max(PREVIEW_TEXT_MAX), z.boolean()]),
    )
    .refine((form) => Object.keys(form).length <= PREVIEW_FIELDS_MAX),
});

/** A form editor's draft, checked as the manifest it would write. */
export const formProblemsSchema = z.strictObject({
  manifest: z.record(z.string(), z.unknown()),
});

/** The `tool.yaml` a form editor opened, as it read it, so that saving keeps its comments. */
const openedFormSchema = z.strictObject({
  path: z.string().min(1).max(PREVIEW_TEXT_MAX),
  text: z.string().max(1024 * 1024),
});
export type OpenedFormView = z.infer<typeof openedFormSchema>;

/** What a form editor starts from. */
export interface FormOpenView {
  readonly manifest: ToolManifest;
  /** The file beside the program, when the editor opened it rather than Bildora's copy. */
  readonly opened?: OpenedFormView;
}

/** A form editor's draft to save beside its program, and the file it opened, if any. */
export const formSaveSchema = z.strictObject({
  toolId: z.string().min(1).max(128),
  manifest: z.record(z.string(), z.unknown()),
  opened: openedFormSchema.optional(),
  /** Writes over a `tool.yaml` the editor did not open, once the person said Replace. */
  replace: z.boolean().optional(),
});
export type FormSaveInput = z.infer<typeof formSaveSchema>;

/**
 * What saving did: wrote the file, found one there the editor did not open, or found no folder
 * to put it in, because the program is a plain name or names a path variable with no value.
 */
export type FormSaveView =
  | { readonly status: 'saved'; readonly path: string; readonly text: string }
  | { readonly status: 'exists'; readonly path: string }
  | { readonly status: 'no-folder' };

/** A form editor asking to open the `tool.yaml` beside its draft's program instead. */
export const formOpenFileSchema = z.strictObject({
  toolId: z.string().min(1).max(128),
  manifest: z.record(z.string(), z.unknown()),
});
export type FormOpenFileInput = z.infer<typeof formOpenFileSchema>;

/**
 * That file as the editor's new start, or why it is not this tool's form: gone, not a valid
 * manifest (`detail` says why), a level 0 one, another tool's (`detail` is its id) or another
 * program's (`detail` is its file name).
 */
export type FormOpenFileView =
  | {
      readonly status: 'opened';
      readonly manifest: ToolManifest;
      readonly opened: OpenedFormView;
    }
  | {
      readonly status: 'refused';
      readonly refused: 'missing' | 'unreadable' | 'level-0' | 'other-tool' | 'other-program';
      readonly detail?: string;
    };

/** Something wrong in a form editor's draft, where it is and what it names. */
export interface FormProblemView {
  readonly code: ManifestProblemCode;
  readonly path: readonly (string | number)[];
  readonly params: Readonly<Record<string, string>>;
}

/** The file a draft would write, and the command line its form would start, once it is valid. */
export interface FormPreviewView {
  readonly text: string;
  readonly command?: {
    readonly commandLine: string;
    readonly environment: readonly (readonly [string, string])[];
  };
}

/** What a sample file suggests a result declares, each value with the type it seems to have. */
export type SampleItems =
  | { readonly format: 'json'; readonly fields: readonly ToolOutputField[] }
  | {
      readonly format: 'csv';
      readonly header: boolean;
      readonly columns: readonly ToolCsvColumn[];
    }
  | { readonly format: 'keyValue'; readonly keys: readonly ToolKeyValueKey[] };

/** A sample file the user chose: what it suggests, or what is wrong with it. */
export type SampleView = { readonly file: string } & (
  | { readonly items: SampleItems; readonly skipped: readonly string[] }
  | { readonly problem: string }
);
export const detectPathsSchema = z.strictObject({
  paths: z.array(pathSchema).min(1).max(DROPPED_PATHS_MAX),
});
export const registerToolsSchema = z.strictObject({
  programs: z
    .array(z.strictObject({ ...toolDetailsFields, program: absolutePathSchema }))
    .min(1)
    .max(REGISTRATIONS_MAX),
  scope: toolScopeSchema,
});
export const updateToolSchema = z.strictObject({
  id: idSchema,
  details: z.strictObject({ ...toolDetailsFields, program: pathSchema.optional() }),
});
export const setToolScopeSchema = z.strictObject({ id: idSchema, scope: toolScopeSchema });
export const categoryMenuSchema = z.strictObject({ category: textSchema.min(1) });
export const importManifestsSchema = z.strictObject({
  paths: z.array(absolutePathSchema).min(1).max(REGISTRATIONS_MAX),
  scope: toolScopeSchema,
});
export const toolIdSchema = z.strictObject({ id: idSchema });
export const runIdSchema = z.strictObject({ runId: idSchema });
export const startRunSchema = z.strictObject({
  id: idSchema,
  profileId: idSchema.optional(),
  values: valuesSchema.optional(),
  columns: columnsSchema.optional(),
  rows: rowsSchema.optional(),
  /** Types the tool's console script. Off, the person answers in the console. */
  answerWithScript: z.boolean().optional(),
});
export const automationIdSchema = z.strictObject({ id: idSchema });
/** Starts an automation, with values for the inputs its Start block declares. */
export const automationStartSchema = z.strictObject({
  id: idSchema,
  inputs: valuesSchema.optional(),
});
export const automationRunIdSchema = z.strictObject({ runId: idSchema });
/** Turns an automation's schedule on or off for this computer, or changes how it runs. */
export const automationScheduleSchema = z.strictObject({
  id: idSchema,
  on: z.boolean(),
  /** Runs with nobody signed in, which asks for administrator rights. */
  signedOut: z.boolean().optional(),
});
/** A test of one block, or a run from a block onward, on what the latest run left. */
export const automationTestPlanSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(['block', 'from']),
  blockId: idSchema,
  /** For a block inside loops, the round to test it in, as history names rounds. */
  round: z.string().min(1).max(500).optional(),
});
/** Starts a test, with values typed over the tested block's own. */
export const automationTestSchema = automationTestPlanSchema.extend({
  values: valuesSchema.optional(),
});
export const automationConfirmSchema = z.strictObject({
  runId: idSchema,
  /** The block to answer, when a run waits on several at once. */
  stepId: idSchema.optional(),
});
/** Blocks and the rest are checked in main by `automationSchema`, whose problems the canvas shows. */
export const automationDraftSchema = z.strictObject({
  id: idSchema.optional(),
  name: textSchema.min(1),
  description: textSchema.min(1).optional(),
  blocks: z.array(z.unknown()).max(AUTOMATION_BLOCK_LIMIT),
  connections: z.array(z.unknown()).max(AUTOMATION_CONNECTION_LIMIT),
  positions: z.record(idSchema, z.unknown()).optional(),
  notes: z.array(z.unknown()).max(AUTOMATION_NOTE_LIMIT).optional(),
  groups: z.array(z.unknown()).max(AUTOMATION_GROUP_LIMIT).optional(),
});
export const runInputSchema = z.strictObject({
  runId: idSchema,
  data: z.string().max(CONSOLE_INPUT_MAX_LENGTH),
});
export const runResizeSchema = z.strictObject({
  runId: idSchema,
  columns: columnsSchema,
  rows: rowsSchema,
});
export const saveProfileSchema = z.strictObject({
  toolId: idSchema,
  id: idSchema.optional(),
  name: textSchema.min(1),
  values: valuesSchema,
  secrets: secretsSchema.optional(),
});
export const removeProfileSchema = z.strictObject({ toolId: idSchema, id: idSchema });
export const historyListSchema = z.strictObject({
  toolId: idSchema.optional(),
  automationId: idSchema.optional(),
});
export const preferencesSchema = z.strictObject({
  historyRunLimit: z.int().min(1).max(HISTORY_RUN_LIMIT_MAX).optional(),
  warnBeforeTests: z.boolean().optional(),
});
export const workspaceIdSchema = z.strictObject({ id: idSchema });
export const createWorkspaceSchema = z.strictObject({ name: workspaceNameSchema });
export const renameWorkspaceSchema = z.strictObject({ id: idSchema, name: workspaceNameSchema });
function panelSizeSchema(panel: keyof typeof AUTOMATION_PANEL_SIZES) {
  const { min, max } = AUTOMATION_PANEL_SIZES[panel];
  return z.int().min(min).max(max).optional();
}
/** History has a single tab, so only tools and automations name an item. */
const workspaceTabSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['tool', 'automation']),
    id: idSchema,
    preview: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('history'), preview: z.boolean().optional() }),
]);
export const updateWorkspaceSchema = z.strictObject({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  favorites: z.array(idSchema).max(FAVORITES_MAX).optional(),
  layout: z
    .strictObject({
      categoryOrder: z.array(textSchema).max(CATEGORIES_MAX).optional(),
      panelWidth: z.int().min(PANEL_WIDTH_MIN).max(PANEL_WIDTH_MAX).optional(),
      openCategory: textSchema.nullable().optional(),
      tabs: z.array(workspaceTabSchema).max(WORKSPACE_TABS_MAX).optional(),
      activeTab: textSchema.nullable().optional(),
      historyFilter: idSchema.nullable().optional(),
      historyAutomation: idSchema.nullable().optional(),
      scriptAnswers: z.array(idSchema).max(SCRIPT_ANSWERS_MAX).optional(),
      automationPanels: z
        .strictObject({
          libraryWidth: panelSizeSchema('libraryWidth'),
          settingsWidth: panelSizeSchema('settingsWidth'),
          lowerHeight: panelSizeSchema('lowerHeight'),
          libraryCollapsed: z.boolean().optional(),
          settingsCollapsed: z.boolean().optional(),
          lowerCollapsed: z.boolean().optional(),
          foldedSections: z
            .array(z.string().max(65))
            .max(FOLDED_SECTIONS_MAX)
            .readonly()
            .optional(),
        })
        .nullable()
        .optional(),
      automationCanvas: z
        .strictObject({
          snapToGrid: z.boolean().optional(),
          rightAngles: z.boolean().optional(),
          hideGrid: z.boolean().optional(),
          hideNavigator: z.boolean().optional(),
        })
        .nullable()
        .optional(),
    })
    .optional(),
});
export const pathVariableSchema = z.strictObject({
  name: z.string().min(1).max(PATH_VARIABLE_NAME_MAX_LENGTH),
  value: absolutePathSchema,
});
export const pathVariableNameSchema = z.strictObject({
  name: z.string().min(1).max(PATH_VARIABLE_NAME_MAX_LENGTH),
});

export type EditCommand = z.infer<typeof editCommandSchema>;
export type RegisterTools = z.infer<typeof registerToolsSchema>;
export type ToolDetailsInput = z.infer<typeof updateToolSchema>['details'];
export type ShellPreferencesChange = z.infer<typeof preferencesSchema>;
export type ShellTheme = 'system' | 'light' | 'dark';
export type ToolScopeChoice = z.infer<typeof toolScopeSchema>;
export type WorkspaceUpdate = z.infer<typeof updateWorkspaceSchema>;
export type LayoutUpdate = NonNullable<WorkspaceUpdate['layout']>;
export type StartRunInput = z.infer<typeof startRunSchema>;
export type RunRequest = Omit<StartRunInput, 'id'>;
export type SaveProfileInput = z.infer<typeof saveProfileSchema>;
/** A draft as main receives it, before `automationFileSchema` reads its contents. */
export type ReceivedAutomationDraft = z.infer<typeof automationDraftSchema>;
/** What the canvas edits, in the terms of the automation file. */
export interface AutomationDraft {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly blocks: readonly AutomationBlock[];
  readonly connections: readonly AutomationConnection[];
  readonly positions?: Readonly<Record<string, AutomationPosition>>;
  readonly notes?: readonly AutomationNote[];
  readonly groups?: readonly AutomationGroup[];
}

export interface ShellPreferences {
  readonly historyRunLimit: number;
  /** Whether testing a block warns first that real tools will run. */
  readonly warnBeforeTests: boolean;
}

export interface WorkspaceLayoutView {
  /** Category keys in rail order. */
  readonly categoryOrder: readonly string[];
  readonly panelWidth?: number;
  readonly openCategory?: string;
  /** Work area tabs in the order shown. */
  readonly tabs: readonly WorkspaceTabView[];
  /** The key of the active tab: `tool:<id>`, `automation:<id>` or `history`. */
  readonly activeTab?: string;
  /** The tool id the History tab is filtered by. */
  readonly historyFilter?: string;
  /** The automation id the History tab is filtered by, when no tool is. */
  readonly historyAutomation?: string;
  /** Ids of the tools whose form answers their console script. */
  readonly scriptAnswers?: readonly string[];
  /** How the panels around the automation canvas were left, shared by every automation tab. */
  readonly automationPanels?: AutomationPanelsView;
  /** Options of the automation canvas, shared by every automation tab. */
  readonly automationCanvas?: AutomationCanvasView;
}

export interface AutomationCanvasView {
  /** Blocks land on the background's grid when moved, dropped or pasted. */
  readonly snapToGrid?: boolean;
  /** Connections are drawn with straight lines and right angles instead of curves. */
  readonly rightAngles?: boolean;
  /** The background's dots are not drawn. */
  readonly hideGrid?: boolean;
  /** The overview of the whole flow, in the corner, is not drawn. */
  readonly hideNavigator?: boolean;
}

export interface AutomationPanelsView {
  readonly libraryWidth?: number;
  readonly settingsWidth?: number;
  readonly lowerHeight?: number;
  readonly libraryCollapsed?: boolean;
  readonly settingsCollapsed?: boolean;
  readonly lowerCollapsed?: boolean;
  /** Sections of the settings panel folded shut, such as `run.failure`. */
  readonly foldedSections?: readonly string[];
}

export interface WorkspaceTabView {
  readonly kind: 'tool' | 'automation' | 'history';
  // Spelled to accept what the update schema gives, so a stored layout can be read straight back.
  readonly id?: string | undefined;
  readonly preview?: boolean | undefined;
}

export interface WorkspaceView {
  readonly id: string;
  readonly name: string;
  readonly theme: ShellTheme;
  /** Tool ids. Some may have no tool now, which leaves them out of what is shown. */
  readonly favorites: readonly string[];
  readonly layout: WorkspaceLayoutView;
}

export interface WorkspaceListView {
  readonly activeId: string;
  readonly workspaces: readonly WorkspaceView[];
  readonly problems: readonly { readonly folder: string; readonly message: string }[];
}

export interface PathVariableView {
  readonly name: string;
  readonly value: string;
}

export interface ShellInfo {
  readonly version: string;
  /** Why past runs are not being kept, when the history file could not be opened. */
  readonly historyProblem?: string;
}

export type ToolRuntime =
  | { readonly status: 'ready' }
  | { readonly status: 'missing-variable'; readonly variable: string }
  | { readonly status: 'missing-program'; readonly program: string }
  | { readonly status: 'missing-interpreter'; readonly interpreter: string };

export type ParameterType = 'string' | 'path' | 'integer' | 'number' | 'boolean' | 'choice';

/** A declared parameter, as much as a form needs to know. */
export interface ParameterView {
  readonly name: string;
  readonly label: string;
  readonly type: ParameterType;
  readonly required: boolean;
  readonly description?: string;
  readonly default?: string | number | boolean;
  readonly choices?: readonly string[];
  /** For a path, whether Browse picks a file or a folder. A file when left out. */
  readonly pick?: PathPick;
  /** For a file, the extensions Browse lets the user choose. Any when left out. */
  readonly extensions?: readonly string[];
  readonly secret?: boolean;
  /** Set when the tool keeps the value from later blocks, which cannot link to it. */
  readonly offer?: false;
  /** How the value reaches the tool, which matters for a secret. */
  readonly delivery: 'argument' | 'environment' | 'script';
}

/**
 * A declared output: a path, a parameter's value, a file with typed values (JSON, CSV or
 * `key=value`), or values the tool prints in its console.
 */
export interface OutputView {
  readonly name: string;
  readonly description?: string;
  /**
   * What the output itself holds: a path, or text for a parameter that is not a path. Absent for
   * values read from the console, which only offer each value.
   */
  readonly type?: 'path' | 'text';
  /** Set when the output's path names a folder. */
  readonly pick?: 'folder';
  /** The JSON fields, CSV columns (each a list), keys or console values. */
  readonly fields?: readonly OutputFieldView[];
  /**
   * Set for a CSV output, which a For can go through: its columns with the type of one value each,
   * as a round's row holds them. Its fields hold the same columns as lists.
   */
  readonly columns?: readonly OutputFieldView[];
}

export interface OutputFieldView {
  readonly name: string;
  readonly type: 'string' | 'path' | 'integer' | 'number' | 'boolean' | 'list';
  readonly description?: string;
  /** Kept from history and from other blocks. */
  readonly secret?: true;
}

export interface ToolView {
  /** Unique across scopes, unlike the id, which names a tool only inside a Workspace. */
  readonly key: string;
  readonly id: string;
  readonly scope: ToolScopeChoice;
  readonly name: string;
  readonly level: 0 | 1;
  readonly category?: string;
  readonly description?: string;
  readonly interpreter?: string;
  readonly program: string;
  /** Absent for level 0 tools, which have none. */
  readonly parameters?: readonly ParameterView[];
  /** Names of declared outputs, which automation steps can refer to. */
  readonly outputs?: readonly string[];
  /** The same outputs with what they hold, which values and rules that read them need. */
  readonly outputDetails?: readonly OutputView[];
  /** Present when the tool declares a console script, which its form can choose to answer. */
  readonly hasScript?: true;
  readonly permissions: readonly string[];
  readonly runtime: ToolRuntime;
}

export interface ToolGroupView {
  /** Absent for the tools with no category, shown as Uncategorized. */
  readonly category?: string;
  /** Data URL of the image the user chose. Absent means the default logo. */
  readonly logo?: string;
  readonly tools: readonly ToolView[];
}

export interface ToolProblemView {
  readonly folder: string;
  readonly scope: ToolScopeChoice;
  readonly message: string;
}

export interface ToolCatalog {
  readonly groups: readonly ToolGroupView[];
  readonly problems: readonly ToolProblemView[];
}

export interface ProposalView {
  readonly path: string;
  readonly name: string;
  readonly category?: string;
  readonly interpreter?: string;
  readonly alreadyRegistered: boolean;
}

export interface ManifestProposalView {
  readonly path: string;
  readonly id: string;
  readonly name: string;
  readonly category?: string;
  readonly permissions: readonly string[];
  readonly alreadyRegistered: boolean;
}

export interface DetectionView {
  readonly proposals: readonly ProposalView[];
  readonly manifests: readonly ManifestProposalView[];
  readonly refused: readonly { readonly path: string; readonly reason: string }[];
  readonly skipped: readonly string[];
  readonly truncated: boolean;
}

export interface RegistrationView {
  readonly registeredIds: readonly string[];
  readonly failures: readonly { readonly program: string; readonly message: string }[];
}

export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export type RunFailureCode =
  | 'invalid-parameters'
  | 'program-not-found'
  | 'interpreter-not-found'
  | 'unsupported'
  | 'launcher'
  | 'credentials'
  | 'path-variable'
  | 'stdin-timeout'
  | 'exit-code';

export interface RunView {
  readonly runId: string;
  readonly toolId: string;
  /** Matches `ToolView.key`, so a run shows only on the tool it belongs to. */
  readonly toolKey: string;
  readonly status: RunStatus;
  readonly durationMs?: number;
  readonly exitCode?: number;
  readonly failure?: { readonly kind: RunFailureCode; readonly message: string };
  readonly progress?: { readonly percent?: number; readonly message?: string };
}

/** A piece of a run's console. A higher sequence came later. */
export interface RunOutputView {
  readonly runId: string;
  readonly data: string;
  readonly sequence: number;
}

export interface ProfileView {
  readonly id: string;
  readonly name: string;
  readonly values: Readonly<Record<string, string | number | boolean>>;
  /** Parameters with a saved secret. Saved values never leave the main process. */
  readonly secrets: readonly string[];
}

export type HistoryStatus = Exclude<RunStatus, 'running'> | 'running' | 'interrupted';

export interface HistorySummaryView {
  readonly runId: string;
  readonly toolId: string;
  readonly toolName: string;
  readonly level: number;
  readonly startedAt: number;
  readonly status: HistoryStatus;
  readonly exitCode?: number;
  readonly durationMs?: number;
  readonly failure?: { readonly kind: string; readonly message: string };
  /**
   * Set when the run was a step of an automation. `id` and `name` are left out once the record of
   * that automation run has gone, because the automation was deleted or the run was pruned.
   */
  readonly automation?: {
    readonly runId: string;
    readonly id?: string;
    /** The name it had when it ran. */
    readonly name?: string;
  };
}

/** Something that keeps an automation from running, worded by the shell from its code. */
export interface AutomationProblemView {
  readonly code: AutomationProblemCode;
  readonly params: AutomationProblemParams;
  /** Set on a warning, which lets the automation run. */
  readonly severity?: 'warning';
  /** Left out when the problem is with the automation as a whole. */
  readonly blockId?: string;
  /** The problem in English, as the CLI words it. */
  readonly message: string;
}

export interface AutomationView extends Required<Omit<AutomationDraft, 'id' | 'description'>> {
  readonly id: string;
  readonly description?: string;
  /** What is wrong with it now. With no problems but warnings, it can run. */
  readonly problems: readonly AutomationProblemView[];
}

export interface AutomationListView {
  readonly automations: readonly AutomationView[];
  /** Files that could not be read. They never hide the healthy ones. */
  readonly problems: readonly { readonly file: string; readonly message: string }[];
}

export type StepStateView =
  'idle' | 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped' | 'disabled';

export interface StepRunView {
  readonly id: string;
  /**
   * The round of a block inside a loop, as `<loop>:<index>` with the loops around it first, such as
   * `For1:3/While1:2`. Left out outside loops.
   */
  readonly round?: string;
  /** The kind of block, as in the file. */
  readonly type?: string;
  readonly state: StepStateView;
  /** When the run reached it, in milliseconds since the epoch. */
  readonly startedAt?: number;
  readonly toolRunId?: string;
  /** The tool run of every attempt, in order. */
  readonly toolRunIds?: readonly string[];
  readonly attempt?: number;
  readonly durationMs?: number;
  readonly failure?: { readonly kind: string; readonly message: string };
  readonly progress?: { readonly percent?: number; readonly message?: string };
  /** Set while a manual step waits for someone. */
  readonly message?: string;
  /** When a timed wait ends, in milliseconds since the epoch. */
  readonly resumesAt?: number;
  /** What the block's tool received in its latest try. */
  readonly values?: readonly StepValueView[];
  /** What the block left for later blocks, JSON fields as `<output>.<field>`. */
  readonly outputs?: readonly StepOutputView[];
  /** Some values were shortened, or left out, to keep the record small. */
  readonly truncated?: true;
  /** For a loop, how many rounds it has run. */
  readonly rounds?: number;
  /** For a Run automation block, the run it started. */
  readonly calledRunId?: string;
  /** In a test, the block kept what the run it reused left, and did not run again. */
  readonly reused?: true;
  /** For an If or a Switch, the output it took. */
  readonly took?: string;
}

/** What a test ran: one block, or a block and everything after it. */
export interface RunTestView {
  readonly kind: 'block' | 'from';
  readonly blockId: string;
  readonly round?: string;
  /** The run whose values it reused. A test with none used only typed values. */
  readonly baseRunId?: string;
}

/** The Run automation block, and its round, that started a run. */
export interface RunCallerView {
  readonly runId: string;
  readonly blockId: string;
  readonly round?: string;
}

/** A value a block's tool received. A secret shows only that it was set. */
export interface StepValueView {
  readonly name: string;
  readonly label: string;
  readonly value?: string | number | boolean;
  readonly secret?: true;
  /** The link or expression it was worked out from, as written after `=`. */
  readonly from?: string;
}

/** A value a block left. A secret field shows only that it was there. */
export interface StepOutputView {
  readonly name: string;
  readonly value?: string | number | boolean | readonly string[];
  readonly secret?: true;
}

/** An automation run this session knows about, going on or the latest finished one. */
export interface AutomationRunStateView {
  readonly runId: string;
  readonly workspaceId: string;
  readonly automationId: string;
  readonly automationName: string;
  readonly status: 'running' | 'completed' | 'failed' | 'cancelled';
  readonly steps: readonly StepRunView[];
  /** Connections the run went along, in order. */
  readonly paths: readonly TakenPathView[];
  /** Set when a Run automation block of another run started this one. */
  readonly caller?: RunCallerView;
  /** Set for a test from the canvas. */
  readonly test?: RunTestView;
}

export interface TakenPathView {
  readonly from: string;
  readonly output: string;
  readonly to: string;
  /** The round it was followed in, for a connection inside a loop. */
  readonly round?: string;
}

/** A past run of an automation, from the app or from the CLI. */
export interface AutomationRunRecordView {
  readonly runId: string;
  readonly trigger: 'app' | 'cli' | 'schedule';
  readonly startedAt: number;
  readonly status: HistoryStatus;
  readonly durationMs?: number;
  readonly failure?: {
    readonly stepId: string;
    readonly round?: string;
    readonly kind: string;
    readonly message: string;
  };
  /** Runs recorded before blocks have no paths. */
  readonly format: 'steps' | 'blocks';
  readonly steps: readonly StepRunView[];
  readonly paths: readonly TakenPathView[];
  /** Set when a Run automation block of another run started this one. */
  readonly caller?: RunCallerView;
  /** Set for a test from the canvas. */
  readonly test?: RunTestView;
}

/** One row of Run history: a tool run, or an automation run standing for the tool runs it made. */
export type HistoryEntryView =
  | ({ readonly kind: 'tool' } & HistorySummaryView)
  | ({
      readonly kind: 'automation';
      readonly automationId: string;
      /** The name it had when it ran. */
      readonly automationName: string;
    } & AutomationRunRecordView);

/** An automation run in Run history, with the tool runs it made, every retry included. */
export interface HistoryAutomationRunView {
  readonly run: Extract<HistoryEntryView, { kind: 'automation' }>;
  /** In the order they started. */
  readonly toolRuns: readonly HistorySummaryView[];
}

export interface HistoryRecordView extends HistorySummaryView {
  readonly parameters: readonly {
    readonly name: string;
    readonly label: string;
    readonly value?: string | number | boolean;
    readonly secret?: true;
  }[];
  readonly output: string;
  readonly outputTruncated: boolean;
}

/** How an automation's schedule stands on this computer. */
export type ScheduleKind = 'off' | 'blocked' | 'on' | 'missing' | 'changed' | 'outdated';

export interface ScheduleStatusView {
  readonly kind: ScheduleKind;
  /** Why a schedule that is on cannot run. */
  readonly blocker?: 'not-scheduled' | 'input-without-default' | 'past';
  /** Whether it runs with nobody signed in, as chosen for this computer. */
  readonly signedOut: boolean;
  readonly nextRun?: string;
  readonly lastRun?: string;
  /** The exit code of the last run, which `bildora run` documents. */
  readonly lastResult?: number;
  readonly running: boolean;
}

/** A test of a block of a saved automation. */
export interface TestRequestView {
  readonly id: string;
  readonly kind: 'block' | 'from';
  readonly blockId: string;
  readonly round?: string;
}

/** Why a test cannot start. `block` names the block whose value the latest run lacks. */
export type TestBlockerView =
  | { readonly code: 'not-testable' | 'start' | 'inside-loop' | 'inside-branch' | 'no-run' }
  | { readonly code: 'round-gone'; readonly round: string }
  | {
      readonly code: 'value-missing';
      readonly block: string;
      readonly why: 'not-run' | 'failed' | 'absent' | 'secret' | 'shortened' | 'no-output';
    };

/** A field of a tested block, with the value the latest run gives it. */
export interface TestFieldView {
  readonly parameter: ParameterView;
  readonly value?: string | number | boolean;
  /** Why the latest run gives no value, for a field the block links to another. */
  readonly missing?: string;
}

/** Whether a block can be tested now, and what Test block opens with. */
export interface TestPlanView {
  readonly blocker?: TestBlockerView;
  /** The round a block inside loops is tested in. */
  readonly round?: string;
  /** When the run a test reuses started, in milliseconds since the epoch. */
  readonly baseStartedAt?: number;
  readonly fields?: readonly TestFieldView[];
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { History, Pencil, Search, Workflow, X } from 'lucide-react';
import { blockingProblems } from '@bildora/protocol';
import { t } from '../shared/i18n/translate.js';
import type { MessageKey } from '../shared/i18n/translate.js';
import type {
  AutomationDraft,
  AutomationListView,
  AutomationView,
  AutomationCanvasView,
  AutomationPanelsView,
  AutomationRunStateView,
  DetectionView,
  LayoutUpdate,
  ProposalView,
  RegisterTools,
  RegistrationView,
  RunRequest,
  RunView,
  ShellPreferences,
  ShellTheme,
  ToolCatalog,
  ToolScopeChoice,
  ToolView,
  WorkspaceLayoutView,
  WorkspaceListView,
  WorkspaceUpdate,
  WorkspaceView,
} from '../shared/ipc-contract.js';
import { PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from '../shared/ipc-contract.js';
import { AutomationTab } from './automations/AutomationTab.js';
import { documentOf, draftOf } from './automations/canvas/flow-document.js';
import { affectedCallers, renamedCallerBlocks } from './automations/canvas/caller-rename.js';
import type { CalledRename } from './automations/canvas/caller-rename.js';
import {
  commandItem,
  optionsEntries,
  scaleEntries,
  selectionEntries,
  toggleDisabledItem,
} from './automations/canvas/canvas-commands.js';
import type { CanvasCommand, CanvasCommands } from './automations/canvas/canvas-commands.js';
import { AutomationsPanel } from './automations/AutomationsPanel.js';
import { inputsOfFlow } from './automations/canvas/values.js';
import { RunInputsDialog } from './automations/RunInputsDialog.js';
import { LIBRARY_DRAG_TYPE } from './automations/canvas/Canvas.js';
import { HistoryView } from './history/HistoryView.js';
import type { HistoryFilter } from './history/HistoryView.js';
import { ImportReview } from './import/ImportReview.js';
import { formsToOpen } from './import/forms-to-open.js';
import { FormEditor } from './form-editor/FormEditor.js';
import { CommandPalette } from './palette/CommandPalette.js';
import type { Command } from './palette/CommandPalette.js';
import { SettingsView, THEME_LABELS } from './settings/SettingsView.js';
import { BildoraMark } from './shell/BildoraMark.js';
import {
  AUTOMATIONS_PANEL,
  CategoryRail,
  HISTORY_OWNER,
  TOOL_PANEL_ID,
} from './shell/CategoryRail.js';
import type { RailDialog } from './shell/CategoryRail.js';
import { Dialog } from './shell/Dialog.js';
import { MenuBar } from './shell/MenuBar.js';
import type { Menu } from './shell/MenuBar.js';
import { LayoutToggles } from './shell/LayoutToggles.js';
import type { LayoutPanel, PanelSide } from './shell/LayoutToggles.js';
import { PanelResizer } from './shell/PanelResizer.js';
import { ProgramIcon } from './shell/ProgramIcon.js';
import { RunStateBadge, RunStateIcon, runStateLabel } from './shell/RunStateBadge.js';
import { StartScreen } from './tabs/StartScreen.js';
import { TabBar, tabId, tabPanelId } from './tabs/TabBar.js';
import type { TabAction, TabView } from './tabs/TabBar.js';
import {
  HISTORY_TAB,
  NO_TABS,
  activate,
  activeTab,
  close,
  fromLayout,
  keysToClose,
  move,
  open,
  openDraft,
  openForm,
  pin,
  prune,
  rename,
  step,
  tabKey,
  toLayout,
} from './tabs/tabs.js';
import type { Tab, TabRef, TabState } from './tabs/tabs.js';
import { ToolDetails } from './tools/ToolDetails.js';
import { ToolMenu } from './tools/ToolMenu.js';
import type { ToolMenuAction } from './tools/ToolMenu.js';
import { ToolForm } from './tools/ToolForm.js';
import { ToolRunner } from './tools/ToolRunner.js';
import { Welcome } from './tools/Welcome.js';
import { groupKey, groupLabel, placeCategory, toggleCategory } from './tools/category-rail.js';
import { countRunning, summarizeRuns } from './tools/run-state.js';
import type { ToolState } from './tools/run-state.js';
import { WorkspaceNameDialog } from './workspaces/WorkspaceNameDialog.js';
import { WorkspacesView } from './workspaces/WorkspacesView.js';

const api = window.bildora;
const EMPTY_CATALOG: ToolCatalog = { groups: [], problems: [] };

const EMPTY_RECENT: readonly string[] = [];
const NO_WORKSPACES: WorkspaceListView = { activeId: '', workspaces: [], problems: [] };
const NO_AUTOMATIONS: AutomationListView = { automations: [], problems: [] };
const NO_KEYS: ReadonlySet<string> = new Set();

type Modal =
  | { readonly kind: 'palette' }
  | { readonly kind: 'about' }
  | { readonly kind: 'add'; readonly proposal: ProposalView }
  | { readonly kind: 'edit'; readonly tool: ToolView }
  | { readonly kind: 'remove'; readonly tool: ToolView }
  | { readonly kind: 'move'; readonly tool: ToolView }
  | { readonly kind: 'create-workspace' }
  | { readonly kind: 'review'; readonly detection: DetectionView }
  | { readonly kind: 'remove-automation'; readonly automation: AutomationView }
  | { readonly kind: RailDialog };

/** Why closing a tab has to ask first. */
type CloseQuestion = 'running' | 'unsaved';

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // Electron wraps what a handler throws with the name of the channel and of the error's class,
  // neither of which means anything to the person reading it.
  return text.replace(/^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/, '');
}

const NO_PANELS: AutomationPanelsView = {};

const NO_CANVAS_OPTIONS: AutomationCanvasView = {};

function layoutOf(list: WorkspaceListView): WorkspaceLayoutView | undefined {
  return list.workspaces.find(({ id }) => id === list.activeId)?.layout;
}

/** The History filter a Workspace stored. A tool wins, as only one is ever stored. */
function historyFilterOf(layout: WorkspaceLayoutView | undefined): HistoryFilter {
  if (layout?.historyFilter !== undefined) return { toolId: layout.historyFilter };
  if (layout?.historyAutomation !== undefined) return { automationId: layout.historyAutomation };
  return {};
}

function historyLayout(filter: HistoryFilter): LayoutUpdate {
  return {
    historyFilter: filter.toolId ?? null,
    historyAutomation: filter.automationId ?? null,
  };
}

export function App() {
  const [catalog, setCatalog] = useState(EMPTY_CATALOG);
  const [loaded, setLoaded] = useState(false);
  const [runs, setRuns] = useState<readonly RunView[]>([]);
  const [automations, setAutomations] = useState(NO_AUTOMATIONS);
  const [automationsLoaded, setAutomationsLoaded] = useState(false);
  /** The automation whose inputs the palette's Run is asking for. */
  const [askingInputs, setAskingInputs] = useState<string | undefined>();
  const inputsAutomation =
    askingInputs === undefined
      ? undefined
      : automations.automations.find((item) => item.id === askingInputs);
  const [automationRuns, setAutomationRuns] = useState<readonly AutomationRunStateView[]>([]);
  const [version, setVersion] = useState('');
  const [workspaces, setWorkspaces] = useState(NO_WORKSPACES);
  const [panelWidth, setPanelWidth] = useState(PANEL_WIDTH_DEFAULT);
  const [automationPanels, setAutomationPanels] = useState<AutomationPanelsView>(NO_PANELS);
  const [canvasOptions, setCanvasOptions] = useState<AutomationCanvasView>(NO_CANVAS_OPTIONS);
  /** The commands of the automation tab on view, which the menus act on; none for other tabs. */
  const [canvasCommands, setCanvasCommands] = useState<CanvasCommands | undefined>(undefined);
  /** The automation whose name the sidebar asked to change, and how many times it was asked. */
  const [renaming, setRenaming] = useState<{ id: string; count: number } | undefined>(undefined);
  const [historyRunLimit, setHistoryRunLimit] = useState(200);
  const [warnBeforeTests, setWarnBeforeTests] = useState(true);
  const [recent, setRecent] = useState(EMPTY_RECENT);
  const [tabs, setTabs] = useState<TabState>(NO_TABS);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>({});
  /** The run Run history should select, as an automation's Past runs ask. */
  const [historyRun, setHistoryRun] = useState<
    { readonly runId: string; readonly count: number } | undefined
  >();
  /** Asks an automation tab to show one of its past runs; `count` repeats the same request. */
  const [runShown, setRunShown] = useState<
    { id: string; runId: string; count: number } | undefined
  >(undefined);
  /** The latest rename that open automation tabs follow in the automations they call. */
  const [callerRename, setCallerRename] = useState<
    { readonly rename: CalledRename; readonly count: number } | undefined
  >(undefined);
  /** Tabs whose automation has edits that are not saved. */
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(NO_KEYS);
  /** Tabs waiting to close, the first of which is asking the user. */
  const [closing, setClosing] = useState<readonly string[]>([]);
  const [openCategory, setOpenCategory] = useState<string | undefined>(undefined);
  /** The panel last open beside the rail, which the side panel button opens again. */
  const [lastCategory, setLastCategory] = useState<string | undefined>(undefined);
  if (openCategory !== undefined && openCategory !== lastCategory) setLastCategory(openCategory);
  const [modal, setModal] = useState<Modal | undefined>(undefined);
  /** A tool row's right-click menu, with the row that gets focus back when it closes. */
  const [toolMenu, setToolMenu] = useState<
    | { readonly tool: ToolView; readonly x: number; readonly y: number; readonly row: HTMLElement }
    | undefined
  >(undefined);
  const [banner, setBanner] = useState<string | undefined>(undefined);
  /** The tool whose form the editor just saved, and what its tab says about it until it runs. */
  const [savedForm, setSavedForm] = useState<{ readonly toolId: string; readonly text: string }>();
  const [dropping, setDropping] = useState(false);
  /** Grows with each switch, so that an answer about the previous Workspace can be told apart. */
  const generation = useRef(0);
  /** The tabs as last changed, so that changes in a row build on each other. */
  const tabsNow = useRef<TabState>(NO_TABS);
  const drafts = useRef(0);

  const workspace: WorkspaceView | undefined = workspaces.workspaces.find(
    ({ id }) => id === workspaces.activeId,
  );
  const theme: ShellTheme = workspace?.theme ?? 'system';
  const favorites = workspace?.favorites ?? EMPTY_RECENT;
  const scriptAnswers = workspace?.layout.scriptAnswers ?? EMPTY_RECENT;
  const workspaceName = workspace?.name ?? '';

  const applyCatalog = useCallback((next: ToolCatalog): ToolCatalog => {
    setCatalog(next);
    setLoaded(true);
    return next;
  }, []);

  const reload = useCallback((): Promise<ToolCatalog> => {
    const asked = generation.current;
    // Both lists arrive together, so a tab is never dropped for an item that is still loading.
    return Promise.all([api.listAutomations().catch(() => undefined), api.listTools()]).then(
      ([list, next]) => {
        if (asked !== generation.current) {
          return next;
        }
        if (list !== undefined) {
          setAutomations(list);
          setAutomationsLoaded(true);
        }
        return applyCatalog(next);
      },
    );
  }, [applyCatalog]);

  const report = useCallback((error: unknown) => {
    setBanner(messageOf(error));
  }, []);

  /** Shows the tabs a Workspace stored, without writing them back. */
  function restoreTabs(layout: WorkspaceLayoutView | undefined): void {
    const restored = fromLayout(layout);
    tabsNow.current = restored;
    setTabs(restored);
    setHistoryFilter(historyFilterOf(layout));
    setUnsaved(NO_KEYS);
    setClosing([]);
  }

  useEffect(() => {
    void reload().catch(report);
    void api.listRuns().then(setRuns).catch(report);
    void api.listAutomationRuns().then(setAutomationRuns).catch(report);
    void api
      .listWorkspaces()
      .then((list) => {
        setWorkspaces(list);
        // The panel stays closed at launch, so only the tabs and the width come back.
        const layout = layoutOf(list);
        const restored = fromLayout(layout);
        tabsNow.current = restored;
        setTabs(restored);
        setHistoryFilter(historyFilterOf(layout));
        setPanelWidth(layout?.panelWidth ?? PANEL_WIDTH_DEFAULT);
        setAutomationPanels(layout?.automationPanels ?? NO_PANELS);
        setCanvasOptions(layout?.automationCanvas ?? NO_CANVAS_OPTIONS);
      })
      .catch(report);
    void api
      .shellInfo()
      .then(({ version: value, historyProblem }) => {
        setVersion(value);
        if (historyProblem !== undefined) {
          setBanner(t('history.unavailable', { detail: historyProblem }));
        }
      })
      .catch(report);
    void api
      .getPreferences()
      .then((preferences) => {
        setHistoryRunLimit(preferences.historyRunLimit);
        setWarnBeforeTests(preferences.warnBeforeTests);
      })
      .catch(report);
    const stopListening = api.onRunsChanged(setRuns);
    const stopFollowingAutomations = api.onAutomationsChanged(setAutomationRuns);
    // A program may have been installed or moved while the user was elsewhere.
    const onFocus = (): void => {
      void reload().catch(report);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      stopListening();
      stopFollowingAutomations();
      window.removeEventListener('focus', onFocus);
    };
  }, [reload, report]);

  useEffect(() => {
    let current = true;
    void api
      .recentTools()
      .then((ids) => {
        if (current) {
          setRecent(ids);
        }
      })
      .catch(report);
    return () => {
      current = false;
    };
  }, [runs, workspaces.activeId, report]);

  const allTools = useMemo(() => catalog.groups.flatMap((group) => group.tools), [catalog]);
  const panelGroup = catalog.groups.find((candidate) => groupKey(candidate) === openCategory);
  const automationsPanelOpen = openCategory === AUTOMATIONS_PANEL;
  const runningAutomations = automationRuns.filter(({ status }) => status === 'running').length;
  // An automation between steps has no tool running, but it still counts as work going on.
  const running = countRunning(runs) || runningAutomations;
  const recentTools = recent.flatMap((id) => allTools.filter((item) => item.id === id));
  const favoriteTools = favorites.flatMap((id) => allTools.filter((item) => item.id === id));
  const current = activeTab(tabs);
  const currentTool = current === undefined ? undefined : toolOf(current);
  const historyShown = tabs.activeKey === tabKey(HISTORY_TAB);
  // History stays mounted behind other tabs, so coming back to it reads the runs again, which
  // may include some the command line made meanwhile.
  const historyRevision = useMemo(
    () => ({ runs, automationRuns, historyShown }),
    [runs, automationRuns, historyShown],
  );

  function toolOf(tab: TabRef): ToolView | undefined {
    return tab.kind === 'tool' ? allTools.find((item) => item.id === tab.id) : undefined;
  }

  /** The tool a form editor tab gives a form to. */
  function formToolOf(tab: TabRef): ToolView | undefined {
    return tab.kind === 'form' ? allTools.find((item) => item.id === tab.id) : undefined;
  }

  function chooseInToolMenu(action: ToolMenuAction): void {
    if (toolMenu === undefined) {
      return;
    }
    const { tool, row } = toolMenu;
    setToolMenu(undefined);
    switch (action) {
      case 'open':
        row.focus();
        showTool(tool.id);
        break;
      case 'form':
        openFormEditor(tool.id);
        break;
      case 'edit':
      case 'move':
      case 'remove':
        setModal({ kind: action, tool });
        break;
    }
  }

  /** Opens the form editor of a tool, beside its tab, as Create form… does everywhere. */
  function openFormEditor(id: string): void {
    changeTabs((state) => openForm(state, id));
  }

  /**
   * After the editor wrote the form and registered the tool from it: the editor closes, and the
   * tool's tab opens with the form it now has and a note of where it was saved.
   */
  function formSaved(tool: ToolView, path: string): void {
    const formKey = tabKey({ kind: 'form', id: tool.id });
    markUnsaved(formKey, false);
    reload()
      .then((list) => {
        const saved = list.groups.flatMap((group) => group.tools).find(({ id }) => id === tool.id);
        const name = saved?.name ?? tool.name;
        setSavedForm({
          toolId: tool.id,
          text: t(tool.level === 0 ? 'formEditor.savedNew' : 'formEditor.savedChanged', {
            path,
            name,
          }),
        });
        changeTabs((state) => close(state, formKey));
        showTool(tool.id, true, list);
      })
      .catch(report);
  }

  function automationRunOf(id: string | undefined): AutomationRunStateView | undefined {
    return automationRuns.find(
      (run) => run.workspaceId === workspaces.activeId && run.automationId === id,
    );
  }

  function ownerOf(tab: Tab | undefined): string | undefined {
    if (tab === undefined) {
      return undefined;
    }
    if (tab.kind === 'automation') {
      return AUTOMATIONS_PANEL;
    }
    if (tab.kind === 'history') {
      return HISTORY_OWNER;
    }
    const group = catalog.groups.find((candidate) =>
      candidate.tools.some((item) => item.id === tab.id),
    );
    return group === undefined ? undefined : groupKey(group);
  }

  function saveWorkspace(changes: WorkspaceUpdate): void {
    const asked = generation.current;
    void api
      .updateWorkspace(changes)
      .then((updated) => {
        if (asked === generation.current) {
          setWorkspaces((list) => ({
            ...list,
            workspaces: list.workspaces.map((item) => (item.id === updated.id ? updated : item)),
          }));
        }
      })
      .catch(report);
  }

  /** Changes the tabs and stores them in the Workspace, with any other layout change. */
  function changeTabs(update: (state: TabState) => TabState, extra: LayoutUpdate = {}): void {
    const before = tabsNow.current;
    const next = update(before);
    if (next === before && Object.keys(extra).length === 0) {
      return;
    }
    tabsNow.current = next;
    setTabs(next);
    saveWorkspace({ layout: { ...toLayout(next), ...extra } });
  }

  // Tabs whose tool or automation is gone close without a word, once both lists are known.
  useEffect(() => {
    if (!loaded || !automationsLoaded) {
      return;
    }
    const before = tabsNow.current;
    const next = prune(before, (tab) =>
      tab.kind === 'tool' || tab.kind === 'form'
        ? allTools.some((item) => item.id === tab.id)
        : automations.automations.some((item) => item.id === tab.id),
    );
    if (next.tabs.length !== before.tabs.length) {
      tabsNow.current = next;
      setTabs(next);
      const asked = generation.current;
      void api
        .updateWorkspace({ layout: toLayout(next) })
        .then((updated) => {
          if (asked === generation.current) {
            setWorkspaces((list) => ({
              ...list,
              workspaces: list.workspaces.map((item) => (item.id === updated.id ? updated : item)),
            }));
          }
        })
        .catch(report);
    }
  }, [loaded, automationsLoaded, allTools, automations, tabs, report]);

  function openTab(ref: TabRef, pinned: boolean): void {
    changeTabs((state) => open(state, ref, { pin: pinned }));
  }

  /** Using an item in a preview tab keeps it. */
  function pinTab(key: string): void {
    if (tabsNow.current.tabs.find((tab) => tab.key === key)?.preview === true) {
      changeTabs((state) => pin(state, key));
    }
  }

  /** Enters what `list` says is active, with the tabs that Workspace was left with. */
  function enterWorkspace(list: WorkspaceListView): Promise<ToolCatalog> {
    generation.current += 1;
    const layout = layoutOf(list);
    setWorkspaces(list);
    restoreTabs(layout);
    setOpenCategory(layout?.openCategory);
    setPanelWidth(layout?.panelWidth ?? PANEL_WIDTH_DEFAULT);
    setAutomationPanels(layout?.automationPanels ?? NO_PANELS);
    setCanvasOptions(layout?.automationCanvas ?? NO_CANVAS_OPTIONS);
    setAutomations(NO_AUTOMATIONS);
    setAutomationsLoaded(false);
    setModal(undefined);
    setLoaded(false);
    setCatalog(EMPTY_CATALOG);
    setRecent(EMPTY_RECENT);
    return reload();
  }

  function switchWorkspace(id: string): void {
    if (id === workspaces.activeId) {
      setModal(undefined);
      return;
    }
    generation.current += 1;
    void api.switchWorkspace(id).then(enterWorkspace).catch(report);
  }

  function createWorkspace(name: string): void {
    setModal(undefined);
    generation.current += 1;
    void api.createWorkspace(name).then(enterWorkspace).catch(report);
  }

  function renameWorkspace(id: string, name: string): void {
    void api.renameWorkspace(id, name).then(setWorkspaces).catch(report);
  }

  function removeWorkspace(id: string): void {
    void api
      .removeWorkspace(id)
      .then(async (list) => {
        if (list.activeId === workspaces.activeId) {
          setWorkspaces(list);
        } else {
          await enterWorkspace(list);
          // Deleting the open Workspace moves to another, but the user is still managing them.
          setModal({ kind: 'workspaces' });
        }
      })
      .catch(report);
  }

  function toggleFavorite(id: string): void {
    saveWorkspace({
      favorites: favorites.includes(id)
        ? favorites.filter((item) => item !== id)
        : [...favorites, id],
    });
  }

  /**
   * Opens a tool's tab. A panel that is open follows to the tool's category, so the tool can be
   * found where it lives.
   */
  function showTool(id: string, pinned = true, list: ToolCatalog = catalog): void {
    const owner = list.groups.find((candidate) => candidate.tools.some((item) => item.id === id));
    if (owner === undefined) {
      return;
    }
    const nextOpen = openCategory === undefined ? undefined : groupKey(owner);
    setOpenCategory(nextOpen);
    changeTabs((state) => open(state, { kind: 'tool', id }, { pin: pinned }), {
      openCategory: nextOpen ?? null,
    });
  }

  function changeAutomationPanels(change: AutomationPanelsView): void {
    const next = { ...automationPanels, ...change };
    setAutomationPanels(next);
    saveWorkspace({ layout: { automationPanels: next } });
  }

  /** Folds or opens a panel around the work area, as the top bar's buttons do. */
  function togglePanel(side: PanelSide): void {
    if (current?.kind === 'automation') {
      const key = (
        { left: 'libraryCollapsed', bottom: 'lowerCollapsed', right: 'settingsCollapsed' } as const
      )[side];
      changeAutomationPanels({ [key]: automationPanels[key] !== true });
      return;
    }
    if (side !== 'left') return;
    foldSidePanel(openCategory !== undefined);
  }

  /** Closes the side panel beside the rail, or opens the one that was open last. */
  function foldSidePanel(folded: boolean): void {
    if (folded === (openCategory === undefined)) return;
    const first = catalog.groups[0];
    pressCategory(
      openCategory ?? lastCategory ?? (first === undefined ? AUTOMATIONS_PANEL : groupKey(first)),
    );
  }

  const toggleLeft = (): void => {
    togglePanel('left');
  };
  const toggleBottom = (): void => {
    togglePanel('bottom');
  };
  const toggleRight = (): void => {
    togglePanel('right');
  };
  // A toggle is named after its panel; whether it is open is its pressed state.
  const toggleLabel = (panel: MessageKey): string => t(panel);
  // In an automation the top bar folds its library, lower panel and block settings; elsewhere,
  // only the panel beside the rail.
  const layoutPanels: readonly LayoutPanel[] =
    current?.kind === 'automation'
      ? [
          {
            side: 'left',
            open: automationPanels.libraryCollapsed !== true,
            label: toggleLabel('menu.blockLibrary'),
            shortcut: 'Ctrl+B',
          },
          {
            side: 'bottom',
            open: automationPanels.lowerCollapsed !== true,
            label: toggleLabel('menu.lowerPanel'),
            shortcut: 'Ctrl+J',
          },
          {
            side: 'right',
            open: automationPanels.settingsCollapsed !== true,
            label: toggleLabel('menu.blockSettings'),
            shortcut: 'Ctrl+Alt+B',
          },
        ]
      : [
          {
            side: 'left',
            open: openCategory !== undefined,
            label: toggleLabel('menu.sidePanel'),
            shortcut: 'Ctrl+B',
          },
        ];

  function pressCategory(key: string): void {
    const next = toggleCategory(openCategory, key);
    setOpenCategory(next);
    // Only choosing an item in the panel changes the work area.
    saveWorkspace({ layout: { openCategory: next ?? null } });
    if (next === AUTOMATIONS_PANEL) {
      // The CLI, or a hand-edited file, can change these while the app stays focused.
      void reload().catch(report);
    }
  }

  function placeRailCategory(dragged: string, target: string): void {
    const stored = workspace?.layout.categoryOrder ?? [];
    const categoryOrder = placeCategory(catalog.groups, stored, dragged, target);
    void api
      .saveLayout({ categoryOrder: [...categoryOrder] })
      .then(() => api.listWorkspaces())
      .then(setWorkspaces)
      .then(reload)
      .catch(report);
  }

  function openCategoryMenu(category: string): void {
    void api
      .openCategoryMenu(category)
      .then(async (changed) => {
        if (changed) {
          // The menu can reorder the rail, which main stores in the Workspace.
          setWorkspaces(await api.listWorkspaces());
          await reload();
        }
      })
      .catch(report);
  }

  /** Shows what an import added, and opens the form editors it asked for, the first one on view. */
  async function finishRegistration(
    { registeredIds, failures }: RegistrationView,
    forms: readonly string[] = [],
  ): Promise<void> {
    const list = await reload();
    const [firstId] = registeredIds;
    if (firstId !== undefined) {
      showTool(firstId, true, list);
    }
    const [firstForm] = forms;
    if (firstForm !== undefined) {
      changeTabs((state) => {
        const opened = forms.reduce(openForm, state);
        return activate(opened, tabKey({ kind: 'form', id: firstForm }));
      });
    }
    const [firstFailure] = failures;
    setBanner(
      firstFailure === undefined
        ? undefined
        : t('import.failures', { count: failures.length, detail: firstFailure.message }),
    );
  }

  /**
   * Adds reviewed programs and manifests. Both report the same way, so one result covers them,
   * with the ids of the programs in `forms`, whose form editor opens next.
   */
  async function registerAll(
    programs: RegisterTools['programs'],
    manifests: readonly string[],
    scope: ToolScopeChoice,
    forms: readonly string[],
  ): Promise<{ readonly registration: RegistrationView; readonly forms: readonly string[] }> {
    const fromPrograms: RegistrationView =
      programs.length === 0
        ? { registeredIds: [], failures: [] }
        : await api.registerTools({ programs, scope });
    const fromManifests: RegistrationView =
      manifests.length === 0
        ? { registeredIds: [], failures: [] }
        : await api.importManifests(manifests, scope);
    return {
      registration: {
        registeredIds: [...fromManifests.registeredIds, ...fromPrograms.registeredIds],
        failures: [...fromPrograms.failures, ...fromManifests.failures],
      },
      forms: formsToOpen(programs, fromPrograms, forms),
    };
  }

  function register(
    programs: RegisterTools['programs'],
    manifests: readonly string[],
    scope: ToolScopeChoice,
    forms: readonly string[] = [],
  ): void {
    setModal(undefined);
    void registerAll(programs, manifests, scope, forms)
      .then(({ registration, forms: opening }) => finishRegistration(registration, opening))
      .catch(report);
  }

  function reviewDetection(detection: DetectionView | undefined): void {
    if (detection !== undefined) {
      setModal({ kind: 'review', detection });
    }
  }

  function addTool(): void {
    void api
      .pickFiles()
      .then((detection) => {
        const [only, ...others] = detection?.proposals ?? [];
        const plain = detection?.manifests.length === 0 && detection.refused.length === 0;
        if (only !== undefined && others.length === 0 && plain) {
          setModal({ kind: 'add', proposal: only });
        } else {
          reviewDetection(detection);
        }
      })
      .catch(report);
  }

  function importFolder(): void {
    void api.pickFolder(true).then(reviewDetection).catch(report);
  }

  function launch(target: ToolView, request?: RunRequest): void {
    pinTab(tabKey({ kind: 'tool', id: target.id }));
    if (savedForm?.toolId === target.id) setSavedForm(undefined);
    void api.startRun(target.id, request).catch(report);
  }

  /**
   * Follows a block renamed in an automation others call: an automation open in a tab is updated
   * there, keeping its unsaved changes, and the others are saved again.
   */
  function renameInCallers(rename: CalledRename): void {
    const open = new Set(tabs.tabs.flatMap((tab) => (tab.kind === 'automation' ? [tab.id] : [])));
    const all = automations.automations;
    const saves = affectedCallers(all, rename).flatMap((caller) => {
      if (open.has(caller.id)) return [];
      const stored = all.find(({ id }) => id === caller.id);
      const blocks = renamedCallerBlocks(caller, all, rename);
      if (stored === undefined || blocks === undefined) return [];
      return [api.saveAutomation({ ...draftOf(documentOf(stored), stored.id), blocks })];
    });
    setCallerRename((asked) => ({ rename, count: (asked?.count ?? 0) + 1 }));
    void Promise.all(saves).then(reload).catch(report);
  }

  async function saveAutomation(draft: AutomationDraft) {
    const saved = await api.saveAutomation(draft);
    await reload();
    return saved;
  }

  /** Runs a saved automation, asking first for the inputs its Start block declares. */
  function runAutomation(id: string): void {
    const automation = automations.automations.find((item) => item.id === id);
    if (automation !== undefined && inputsOfFlow(automation.blocks).length > 0) {
      setAskingInputs(id);
      return;
    }
    void api.startAutomation(id).catch(report);
  }

  function removeAutomation(id: string): void {
    changeTabs((state) => close(state, tabKey({ kind: 'automation', id })));
    void api.removeAutomation(id).then(reload).catch(report);
  }

  /** Saves a copy of an automation as a new one, and opens it. */
  function duplicateAutomation(id: string): void {
    const automation = automations.automations.find((item) => item.id === id);
    if (automation === undefined) return;
    const copy = documentOf(automation);
    const draft = draftOf({ ...copy, name: t('automation.copyName', { name: copy.name }) });
    void saveAutomation(draft)
      .then((saved) => {
        openTab({ kind: 'automation', id: saved.id }, true);
      })
      .catch(report);
  }

  function newAutomation(): void {
    drafts.current += 1;
    const id = `new-${String(drafts.current)}`;
    changeTabs((state) => openDraft(state, id));
  }

  function markUnsaved(key: string, dirty: boolean): void {
    setUnsaved((keys) => {
      if (keys.has(key) === dirty) {
        return keys;
      }
      const next = new Set(keys);
      if (dirty) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  function showHistory(filter: HistoryFilter = {}): void {
    setHistoryFilter(filter);
    changeTabs((state) => open(state, HISTORY_TAB, { pin: true }), historyLayout(filter));
  }

  function questionFor(key: string, state: TabState): CloseQuestion | undefined {
    const tab = state.tabs.find((item) => item.key === key);
    if (tab === undefined) {
      return undefined;
    }
    // A tool's form is scratch work: only its profile's Save keeps it, so closing never asks.
    if (unsaved.has(key) && (tab.kind === 'automation' || tab.kind === 'form')) {
      return 'unsaved';
    }
    const tool = toolOf(tab);
    if (tool !== undefined && summarizeRuns(runs, tool.key).running.length > 0) {
      return 'running';
    }
    if (tab.kind === 'automation' && automationRunOf(tab.id)?.status === 'running') {
      return 'running';
    }
    return undefined;
  }

  /** Closes tabs in order, stopping to ask about the first one that is running or unsaved. */
  function closeTabs(keys: readonly string[]): void {
    const asking = keys.findIndex((key) => questionFor(key, tabsNow.current) !== undefined);
    const quiet = asking === -1 ? keys : keys.slice(0, asking);
    if (quiet.length > 0) {
      for (const key of quiet) {
        markUnsaved(key, false);
      }
      changeTabs((state) => quiet.reduce(close, state));
    }
    setClosing(asking === -1 ? [] : keys.slice(asking));
  }

  function answerClose(answer: 'stop' | 'keep' | 'discard' | 'cancel'): void {
    const [key, ...rest] = closing;
    if (key === undefined || answer === 'cancel') {
      setClosing([]);
      return;
    }
    const tab = tabsNow.current.tabs.find((item) => item.key === key);
    if (answer === 'stop' && tab !== undefined) {
      const tool = toolOf(tab);
      if (tool !== undefined) {
        for (const run of summarizeRuns(runs, tool.key).running) {
          void api.cancelRun(run.runId).catch(report);
        }
      }
      const automationRun = tab.kind === 'automation' ? automationRunOf(tab.id) : undefined;
      if (automationRun?.status === 'running') {
        void api.cancelAutomation(automationRun.runId).catch(report);
      }
    }
    markUnsaved(key, false);
    changeTabs((state) => close(state, key));
    closeTabs(rest);
  }

  function tabAction(action: TabAction, key: string): void {
    if (action === 'pin') {
      pinTab(key);
      return;
    }
    if (action === 'others') {
      changeTabs((state) => activate(state, key));
    }
    closeTabs(keysToClose(tabsNow.current, action, key));
  }

  // The shortcuts read what is current through a ref, so the listener is added only once.
  const onShortcut = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    onShortcut.current = (event: KeyboardEvent): void => {
      if (!event.ctrlKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (
        modal === undefined &&
        !event.shiftKey &&
        (key === 'b' || (key === 'j' && !event.altKey))
      ) {
        const side = key === 'j' ? 'bottom' : event.altKey ? 'right' : 'left';
        // Outside an automation only the panel beside the rail folds.
        if (
          side === 'left' ||
          tabsNow.current.tabs.some(
            (tab) => tab.key === tabsNow.current.activeKey && tab.kind === 'automation',
          )
        ) {
          event.preventDefault();
          togglePanel(side);
        }
        return;
      }
      if (event.altKey) {
        return;
      }
      if (key === 'k' && !event.shiftKey) {
        event.preventDefault();
        setModal((open_) => (open_?.kind === 'palette' ? undefined : { kind: 'palette' }));
        return;
      }
      if (modal !== undefined || closing.length > 0) {
        return;
      }
      if (key === 'tab' || key === 'pagedown' || key === 'pageup') {
        event.preventDefault();
        const back = key === 'pageup' || (key === 'tab' && event.shiftKey);
        changeTabs((state) => step(state, back ? -1 : 1));
      } else if (key === 'w' && !event.shiftKey) {
        event.preventDefault();
        const active = tabsNow.current.activeKey;
        if (active !== undefined) {
          closeTabs([active]);
        }
      }
    };
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      onShortcut.current(event);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
    };
  }, []);

  function changeTheme(next: ShellTheme): void {
    // A radio button must answer at once, before main has stored the change.
    setWorkspaces((list) => ({
      ...list,
      workspaces: list.workspaces.map((item) =>
        item.id === list.activeId ? { ...item, theme: next } : item,
      ),
    }));
    saveWorkspace({ theme: next });
  }

  function changeHistoryRunLimit(next: ShellPreferences['historyRunLimit']): void {
    setHistoryRunLimit(next);
    void api.setPreferences({ historyRunLimit: next }).catch(report);
  }

  function changeWarnBeforeTests(next: boolean): void {
    setWarnBeforeTests(next);
    void api.setPreferences({ warnBeforeTests: next }).catch(report);
  }

  function clearHistory(): void {
    void api
      .clearHistory()
      .then(() => api.recentTools())
      .then(setRecent)
      .catch(report);
  }

  function onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer.types.includes('Files')) {
      setDropping(true);
    }
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    setDropping(false);
    const paths = [...event.dataTransfer.files].map((file) => api.pathForFile(file));
    if (paths.length > 0) {
      void api.detectPaths(paths).then(reviewDetection).catch(report);
    }
  }

  /**
   * An Edit item that acts on the flow in an automation tab, unless a text field had the focus
   * when the menu opened, and on the page elsewhere.
   */
  function editItem(
    label: string,
    shortcut: string,
    edit: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll',
    pick: (commands: CanvasCommands) => CanvasCommand,
  ) {
    return {
      label,
      shortcut,
      run: () => {
        // The menu has handed the focus back by now, to where it was before it opened.
        const field = window.document.activeElement?.closest(
          'input, textarea, select, [contenteditable="true"]',
        );
        if (canvasCommands === undefined || (field !== null && field !== undefined)) {
          void api.edit(edit);
          return;
        }
        const command = pick(canvasCommands);
        if (command.enabled) command.run();
      },
    };
  }

  const menus: readonly Menu[] = [
    {
      label: t('menu.file'),
      items: [
        { label: t('menu.newAutomation'), run: newAutomation },
        commandItem(t('canvas.save'), canvasCommands?.save, 'Ctrl+S'),
        commandItem(t('canvas.saveAndRun'), canvasCommands?.saveAndRun, 'F5'),
        'separator',
        { label: t('menu.addTool'), run: addTool },
        { label: t('menu.importFolder'), run: importFolder },
        'separator',
        { label: t('menu.exit'), run: () => void api.quit() },
      ],
    },
    {
      label: t('menu.edit'),
      items: [
        editItem(t('menu.undo'), 'Ctrl+Z', 'undo', (commands) => commands.undo),
        editItem(t('menu.redo'), 'Ctrl+Y', 'redo', (commands) => commands.redo),
        'separator',
        editItem(t('menu.cut'), 'Ctrl+X', 'cut', (commands) => commands.cut),
        editItem(t('menu.copy'), 'Ctrl+C', 'copy', (commands) => commands.copy),
        editItem(t('menu.paste'), 'Ctrl+V', 'paste', (commands) => commands.paste),
        commandItem(t('menu.duplicate'), canvasCommands?.duplicate, 'Ctrl+D'),
        commandItem(t('menu.delete'), canvasCommands?.delete, 'Del'),
        toggleDisabledItem(canvasCommands),
        'separator',
        editItem(t('menu.selectAll'), 'Ctrl+A', 'selectAll', (commands) => commands.selectAll),
      ],
    },
    { label: t('menu.selection'), items: selectionEntries(canvasCommands) },
    {
      label: t('menu.view'),
      items: [
        {
          label: t('menu.scale'),
          items: scaleEntries(canvasCommands),
          ...(canvasCommands === undefined ? { disabled: true } : {}),
        },
        {
          label: t('menu.options'),
          items: optionsEntries(canvasCommands),
          ...(canvasCommands === undefined ? { disabled: true } : {}),
        },
        'separator',
        // Each panel the top bar can fold, checked while it is open.
        ...(current?.kind === 'automation'
          ? [
              {
                label: t('menu.blockLibrary'),
                shortcut: 'Ctrl+B',
                checked: automationPanels.libraryCollapsed !== true,
                run: toggleLeft,
              },
              {
                label: t('menu.lowerPanel'),
                shortcut: 'Ctrl+J',
                checked: automationPanels.lowerCollapsed !== true,
                run: toggleBottom,
              },
              {
                label: t('menu.blockSettings'),
                shortcut: 'Ctrl+Alt+B',
                checked: automationPanels.settingsCollapsed !== true,
                run: toggleRight,
              },
            ]
          : [
              {
                label: t('menu.sidePanel'),
                shortcut: 'Ctrl+B',
                checked: openCategory !== undefined,
                run: toggleLeft,
              },
            ]),
        'separator',
        {
          label: t('menu.theme'),
          items: THEME_LABELS.map(({ value, label }) => ({
            label: t(label),
            checked: value === theme,
            run: () => {
              changeTheme(value);
            },
          })),
        },
      ],
    },
    {
      label: t('menu.tools'),
      items: [
        {
          label: t('menu.findTool'),
          shortcut: t('search.shortcut'),
          run: () => {
            setModal({ kind: 'palette' });
          },
        },
        { label: t('menu.addTool'), run: addTool },
        { label: t('menu.importFolder'), run: importFolder },
      ],
    },
    {
      label: t('menu.help'),
      items: [
        {
          label: t('menu.about'),
          run: () => {
            setModal({ kind: 'about' });
          },
        },
      ],
    },
  ];

  const commands: readonly Command[] = [
    ...allTools.map((item): Command => ({
      id: `tool-${item.id}`,
      label: item.name,
      detail: item.category ?? t('nav.uncategorized'),
      icon: <ProgramIcon tool={item} />,
      run: () => {
        showTool(item.id);
        if (item.level === 0 && item.runtime.status === 'ready') {
          launch(item);
        }
      },
    })),
    ...automations.automations.map((item): Command => ({
      id: `automation-${item.id}`,
      label: item.name,
      detail: t('nav.automations'),
      icon: <Workflow className="icon" aria-hidden="true" />,
      run: () => {
        openTab({ kind: 'automation', id: item.id }, true);
        if (blockingProblems(item.problems).length === 0) {
          runAutomation(item.id);
        }
      },
    })),
    ...workspaces.workspaces
      .filter(({ id }) => id !== workspaces.activeId)
      .map((item): Command => ({
        id: `workspace-${item.id}`,
        label: t('palette.switchWorkspace', { name: item.name }),
        detail: t('nav.workspaces'),
        run: () => {
          switchWorkspace(item.id);
        },
      })),
    {
      id: 'create-workspace',
      label: t('palette.createWorkspace'),
      detail: t('nav.workspaces'),
      run: () => {
        setModal({ kind: 'create-workspace' });
      },
    },
    {
      id: 'manage-workspaces',
      label: t('palette.manageWorkspaces'),
      detail: t('nav.workspaces'),
      run: () => {
        setModal({ kind: 'workspaces' });
      },
    },
    // Acts on the tool on view: Create form… without a form, Edit form… with one.
    ...(currentTool === undefined
      ? []
      : [
          {
            id: 'create-form',
            label: t(currentTool.level === 0 ? 'tool.createForm' : 'tool.editForm'),
            detail: currentTool.name,
            icon: <Pencil className="icon" aria-hidden="true" />,
            run: () => {
              openFormEditor(currentTool.id);
            },
          },
        ]),
    { id: 'add', label: t('menu.addTool'), detail: t('palette.action'), run: addTool },
    {
      id: 'import',
      label: t('menu.importFolder'),
      detail: t('palette.action'),
      run: importFolder,
    },
    {
      id: 'history',
      label: t('nav.history'),
      detail: t('palette.action'),
      run: () => {
        showHistory();
      },
    },
    {
      id: 'settings',
      label: t('menu.settings'),
      detail: t('palette.action'),
      run: () => {
        setModal({ kind: 'settings' });
      },
    },
    ...THEME_LABELS.map(({ value, label }): Command => ({
      id: `theme-${value}`,
      label: t('palette.theme', { theme: t(label) }),
      detail: t('palette.action'),
      run: () => {
        changeTheme(value);
      },
    })),
  ];

  /** How a tab reads in the bar, or nothing for one whose item is not loaded or is gone. */
  function viewOf(tab: Tab): TabView | undefined {
    if (tab.kind === 'history') {
      const icon = <History className="icon" aria-hidden="true" />;
      return {
        key: tab.key,
        label: t('nav.history'),
        icon,
        state: 'idle',
        preview: tab.preview,
        unsaved: false,
      };
    }
    if (tab.kind === 'automation') {
      const automation = automations.automations.find((item) => item.id === tab.id);
      if (automation === undefined && !tab.draft) {
        return undefined;
      }
      const state: ToolState = automationRunOf(tab.id)?.status ?? 'idle';
      return {
        key: tab.key,
        label: automation?.name ?? t('tabs.newAutomation'),
        icon: <Workflow className="icon" aria-hidden="true" />,
        state,
        preview: tab.preview,
        unsaved: unsaved.has(tab.key),
      };
    }
    if (tab.kind === 'form') {
      const tool = formToolOf(tab);
      return tool === undefined
        ? undefined
        : {
            key: tab.key,
            label: t('formEditor.title', { name: tool.name }),
            icon: <Pencil className="icon" aria-hidden="true" />,
            state: 'idle',
            preview: false,
            unsaved: unsaved.has(tab.key),
          };
    }
    const tool = toolOf(tab);
    return tool === undefined
      ? undefined
      : {
          key: tab.key,
          label: tool.name,
          icon: <ProgramIcon tool={tool} />,
          state: summarizeRuns(runs, tool.key).state,
          preview: tab.preview,
          unsaved: unsaved.has(tab.key),
        };
  }

  function renderTab(tab: Tab) {
    if (tab.kind === 'history') {
      return (
        <HistoryView
          tools={allTools}
          automations={automations.automations}
          filter={historyFilter}
          revision={historyRevision}
          onFilter={(filter) => {
            setHistoryFilter(filter);
            saveWorkspace({ layout: historyLayout(filter) });
          }}
          onOpenAutomation={(id) => {
            openTab({ kind: 'automation', id }, true);
          }}
          onShowRun={(id, runId) => {
            setRunShown((asked) => ({ id, runId, count: (asked?.count ?? 0) + 1 }));
            openTab({ kind: 'automation', id }, true);
          }}
          selectRequest={historyRun}
          onError={report}
        />
      );
    }
    if (tab.kind === 'automation') {
      const automation = automations.automations.find((item) => item.id === tab.id);
      if (automation === undefined && !tab.draft) {
        return null;
      }
      return (
        <AutomationTab
          automation={automation}
          run={automationRunOf(tab.id)}
          warnBeforeTests={warnBeforeTests}
          onStopTestWarning={() => {
            changeWarnBeforeTests(false);
          }}
          tools={allTools}
          automations={automations.automations}
          active={tab.key === tabs.activeKey}
          revision={catalog}
          panels={automationPanels}
          onPanels={(panels, commit) => {
            setAutomationPanels(panels);
            if (commit) saveWorkspace({ layout: { automationPanels: panels } });
          }}
          canvasOptions={canvasOptions}
          onCanvasOptions={(options) => {
            setCanvasOptions(options);
            saveWorkspace({ layout: { automationCanvas: options } });
          }}
          onSave={saveAutomation}
          onSaved={(id) => {
            markUnsaved(tab.key, false);
            changeTabs((state) => rename(state, tab.key, { kind: 'automation', id }));
          }}
          onRun={(id, inputs) => api.startAutomation(id, inputs)}
          onShowTool={(id) => {
            showTool(id);
          }}
          onOpenInHistory={(automationId, runId) => {
            setHistoryRun((asked) => ({ runId, count: (asked?.count ?? 0) + 1 }));
            showHistory({ automationId });
          }}
          onOpenAutomation={(id) => {
            openTab({ kind: 'automation', id }, true);
          }}
          onShowRun={(id, runId) => {
            setRunShown((asked) => ({ id, runId, count: (asked?.count ?? 0) + 1 }));
            openTab({ kind: 'automation', id }, true);
          }}
          onRenameInCallers={renameInCallers}
          callerRename={callerRename}
          onDirty={(dirty) => {
            markUnsaved(tab.key, dirty);
          }}
          onUsed={() => {
            pinTab(tab.key);
          }}
          onError={report}
          onCommands={tab.key === tabs.activeKey ? setCanvasCommands : undefined}
          renameRequest={
            renaming !== undefined && renaming.id === tab.id ? renaming.count : undefined
          }
          showRunRequest={
            runShown !== undefined && runShown.id === tab.id
              ? { runId: runShown.runId, count: runShown.count }
              : undefined
          }
        />
      );
    }
    if (tab.kind === 'form') {
      const tool = formToolOf(tab);
      return tool === undefined ? null : (
        <FormEditor
          key={tool.key}
          tool={tool}
          categories={[...new Set(allTools.flatMap((item) => item.category ?? []))].sort()}
          onDirty={(dirty) => {
            markUnsaved(tab.key, dirty);
          }}
          onSaved={(path) => {
            formSaved(tool, path);
          }}
          onError={report}
        />
      );
    }
    const tool = toolOf(tab);
    if (tool === undefined) {
      return null;
    }
    const common = {
      tool,
      runs,
      favorite: favorites.includes(tool.id),
      onToggleFavorite: () => {
        toggleFavorite(tool.id);
      },
      onMove: () => {
        setModal({ kind: 'move', tool });
      },
      onStop: (runId: string) => {
        void api.cancelRun(runId).catch(report);
      },
      onEdit: () => {
        setModal({ kind: 'edit', tool });
      },
      onRemove: () => {
        setModal({ kind: 'remove', tool });
      },
      onCheckAgain: () => {
        void reload().catch(report);
      },
    };
    return tool.level === 1 ? (
      <ToolRunner
        key={tool.key}
        {...common}
        onRun={(request) => {
          launch(tool, request);
        }}
        onEditForm={() => {
          openFormEditor(tool.id);
        }}
        onHistory={() => {
          showHistory({ toolId: tool.id });
        }}
        onUsed={() => {
          pinTab(tab.key);
        }}
        answerWithScript={scriptAnswers.includes(tool.id)}
        onDirty={(dirty) => {
          markUnsaved(tab.key, dirty);
        }}
        {...(savedForm?.toolId === tool.id ? { notice: savedForm.text } : {})}
        onAnswerWithScriptChange={(answer) => {
          const others = scriptAnswers.filter((id) => id !== tool.id);
          saveWorkspace({ layout: { scriptAnswers: answer ? [...others, tool.id] : others } });
        }}
        onError={report}
      />
    ) : (
      <ToolDetails
        key={tool.key}
        {...common}
        onCreateForm={() => {
          openFormEditor(tool.id);
        }}
        onLaunch={() => {
          launch(tool);
        }}
      />
    );
  }

  const tabViews = tabs.tabs.flatMap((tab) => viewOf(tab) ?? []);
  const owner = ownerOf(current);
  const currentAutomation = current?.kind === 'automation' ? current.id : undefined;
  const empty = loaded && allTools.length === 0;
  const asking = closing[0];
  const askingTab = tabs.tabs.find((tab) => tab.key === asking);
  const question = asking === undefined ? undefined : questionFor(asking, tabs);
  const askingName = askingTab === undefined ? '' : (viewOf(askingTab)?.label ?? '');

  // A run can end while its question is open, and then the tab has nothing left to ask about.
  const resumeClosing = useRef<() => void>(() => undefined);
  useEffect(() => {
    resumeClosing.current = () => {
      if (closing.length > 0 && question === undefined) {
        closeTabs(closing);
      }
    };
  });
  useEffect(() => {
    resumeClosing.current();
  }, [closing, question]);

  function panelRow(item: ToolView, live: boolean) {
    const { state } = summarizeRuns(runs, item.key);
    const showsState = live && state !== 'idle';
    // Only the category list shows states, so one id per tool is enough.
    const stateId = `tool-state-${item.key.replace(/[^\w-]/g, '_')}`;
    return (
      <li key={item.key}>
        <button
          type="button"
          className="row"
          title={item.name}
          // Named by the tool alone, with its state said apart, as tabs do.
          aria-describedby={showsState ? stateId : undefined}
          aria-current={item.id === currentTool?.id ? 'true' : undefined}
          // A tool dragged from here onto an automation's canvas becomes a block there.
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(
              LIBRARY_DRAG_TYPE,
              JSON.stringify({ kind: 'run', tool: item.id }),
            );
            event.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => {
            showTool(item.id, !live);
          }}
          onDoubleClick={() => {
            showTool(item.id, true);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            setToolMenu({
              tool: item,
              x: event.clientX,
              y: event.clientY,
              row: event.currentTarget,
            });
          }}
          onKeyDown={(event: ReactKeyboardEvent<HTMLButtonElement>) => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              setToolMenu({ tool: item, x: box.left, y: box.bottom, row: event.currentTarget });
            }
          }}
        >
          <ProgramIcon tool={item} />
          <span className="truncate">{item.name}</span>
          {showsState ? (
            <span className="row-state" title={runStateLabel(state)}>
              <RunStateIcon state={state} />
            </span>
          ) : null}
        </button>
        {showsState ? (
          <span id={stateId} className="visually-hidden">
            {runStateLabel(state)}
          </span>
        ) : null}
      </li>
    );
  }

  return (
    <div
      className="shell"
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (event.relatedTarget === null) {
          setDropping(false);
        }
      }}
      onDrop={onDrop}
    >
      <header className="top-bar">
        <BildoraMark />
        <span className="brand">{t('app.name')}</span>
        <MenuBar menus={menus} />
        <button
          type="button"
          className="search"
          onClick={() => {
            setModal({ kind: 'palette' });
          }}
        >
          <Search className="icon" aria-hidden="true" />
          <span>{t('search.placeholder')}</span>
          <kbd>{t('search.shortcut')}</kbd>
        </button>
        <LayoutToggles panels={layoutPanels} onToggle={togglePanel} />
      </header>

      <div className="body">
        <CategoryRail
          groups={catalog.groups}
          openCategory={openCategory}
          owner={owner}
          problemCount={catalog.problems.length}
          workspaces={workspaces.workspaces}
          activeWorkspace={workspaces.activeId}
          onToggleCategory={pressCategory}
          onCategoryMenu={openCategoryMenu}
          onPlaceCategory={placeRailCategory}
          onSwitchWorkspace={switchWorkspace}
          onCreateWorkspace={() => {
            setModal({ kind: 'create-workspace' });
          }}
          onHistory={() => {
            showHistory(historyFilter);
          }}
          onDialog={(kind) => {
            setModal({ kind });
          }}
        />

        {automationsPanelOpen ? (
          <AutomationsPanel
            id={TOOL_PANEL_ID}
            list={automations}
            runs={automationRuns}
            workspaceId={workspaces.activeId}
            width={panelWidth}
            current={currentAutomation}
            onOpen={(id, pinned) => {
              openTab({ kind: 'automation', id }, pinned);
            }}
            onNew={newAutomation}
            onRename={(id) => {
              openTab({ kind: 'automation', id }, true);
              setRenaming((current) => ({ id, count: (current?.count ?? 0) + 1 }));
            }}
            onDuplicate={duplicateAutomation}
            onRemove={(id) => {
              const automation = automations.automations.find((item) => item.id === id);
              if (automation !== undefined) setModal({ kind: 'remove-automation', automation });
            }}
          />
        ) : null}
        {panelGroup === undefined ? null : (
          <aside
            className="context-panel"
            id={TOOL_PANEL_ID}
            aria-label={t('nav.tools')}
            style={{ width: panelWidth }}
          >
            <h2>
              <span className="truncate">{groupLabel(panelGroup)}</span>
              <span className="row-count">{panelGroup.tools.length}</span>
            </h2>
            <ul className="nav-list">{panelGroup.tools.map((item) => panelRow(item, true))}</ul>
            {favoriteTools.length === 0 ? null : (
              <>
                <h2>{t('nav.favorites')}</h2>
                <ul className="nav-list" data-testid="favorite-tools">
                  {favoriteTools.map((item) => panelRow(item, false))}
                </ul>
              </>
            )}
            {recentTools.length === 0 ? null : (
              <>
                <h2>{t('nav.recent')}</h2>
                <ul className="nav-list" data-testid="recent-tools">
                  {recentTools.map((item) => panelRow(item, false))}
                </ul>
              </>
            )}
          </aside>
        )}
        <PanelResizer
          value={panelWidth}
          min={PANEL_WIDTH_MIN}
          max={PANEL_WIDTH_MAX}
          initial={PANEL_WIDTH_DEFAULT}
          label={t('nav.resizePanel')}
          onResize={setPanelWidth}
          onCommit={(width) => {
            saveWorkspace({ layout: { panelWidth: width } });
          }}
          folded={panelGroup === undefined && !automationsPanelOpen}
          onFold={foldSidePanel}
          foldLabel={t('nav.hidePanel')}
          unfoldLabel={t('nav.showPanel')}
        />

        <main className="work-area">
          {tabViews.length === 0 ? null : (
            <TabBar
              tabs={tabViews}
              activeKey={tabs.activeKey}
              onActivate={(key) => {
                changeTabs((state) => activate(state, key));
              }}
              onPin={pinTab}
              onMove={(from, to) => {
                changeTabs((state) => move(state, from, to));
              }}
              onAction={tabAction}
            />
          )}
          {/* Floats over the content, so it never pushes the window down. */}
          {banner === undefined ? null : (
            <div className="notice notice-failed banner" role="alert" data-testid="app-error">
              <p>{banner}</p>
              <button
                type="button"
                className="icon-button"
                aria-label={t('banner.dismiss')}
                onClick={() => {
                  setBanner(undefined);
                }}
              >
                <X className="icon" aria-hidden="true" />
              </button>
            </div>
          )}
          <div className="tab-panels" key={workspaces.activeId}>
            {tabs.tabs.map((tab) => (
              <div
                key={tab.key}
                id={tabPanelId(tab.key)}
                role="tabpanel"
                aria-labelledby={tabId(tab.key)}
                className="tab-panel"
                hidden={tab.key !== tabs.activeKey}
              >
                {renderTab(tab)}
              </div>
            ))}
            {tabViews.length > 0 ? null : empty ? (
              <Welcome onAdd={addTool} onImport={importFolder} />
            ) : loaded ? (
              <StartScreen
                recent={recentTools}
                onOpen={(id) => {
                  showTool(id);
                }}
              />
            ) : null}
          </div>
        </main>
      </div>

      <footer className="status-bar">
        <span className="truncate" data-testid="status-workspace">
          {t('status.workspace', { name: workspaceName })}
        </span>
        {running === 0 ? (
          <span data-testid="status">{t('status.ready')}</span>
        ) : (
          <span data-testid="status">
            <RunStateBadge state="running" label={t('status.tasksRunning', { count: running })} />
          </span>
        )}
        <span className="status-end">{version === '' ? '' : t('status.version', { version })}</span>
      </footer>

      {dropping ? (
        <div className="drop-overlay" aria-hidden="true">
          {t('import.dropHint')}
        </div>
      ) : null}

      {inputsAutomation === undefined ? null : (
        <RunInputsDialog
          name={inputsAutomation.name}
          inputs={inputsOfFlow(inputsAutomation.blocks)}
          onRun={(values) => {
            setAskingInputs(undefined);
            void api.startAutomation(inputsAutomation.id, values).catch(report);
          }}
          onClose={() => {
            setAskingInputs(undefined);
          }}
          onError={report}
        />
      )}
      {question === 'running' ? (
        <Dialog
          title={t('tabs.runningTitle', { name: askingName })}
          onClose={() => {
            answerClose('cancel');
          }}
        >
          <p>{t('tabs.runningBody')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                answerClose('cancel');
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                answerClose('keep');
              }}
            >
              {t('tabs.keep')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                answerClose('stop');
              }}
            >
              {t('tabs.stop')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {question === 'unsaved' ? (
        <Dialog
          title={t('tabs.unsavedTitle', { name: askingName })}
          onClose={() => {
            answerClose('cancel');
          }}
        >
          <p>{t(askingTab?.kind === 'form' ? 'tabs.unsavedFormBody' : 'tabs.unsavedBody')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                answerClose('cancel');
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                answerClose('discard');
              }}
            >
              {t('tabs.discard')}
            </button>
          </div>
        </Dialog>
      ) : null}

      {modal?.kind === 'palette' ? (
        <CommandPalette
          commands={commands}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {modal?.kind === 'settings' ? (
        <SettingsView
          workspaceName={workspaceName}
          theme={theme}
          historyRunLimit={historyRunLimit}
          onTheme={changeTheme}
          onHistoryRunLimit={changeHistoryRunLimit}
          warnBeforeTests={warnBeforeTests}
          onWarnBeforeTests={changeWarnBeforeTests}
          onClearHistory={clearHistory}
          onPathVariablesChanged={() => {
            void reload().catch(report);
          }}
          onError={report}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {modal?.kind === 'workspaces' ? (
        <WorkspacesView
          list={workspaces}
          onSwitch={switchWorkspace}
          onRename={renameWorkspace}
          onRemove={removeWorkspace}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {modal?.kind === 'problems' ? (
        <Dialog
          title={t('problems.title')}
          className="dialog-wide"
          onClose={() => {
            setModal(undefined);
          }}
        >
          <p className="muted">{t('problems.body')}</p>
          <dl className="facts">
            {catalog.problems.map((problem) => (
              <div key={`${problem.scope}/${problem.folder}`}>
                <dt>{problem.folder}</dt>
                <dd>{problem.message}</dd>
              </div>
            ))}
          </dl>
          <div className="dialog-actions">
            <button
              type="button"
              className="primary"
              autoFocus
              onClick={() => {
                setModal(undefined);
              }}
            >
              {t('dialog.close')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {modal?.kind === 'about' ? (
        <Dialog
          title={t('about.title')}
          onClose={() => {
            setModal(undefined);
          }}
        >
          <p>{t('about.body', { version })}</p>
          <div className="dialog-actions">
            <button
              type="button"
              className="primary"
              autoFocus
              onClick={() => {
                setModal(undefined);
              }}
            >
              {t('about.close')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {modal?.kind === 'add' ? (
        <ToolForm
          mode="add"
          program={modal.proposal.path}
          workspaceName={workspaceName}
          initial={{
            name: modal.proposal.name,
            ...(modal.proposal.category === undefined ? {} : { category: modal.proposal.category }),
            ...(modal.proposal.interpreter === undefined
              ? {}
              : { interpreter: modal.proposal.interpreter }),
          }}
          onSubmit={(details, scope) => {
            register([{ ...details, program: modal.proposal.path }], [], scope);
          }}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {toolMenu === undefined ? null : (
        <ToolMenu
          tool={toolMenu.tool}
          x={toolMenu.x}
          y={toolMenu.y}
          running={summarizeRuns(runs, toolMenu.tool.key).running.length > 0}
          onAction={chooseInToolMenu}
          onClose={() => {
            setToolMenu(undefined);
            toolMenu.row.focus();
          }}
        />
      )}
      {modal?.kind === 'edit' ? (
        <ToolForm
          mode="edit"
          program={modal.tool.program}
          workspaceName={workspaceName}
          initial={{
            name: modal.tool.name,
            ...(modal.tool.category === undefined ? {} : { category: modal.tool.category }),
            ...(modal.tool.description === undefined
              ? {}
              : { description: modal.tool.description }),
            ...(modal.tool.interpreter === undefined
              ? {}
              : { interpreter: modal.tool.interpreter }),
          }}
          onSubmit={(details) => {
            const { id } = modal.tool;
            setModal(undefined);
            void api
              .updateTool(id, details)
              .then(reload)
              .then((list) => {
                showTool(id, true, list);
              })
              .catch(report);
          }}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {modal?.kind === 'remove' ? (
        <Dialog
          title={t('remove.title', { name: modal.tool.name })}
          onClose={() => {
            setModal(undefined);
          }}
        >
          <p>{t(modal.tool.scope === 'global' ? 'remove.bodyGlobal' : 'remove.body')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                setModal(undefined);
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              className="danger filled"
              onClick={() => {
                const { id } = modal.tool;
                setModal(undefined);
                void api.removeTool(id).then(reload).catch(report);
              }}
            >
              {t('remove.confirm')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {modal?.kind === 'remove-automation' ? (
        <Dialog
          title={t('automation.removeTitle', { name: modal.automation.name })}
          onClose={() => {
            setModal(undefined);
          }}
        >
          <p>{t('automation.removeBody')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                setModal(undefined);
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              className="danger filled"
              onClick={() => {
                const { id } = modal.automation;
                setModal(undefined);
                removeAutomation(id);
              }}
            >
              {t('automation.removeConfirm')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {modal?.kind === 'move' ? (
        <Dialog
          title={t(modal.tool.scope === 'global' ? 'move.toWorkspaceTitle' : 'move.toGlobalTitle', {
            name: modal.tool.name,
          })}
          onClose={() => {
            setModal(undefined);
          }}
        >
          <p>{t(modal.tool.scope === 'global' ? 'move.toWorkspaceBody' : 'move.toGlobalBody')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                setModal(undefined);
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const { id, scope } = modal.tool;
                setModal(undefined);
                void api
                  .setToolScope(id, scope === 'global' ? 'workspace' : 'global')
                  .then(reload)
                  .catch(report);
              }}
            >
              {t('move.confirm')}
            </button>
          </div>
        </Dialog>
      ) : null}
      {modal?.kind === 'create-workspace' ? (
        <WorkspaceNameDialog
          title={t('workspace.createTitle')}
          confirm={t('workspace.createConfirm')}
          onSubmit={createWorkspace}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
      {modal?.kind === 'review' ? (
        <ImportReview
          detection={modal.detection}
          workspaceName={workspaceName}
          onConfirm={register}
          onClose={() => {
            setModal(undefined);
          }}
        />
      ) : null}
    </div>
  );
}

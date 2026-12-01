import {
  GLOBAL_SCOPE,
  categoryKey,
  checkRuntime,
  detectPrograms,
  findVisibleTool,
  getWorkspace,
  groupByCategory,
  importManifests,
  listProfiles,
  listVisibleTools,
  locateProgram,
  manifestBesideProgram,
  manifestFileBeside,
  openManifestFile,
  readFormFile,
  moveCategory,
  moveTool,
  orderGroups,
  readCategoryLogos,
  readPathVariables,
  registerPrograms,
  removeCategoryLogo,
  removeProfile,
  removeTool,
  saveManifestFile,
  saveProfile,
  setCategoryLogo,
  toolKey,
  updateToolDetails,
  workspaceScope,
} from '@bildora/core';
import { outputOwnType, outputParts } from '@bildora/protocol';
import type {
  Detection,
  InstallScope,
  PathVariables,
  RegisteredTool,
  SecretStore,
  ToolGroup,
  ToolRegistry,
} from '@bildora/core';
import type {
  DetectionView,
  FormOpenFileInput,
  FormOpenFileView,
  FormOpenView,
  FormSaveInput,
  FormSaveView,
  OutputView,
  ProfileView,
  RegisterTools,
  RegistrationView,
  SaveProfileInput,
  ToolCatalog,
  ToolDetailsInput,
  ToolGroupView,
  ToolScopeChoice,
  ToolView,
} from '../shared/ipc-contract.js';
import { viewOfParameter } from '../shared/parameter-view.js';

type DeclaredManifest = Extract<RegisteredTool['manifest'], { level: 1 }>;
type DeclaredParameter = DeclaredManifest['parameters'][number];

/** An output with what it holds, so that the canvas can check what reads it. */
function viewOfOutput(
  output: DeclaredManifest['outputs'][number],
  parameters: readonly DeclaredParameter[],
): OutputView {
  const { name, description } = output;
  const type = outputOwnType(output, parameters);
  const fields = outputParts(output).map((part) => ({
    name: part.name,
    type: part.type,
    ...(part.description === undefined ? {} : { description: part.description }),
    ...(part.secret ? { secret: true as const } : {}),
  }));
  return {
    name,
    ...(description === undefined ? {} : { description }),
    ...(type === undefined ? {} : { type }),
    ...('path' in output && output.pick === 'folder' ? { pick: 'folder' as const } : {}),
    ...(fields.length === 0 ? {} : { fields }),
    ...('csv' in output
      ? {
          columns: output.columns.map((column) => ({
            name: column.name,
            type: column.type,
            ...(column.description === undefined ? {} : { description: column.description }),
          })),
        }
      : {}),
  };
}

function scopeChoice(scope: InstallScope): ToolScopeChoice {
  return scope.kind === 'global' ? 'global' : 'workspace';
}

async function viewOfTool(tool: RegisteredTool, pathVariables: PathVariables): Promise<ToolView> {
  const { manifest } = tool;
  const { id, name, level, category, description, interpreter, permissions } = manifest;
  return {
    key: toolKey(tool),
    id,
    scope: scopeChoice(tool.scope),
    name,
    level,
    ...(category === undefined ? {} : { category }),
    ...(description === undefined ? {} : { description }),
    ...(interpreter === undefined ? {} : { interpreter }),
    program: manifest.run.program,
    ...(manifest.level === 0
      ? {}
      : {
          parameters: manifest.parameters.map(viewOfParameter),
          outputs: manifest.outputs.map((output) => output.name),
          outputDetails: manifest.outputs.map((output) =>
            viewOfOutput(output, manifest.parameters),
          ),
          ...(manifest.stdin === undefined ? {} : { hasScript: true as const }),
        }),
    permissions,
    runtime: await checkRuntime(tool, { pathVariables }),
  };
}

async function viewOfGroup(
  { category, tools }: ToolGroup,
  logos: ReadonlyMap<string, string>,
  pathVariables: PathVariables,
): Promise<ToolGroupView> {
  const views = await Promise.all(tools.map((tool) => viewOfTool(tool, pathVariables)));
  const logo = category === undefined ? undefined : logos.get(categoryKey(category));
  return {
    ...(category === undefined ? {} : { category }),
    ...(logo === undefined ? {} : { logo }),
    tools: views,
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What the shell can do with installed tools. Rules stay in core; this only shapes the results. */
export class ToolService {
  private readonly registry: ToolRegistry;
  private readonly dataDir: string;
  private readonly secrets: SecretStore;
  private readonly workspaceId: () => string;

  /** `workspaceId` is asked on every call, because the user can switch at any time. */
  constructor(
    registry: ToolRegistry,
    dataDir: string,
    secrets: SecretStore,
    workspaceId: () => string,
  ) {
    this.registry = registry;
    this.dataDir = dataDir;
    this.secrets = secrets;
    this.workspaceId = workspaceId;
  }

  private scopeFor(choice: ToolScopeChoice): InstallScope {
    return choice === 'global' ? GLOBAL_SCOPE : workspaceScope(this.workspaceId());
  }

  /** Values from a file the user can edit. Unreadable, the tools using them say what is missing. */
  private pathVariables(): Promise<PathVariables> {
    return readPathVariables(this.dataDir).catch(() => new Map<string, string>());
  }

  private async categoryOrder(): Promise<readonly string[]> {
    const workspace = await getWorkspace(this.dataDir, this.workspaceId()).catch(() => undefined);
    return workspace?.layout.categoryOrder ?? [];
  }

  async catalog(): Promise<ToolCatalog> {
    const [{ tools, problems }, logos, pathVariables, order] = await Promise.all([
      listVisibleTools(this.registry, this.workspaceId()),
      // Logos are decoration: an unreadable file must never cost the user their tools.
      readCategoryLogos(this.dataDir).catch(() => new Map<string, string>()),
      this.pathVariables(),
      this.categoryOrder(),
    ]);
    const groups = orderGroups(groupByCategory(tools), order);
    return {
      groups: await Promise.all(groups.map((group) => viewOfGroup(group, logos, pathVariables))),
      problems: problems.map(({ folder, scope, message }) => ({
        folder,
        scope: scopeChoice(scope),
        message,
      })),
    };
  }

  /** The rail order with a category moved one place, or undefined if it cannot go that way. */
  async movedCategoryOrder(
    category: string,
    offset: -1 | 1,
  ): Promise<readonly string[] | undefined> {
    const [{ tools }, order] = await Promise.all([
      listVisibleTools(this.registry, this.workspaceId()),
      this.categoryOrder(),
    ]);
    const groups = groupByCategory(tools);
    const key = categoryKey(category);
    const named = orderGroups(groups, order).filter((group) => group.category !== undefined);
    const index = named.findIndex((group) => categoryKey(group.category ?? '') === key);
    const target = index + offset;
    return index === -1 || target < 0 || target >= named.length
      ? undefined
      : moveCategory(groups, order, category, offset);
  }

  async hasLogo(category: string): Promise<boolean> {
    const logos = await readCategoryLogos(this.dataDir);
    return logos.has(categoryKey(category));
  }

  async setLogo(category: string, source: string): Promise<void> {
    await setCategoryLogo(this.dataDir, category, source);
  }

  async removeLogo(category: string): Promise<void> {
    await removeCategoryLogo(this.dataDir, category);
  }

  /** Looks at paths only. Nothing is opened or executed. */
  async detect(paths: readonly string[], recursive = true): Promise<DetectionView> {
    const { tools } = await listVisibleTools(this.registry, this.workspaceId());
    const pathVariables = await this.pathVariables();
    const detection: Detection = await detectPrograms(paths, {
      recursive,
      registered: tools,
      pathVariables,
    });
    return detection;
  }

  async register(input: RegisterTools): Promise<RegistrationView> {
    const scope = this.scopeFor(input.scope);
    const { registered, failures } = await registerPrograms(this.registry, input.programs, scope);
    return { registeredIds: registered.map((tool) => tool.manifest.id), failures };
  }

  async importManifests(
    paths: readonly string[],
    choice: ToolScopeChoice,
  ): Promise<RegistrationView> {
    const scope = this.scopeFor(choice);
    const { registered, failures } = await importManifests(this.registry, paths, scope);
    return { registeredIds: registered.map((tool) => tool.manifest.id), failures };
  }

  async profiles(toolId: string): Promise<readonly ProfileView[]> {
    return listProfiles(await this.get(toolId));
  }

  /** Saves a profile. The answer names which secrets are set, and holds none of them. */
  async saveProfile({ toolId, id, name, values, secrets }: SaveProfileInput): Promise<ProfileView> {
    return saveProfile(await this.get(toolId), { id, name, values, secrets }, this.secrets);
  }

  async removeProfile(toolId: string, id: string): Promise<void> {
    await removeProfile(await this.get(toolId), id, this.secrets);
  }

  async update(id: string, details: ToolDetailsInput): Promise<void> {
    const { scope } = await this.get(id);
    await updateToolDetails(this.registry, id, details, scope);
  }

  /** Moves a tool to a scope. Nothing happens if it is there already. */
  async setScope(tool: RegisteredTool, choice: ToolScopeChoice): Promise<void> {
    if (choice !== scopeChoice(tool.scope)) {
      const target = this.scopeFor(choice);
      await moveTool(this.registry, tool.manifest.id, tool.scope, target, this.secrets);
    }
  }

  async get(id: string): Promise<RegisteredTool> {
    const tool = await findVisibleTool(this.registry, this.workspaceId(), id);
    if (tool === undefined) {
      throw new Error(`Tool "${id}" is not installed`);
    }
    return tool;
  }

  async remove(tool: RegisteredTool): Promise<void> {
    await removeTool(this.registry, tool.manifest.id, this.secrets, tool.scope);
  }

  /**
   * What the form editor starts from: the `tool.yaml` beside the program when it is this tool's,
   * with the program as Bildora knows it, or else the manifest Bildora stored.
   */
  async openForm(id: string): Promise<FormOpenView> {
    const tool = await this.get(id);
    const { program } = tool.manifest.run;
    const path = manifestFileBeside(program, await this.pathVariables());
    const opened = path === undefined ? undefined : await openManifestFile(path, { id, program });
    if (opened === undefined) return { manifest: tool.manifest };
    const manifest = { ...opened.manifest, run: { ...opened.manifest.run, program } };
    return { manifest, opened: { path: opened.path, text: opened.text } };
  }

  /** Writes a form's `tool.yaml` beside its program. A file the editor did not open is kept. */
  /**
   * Writes a form's `tool.yaml` beside its program and registers the tool from it as level 1, in
   * the scope it has. A file the editor did not open is kept unless `replace` says otherwise.
   */
  async saveForm({ toolId, manifest, opened, replace }: FormSaveInput): Promise<FormSaveView> {
    const tool = await this.get(toolId);
    // Profiles, secrets and automation blocks find the tool by its id, so a form never changes it.
    if (manifest['id'] !== toolId) {
      throw new Error(`The form of tool "${toolId}" must keep its id`);
    }
    const path = await this.formFile(manifest);
    if (path === undefined) return { status: 'no-folder' };
    const result = await saveManifestFile(path, manifestBesideProgram(manifest), {
      ...(opened === undefined ? {} : { opened }),
      replace: replace === true,
    });
    if (!result.saved) return { status: 'exists', path };
    const { failures } = await importManifests(this.registry, [path], tool.scope);
    const [failure] = failures;
    if (failure !== undefined) throw new Error(failure.message);
    return { status: 'saved', path, text: result.text };
  }

  /**
   * Opens the `tool.yaml` beside a form's program in the editor, in place of its draft, when that
   * file is this tool's form; otherwise says why not.
   */
  async openFormFile({ toolId, manifest }: FormOpenFileInput): Promise<FormOpenFileView> {
    const path = await this.formFile(manifest);
    const run = manifest['run'];
    const program = isRecord(run) && typeof run['program'] === 'string' ? run['program'] : '';
    if (path === undefined) return { status: 'refused', refused: 'missing' };
    const read = await readFormFile(path, { id: toolId, program });
    if ('refused' in read) return { status: 'refused', ...read };
    return {
      status: 'opened',
      // The program as the draft names it, since the file names it by its file name alone.
      manifest: { ...read.manifest, run: { ...read.manifest.run, program } },
      opened: { path: read.path, text: read.text },
    };
  }

  /** Where a draft's `tool.yaml` goes: its program's folder, if Bildora can tell which. */
  private async formFile(manifest: Readonly<Record<string, unknown>>): Promise<string | undefined> {
    const run = manifest['run'];
    const program = isRecord(run) ? run['program'] : undefined;
    return typeof program === 'string'
      ? manifestFileBeside(program, await this.pathVariables())
      : undefined;
  }

  /** Where the tool's program is on this machine, if it can be found. Nothing is run. */
  async programPath(id: string): Promise<string | undefined> {
    const tool = await findVisibleTool(this.registry, this.workspaceId(), id);
    return tool === undefined
      ? undefined
      : locateProgram(tool, { pathVariables: await this.pathVariables() });
  }
}

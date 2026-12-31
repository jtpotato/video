/** @layout Dev preview endpoint that opens the active scene's entry file in VS Code */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';

import { loadSceneRegistry } from './scenes.ts';

export const OPEN_ROUTE = '/__preview/open';

const SCENE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const LAUNCH_GRACE_MS = 1500;
const VSCODE_UNAVAILABLE =
  'VS Code is not installed or the `code` command is not on PATH on the dev server machine';

export interface OpenCommand {
  command: string;
  args: string[];
  label: string;
}

export interface ResolvedSceneFile {
  name: string;
  entry: string;
  path: string;
}

export interface PreviewOpenOptions {
  root: string;
  platform?: NodeJS.Platform;
  which?: (name: string) => string | undefined;
  launch?: (target: OpenCommand) => Promise<void>;
}

export interface PreviewOpenServer {
  handle(request: Request): Promise<Response | undefined>;
}

class PreviewOpenError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function resolveSceneFile(root: string, requested?: string): ResolvedSceneFile {
  const registry = loadSceneRegistry(root);
  const name = requested ?? registry.defaultScene;
  if (!SCENE_NAME.test(name)) {
    throw new PreviewOpenError(400, `Invalid scene name "${name}"`);
  }
  const scene = registry.scenes.find((item) => item.name === name);
  if (!scene) {
    const available = registry.scenes.map((item) => item.name).join(', ');
    throw new PreviewOpenError(400, `Unknown scene "${name}" (available: ${available})`);
  }
  const rootPath = resolve(root);
  const path = resolve(rootPath, scene.entry);
  if (!path.startsWith(`${rootPath}${sep}`)) {
    throw new PreviewOpenError(400, `Scene "${name}" entry must stay inside the project`);
  }
  if (!existsSync(path)) {
    throw new PreviewOpenError(404, `Missing video entry "${scene.entry}" for scene "${name}"`);
  }
  return { name, entry: scene.entry, path };
}

export function openCommands(
  file: string,
  options: { platform?: NodeJS.Platform; which?: (name: string) => string | undefined } = {},
): OpenCommand[] {
  const platform = options.platform ?? process.platform;
  const which = options.which ?? ((name: string) => Bun.which(name) ?? undefined);
  const commands: OpenCommand[] = [];
  const code = which('code');
  if (code) {
    commands.push({ command: code, args: ['-r', file], label: 'code -r' });
  }
  if (platform === 'darwin') {
    const open = which('open');
    if (open) {
      commands.push({
        command: open,
        args: ['-a', 'Visual Studio Code', file],
        label: 'open -a "Visual Studio Code"',
      });
    }
  }
  return commands;
}

function launchDetached(target: OpenCommand): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(target.command, target.args, {
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });
    let settled = false;
    const settle = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
        return;
      }
      resolvePromise();
    };
    const timer = setTimeout(() => {
      child.unref();
      child.stderr?.destroy();
      settle();
    }, LAUNCH_GRACE_MS);
    timer.unref?.();
    child.once('error', (error) => settle(error));
    child.once('exit', (code) => {
      const detail = stderr.trim();
      const reason = detail || `${target.label} exited with code ${code ?? 'unknown'}`;
      settle(code === 0 ? undefined : new Error(reason));
    });
  });
}

async function launchFirst(
  commands: OpenCommand[],
  launch: (target: OpenCommand) => Promise<void>,
): Promise<OpenCommand> {
  if (commands.length === 0) {
    throw new PreviewOpenError(503, `Could not open VS Code: ${VSCODE_UNAVAILABLE}`);
  }
  const failures: string[] = [];
  for (const target of commands) {
    try {
      await launch(target);
      return target;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${target.label}: ${message}`);
    }
  }
  throw new PreviewOpenError(503, `Could not open VS Code: ${failures.join('; ')}`);
}

async function readSceneOption(request: Request): Promise<string | undefined> {
  const text = await request.text();
  if (!text.trim()) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PreviewOpenError(400, 'Request body must be JSON');
  }
  const scene = (parsed as { scene?: unknown } | null)?.scene;
  if (scene === undefined) {
    return undefined;
  }
  if (typeof scene !== 'string' || scene.length === 0) {
    throw new PreviewOpenError(400, 'scene must be a non-empty string');
  }
  return scene;
}

class PreviewOpenService implements PreviewOpenServer {
  private readonly root: string;
  private readonly platform: NodeJS.Platform;
  private readonly which: (name: string) => string | undefined;
  private readonly launch: (target: OpenCommand) => Promise<void>;

  constructor(options: PreviewOpenOptions) {
    this.root = resolve(options.root);
    this.platform = options.platform ?? process.platform;
    this.which = options.which ?? ((name) => Bun.which(name) ?? undefined);
    this.launch = options.launch ?? launchDetached;
  }

  private commands(file: string): OpenCommand[] {
    return openCommands(file, { platform: this.platform, which: this.which });
  }

  private status(url: URL): Response {
    const scene = resolveSceneFile(this.root, url.searchParams.get('scene') ?? undefined);
    const commands = this.commands(scene.path);
    const available = commands.length > 0;
    return json({
      available,
      scene: scene.name,
      file: scene.entry,
      command: commands[0]?.label,
      reason: available ? undefined : VSCODE_UNAVAILABLE,
    });
  }

  private async open(request: Request): Promise<Response> {
    const scene = resolveSceneFile(this.root, await readSceneOption(request));
    const target = await launchFirst(this.commands(scene.path), this.launch);
    return json({ ok: true, scene: scene.name, file: scene.entry, command: target.label });
  }

  private async route(request: Request, url: URL): Promise<Response> {
    if (request.method === 'GET') {
      return this.status(url);
    }
    if (request.method === 'POST') {
      return this.open(request);
    }
    return json({ error: 'Method not allowed' }, 405);
  }

  async handle(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (url.pathname !== OPEN_ROUTE && url.pathname !== `${OPEN_ROUTE}/`) {
      return undefined;
    }
    try {
      return await this.route(request, url);
    } catch (error) {
      if (error instanceof PreviewOpenError) {
        return json({ error: error.message }, error.status);
      }
      const message = error instanceof Error ? error.message : String(error);
      return json({ error: message }, 500);
    }
  }
}

export function createPreviewOpenServer(options: PreviewOpenOptions): PreviewOpenServer {
  return new PreviewOpenService(options);
}

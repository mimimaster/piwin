#!/usr/bin/env node
/**
 * Smoke: run bundled host-serve.mjs with --mock and expect a host/status JSONL line.
 * Requires `pnpm bundle:host` first.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirArgIdx = process.argv.indexOf('--dir');
const distDir =
  dirArgIdx !== -1 && process.argv[dirArgIdx + 1]
    ? resolve(root, process.argv[dirArgIdx + 1])
    : join(root, 'dist-host');
const hostServe = join(distDir, 'host-serve.mjs');
const assetsRoot = join(distDir, 'bundled-assets');

/**
 * Vendor implementation that must never be bundled: the Host serves adapters
 * through the installable plugin protocol, so ACP/xAI code lives in the
 * adapter artifact only. Legacy *recognition* strings (the v1 recipe id) are
 * allowed; these are implementation markers.
 */
const FORBIDDEN_BUNDLE_MARKERS = [
  'AcpClient',
  'JsonRpcConnection',
  'GROK_DROPPED_NOTIFICATION_METHODS',
  'normalizeGrokMediaPresentation',
  'projectGrokTurn',
  'projectGrokWorkflow',
  'grok-session-handle',
  'createGrokProcessTransport',
  '_x.ai/',
];

async function assertNoVendorImplementation() {
  // Lazy command chunks carry implementation too; inspect every emitted module.
  const modules = (await readdir(dirname(hostServe))).filter((name) => name.endsWith('.mjs'));
  const sources = await Promise.all(modules.map((name) => readFile(join(dirname(hostServe), name), 'utf8')));
  const found = FORBIDDEN_BUNDLE_MARKERS.filter((marker) => sources.some((source) => source.includes(marker)));
  if (found.length > 0) {
    console.error(`[smoke-bundled-host] vendor implementation in bundle: ${found.join(', ')}`);
    return false;
  }
  console.log('[smoke-bundled-host] ok bundle carries no vendor implementation');
  try {
    await access(join(assetsRoot, 'agents', 'grok'));
    console.error('[smoke-bundled-host] bundled Grok adapter must not ship with the Host');
    return false;
  } catch {
    // Absent is the required state.
  }
  return true;
}

async function assertEditionLayout() {
  const manifestPath = join(assetsRoot, 'distribution-manifest.json');
  let edition = 'full';
  try {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (parsed.edition === 'standard' || parsed.edition === 'full') {
      edition = parsed.edition;
    }
  } catch {
    return true;
  }

  // Core skills & externals must exist in BOTH standard and full.
  const requiredCore = [
    join(assetsRoot, 'skills/writing-plans/SKILL.md'),
    join(assetsRoot, 'skills/subagent-driven-development/SKILL.md'),
    join(distDir, 'node_modules/@earendil-works/pi-coding-agent/package.json'),
    join(distDir, 'node_modules/node-pty/package.json'),
    join(distDir, 'node_modules/playwright-core/package.json'),
    join(distDir, 'node_modules/@medv/finder/package.json'),
  ];
  for (const reqPath of requiredCore) {
    try {
      await access(reqPath);
    } catch {
      console.error(`[smoke-bundled-host] missing required Core artifact in ${edition}: ${reqPath}`);
      return false;
    }
  }

  if (edition === 'standard') {
    const forbiddenStandardPaths = [
      join(assetsRoot, 'skills/imagegen'),
      join(assetsRoot, 'skills/videogen'),
      join(assetsRoot, 'skills/generate-flashcards'),
      join(assetsRoot, 'skills/llm-wiki'),
      join(assetsRoot, 'agent-host/bundled-extensions/llm-wiki.ts'),
      join(assetsRoot, 'theme/bundled'),
      join(assetsRoot, 'pet/bundled'),
    ];
    for (const forbidden of forbiddenStandardPaths) {
      try {
        await access(forbidden);
        console.error(
          `[smoke-bundled-host] optional module artifact leaked into standard bundle: ${forbidden}`,
        );
        return false;
      } catch {
        // Absent is required.
      }
    }

    // Verify physical code splitting: standard Host JS chunks must not bundle
    // optional module implementations (ADR 0106).
    const mjsFiles = (await readdir(distDir)).filter((name) => name.endsWith('.mjs'));
    const jsSources = await Promise.all(mjsFiles.map((name) => readFile(join(distDir, name), 'utf8')));
    const forbiddenCodeMarkers = [
      'HealthSummaryService',
      'createFolderRag',
      'createNoteStore',
      'createCardStore',
      'createPetStateStore',
      'runMatchingHooks',
      'buildImageGenTool',
      'buildVideoGenTool',
      'composeExternalAgentBackend',
    ];
    const leakedMarkers = forbiddenCodeMarkers.filter((marker) =>
      jsSources.some((source) => source.includes(marker)),
    );
    if (leakedMarkers.length > 0) {
      console.error(
        `[smoke-bundled-host] optional module code leaked into standard Host bundle: ${leakedMarkers.join(', ')}`,
      );
      return false;
    }
  }

  console.log(`[smoke-bundled-host] ok edition layout verified (${edition})`);
  return true;
}

async function main() {
  try {
    await access(hostServe);
  } catch {
    console.error(`${hostServe} missing — run \`pnpm bundle:host\` first`);
    process.exit(2);
  }

  if (!(await assertNoVendorImplementation())) process.exit(1);
  if (!(await assertEditionLayout())) process.exit(1);

  const isolatedRoot = await mkdtemp(join(tmpdir(), 'piwin-bundled-host-'));
  // The launcher may itself be the bundled Desktop (PIWIN_DESKTOP_BUNDLED=1,
  // PIWIN_ROOT=~/.piwin). The smoke owns its isolation, so it must not inherit
  // either variable — otherwise it fights the running app for the real root.
  const env = { ...process.env, PIWIN_MOCK: '1', PIWIN_ROOT: isolatedRoot,
    PIWIN_BUNDLED_ASSETS_ROOT: assetsRoot, NODE_PATH: join(distDir, 'node_modules') };
  delete env.PIWIN_DESKTOP_BUNDLED;
  delete env.PIWIN_EDITION;
  env.PIWIN_PI_AGENT_DIR = join(isolatedRoot, 'pi-agent');
  const child = spawn(process.execPath, [hostServe, 'host', 'serve', '--mode', 'sdk', '--mock'], {
    cwd: distDir,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // A failed spawn has no exit event. Fail closed even if Node otherwise
  // drains the event loop before a matching response arrives.
  process.exitCode = 1;
  child.once('error', (error) => {
    console.error('[smoke-bundled-host] spawn failed:', error.message);
  });
  child.stdin.on('error', (error) => {
    console.error('[smoke-bundled-host] stdin error:', error.message);
  });
  let sawStatusPush = false;
  let sawStatusResponse = false;
  const timeout = setTimeout(() => {
    console.error('timeout waiting for host/status');
    child.kill('SIGKILL');
  }, 20_000);

  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      // Accept host/status, an embedded status inside event/push frames, a
      // batched push frame, or any status-like payload.
      const containsStatus =
        msg.type === 'host/status' ||
        (msg.type === 'event' && msg.event?.type === 'host/status') ||
        (msg.type === 'push' && msg.push?.type === 'host/status') ||
        (msg.type === 'push/batch' &&
          Array.isArray(msg.items) &&
          msg.items.some((item) => item?.push?.type === 'host/status')) ||
        msg.ready === true;
      if (containsStatus || (typeof msg.ready === 'boolean' && msg.mock === true)) {
        sawStatusPush = true;
        console.log('[smoke-bundled-host] ok status-like:', line.slice(0, 200));
      }
      if (msg.type === 'response' && msg.command === 'host/status' && msg.success === true) {
        const browser = msg.data?.modules?.modules?.find((module) => module.id === 'browser');
        sawStatusResponse = msg.data?.capabilities?.browser === true &&
          browser?.installOrigin === 'bundled' && browser.effectiveEnabled === true;
        if (!sawStatusResponse) {
          console.error('[smoke-bundled-host] native Browser not active in packaged Host status');
        } else {
          console.log('[smoke-bundled-host] ok host/status + native Browser:', line.slice(0, 200));
        }
        clearTimeout(timeout);
        child.kill('SIGTERM');
      }
    } catch {
      // ignore non-JSON
    }
  });

  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  // Host JSONL accepts a HostCommand directly, not a nested transport frame.
  const sendStatus = setTimeout(() => {
    try {
      child.stdin.write(
        JSON.stringify({
          type: 'host/status',
          id: 'smoke-1',
        }) + '\n',
      );
    } catch {
      // ignore
    }
  }, 500);

  child.once('close', (code) => {
    clearTimeout(sendStatus);
    clearTimeout(timeout);
    void rm(isolatedRoot, { recursive: true, force: true })
      .then(() => {
        if (sawStatusPush && sawStatusResponse) {
          process.exit(0);
        }
        console.error(
          'host exited code=' + code +
            ' without a valid host/status exchange (push=' + sawStatusPush +
            ', response=' + sawStatusResponse + ')',
        );
        process.exit(1);
      })
      .catch((error) => {
        console.error('failed to clean bundled-host smoke root', error);
        process.exit(1);
      });
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import { join, resolve } from 'node:path';
import { build } from 'esbuild';

/**
 * When building `standard` edition, redirect `bundled-module-loader`, optional
 * leaf exports re-exported by `@piwin/host-runtime` and self-contained optional
 * CLI commands away from the Standard bundle. Host-owned
 * operations and the native browser remain usable through their real entry.
 */
export function createStandardModulePrunePlugin(root) {
  const stubPath = resolve(
    root,
    'packages/host-runtime/src/modules/bundled-module-loader-standard.ts',
  );
  const leafStubs = new Map([
    [
      'packages/host-runtime/src/flashcard-tools.ts',
      'export function buildFlashcardTools() { return []; }\n',
    ],
    [
      'packages/host-runtime/src/notes-tools.ts',
      'export function buildNotesTools() { return []; }\n',
    ],
    [
      'packages/host-runtime/src/notes-write-service.ts',
      "const err = () => { throw new Error('Optional module \"knowledge\" is not installed.'); };\n" +
        'export const writeNoteAndReindex = err;\n' +
        'export const updateNoteAndReindex = err;\n' +
        'export const deleteNoteAndReindex = err;\n',
    ],
    [
      'packages/host-runtime/src/wiki-service.ts',
      "export const WIKI_KNOWLEDGE_BASE_NAME = 'wiki';\n" +
        "export async function ensureWikiInitialized() { return ''; }\n" +
        'export async function listWikiConcepts() { return []; }\n' +
        "export async function readWikiIndex() { return ''; }\n" +
        'export async function appendWikiLog() {}\n',
    ],
    [
      'packages/host-runtime/src/knowledge-base-service.ts',
      'export class KnowledgeBaseCommandError extends Error {}\n' +
        'export async function assertKnownKnowledgeBaseIds() { throw new KnowledgeBaseCommandError("knowledge module not installed"); }\n' +
        'export async function readMountedKnowledgeBaseNames() { return []; }\n',
    ],
    [
      'apps/cli/src/notes-command.ts',
      'export async function commandNotes() { throw new Error("This legacy offline CLI command ships in Full. In Standard, restore Knowledge under Settings > Official Modules and use its Desktop workspace."); }\n',
    ],
    [
      'apps/cli/src/cards-command.ts',
      'export async function commandCards() { throw new Error("This legacy offline CLI command ships in Full. In Standard, restore Study under Settings > Official Modules and use its Desktop workspace."); }\n',
    ],
    [
      'apps/cli/src/doccards-command.ts',
      'export async function commandDocCards() { throw new Error("This legacy offline CLI command ships in Full. In Standard, restore Knowledge under Settings > Official Modules and use its Desktop workspace."); }\n',
    ],
  ]);

  const optionalPackageStubs = new Map([
    [
      '@piwin/pet',
      'export async function listPets() { return { pets: [], activePetId: null }; }\n',
    ],
  ]);

  return {
    name: 'piwin-standard-module-prune',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /bundled-module-loader(\.(js|ts))?$/ }, (args) => {
        if (args.importer.includes('bundled-module-loader-standard')) {
          return undefined;
        }
        return { path: stubPath };
      });

      pluginBuild.onResolve({ filter: /^@piwin\/pet$/ }, (args) => ({
        path: args.path,
        namespace: 'piwin-standard-pkg-stub',
      }));

      pluginBuild.onLoad({ filter: /.*/, namespace: 'piwin-standard-pkg-stub' }, (args) => ({
        contents: optionalPackageStubs.get(args.path) ?? '',
        loader: 'js',
      }));

      pluginBuild.onResolve(
        {
          filter:
            /(flashcard-tools|notes-tools|notes-write-service|wiki-service|knowledge-base-service|notes-command|cards-command|doccards-command)(\.(js|ts))?$/,
        },
        async (args) => {
          if (args.pluginData?.skipLeafPrune) {
            return undefined;
          }
          const resolved = await pluginBuild.resolve(args.path, {
            resolveDir: args.resolveDir,
            kind: args.kind,
            pluginData: { skipLeafPrune: true },
          });
          if (resolved.errors.length > 0 || !resolved.path) {
            return undefined;
          }
          const norm = resolved.path.replaceAll('\\', '/');
          for (const suffix of leafStubs.keys()) {
            if (norm.endsWith(`/${suffix}`)) {
              return {
                path: resolved.path,
                namespace: 'piwin-standard-leaf-stub',
                pluginData: { suffix },
              };
            }
          }
          return undefined;
        },
      );

      pluginBuild.onLoad({ filter: /.*/, namespace: 'piwin-standard-leaf-stub' }, (args) => {
        const suffix = args.pluginData.suffix;
        return {
          contents: leafStubs.get(suffix) ?? '',
          loader: 'ts',
          resolveDir: join(root, 'packages/host-runtime/src'),
        };
      });
    },
  };
}

/** Keep unused Host commands and their external imports out of attached CLI startup. */
export function bundleCliEntry({ root, outdir, external, edition = 'full' }) {
  return build({
    entryPoints: { 'host-serve': join(root, 'apps/cli/src/index.ts') },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outdir,
    splitting: true,
    chunkNames: 'cli-chunk-[hash]',
    // Workers and native module resolution use import.meta.url's directory.
    // Keep chunks beside the entry instead of introducing a nested directory.
    outExtension: { '.js': '.mjs' },
    metafile: true,
    packages: 'bundle',
    external,
    plugins: edition === 'standard' ? [createStandardModulePrunePlugin(root)] : [],
    banner: {
      js: "import { createRequire as __piwinCreateRequire } from 'node:module'; const require = __piwinCreateRequire(import.meta.url);",
    },
    logLevel: 'info',
  });
}

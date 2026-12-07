/**
 * Artifact 功能的公共配置、能力计算、体积上限、代码围栏语言别名和模型提示词协议。
 * 供 Host 组装提示词、Desktop/CLI 判断渲染开关以及 `@piwin/artifact` 沙箱运行时共同使用。
 */
/**
 * Artifact constants, configuration types, and model-facing protocol
 * shared across packages. Renderer runtime lives in @piwin/artifact.
 */

import { formatArtifactComponentKitReference } from './artifact-component-kit.js';
import { formatArtifactDiagramKitReference } from './artifact-diagram-kit.js';
import { formatArtifactInteractKitReference } from './artifact-interact-kit.js';
import { formatArtifactReportKit } from './artifact-report-kit.js';
import { formatArtifactVizKitReference } from './artifact-viz-kit.js';

// ---------------------------------------------------------------------------
// Artifact configuration (PiwinConfig.artifact)
// ---------------------------------------------------------------------------

/**
 * 控制 Agent 何时主动生成 Artifact：
 * - `automatic`：模型按内容决定输出普通 Markdown、Inline 卡片还是右侧 Canvas 面板
 * - `explicit-only`：只在用户明确提出需求时生成（如“画个交互图”“做个页面原型”）
 */
/**
 * Controls when the agent proactively generates artifacts.
 *
 * - `automatic`: the agent decides based on content value whether to use
 *   Markdown, an inline artifact, or a canvas artifact.
 * - `explicit-only`: artifacts are only produced when the user explicitly
 *   requests one (e.g. "make an artifact", "visualize this", "interactive page").
 */
export type ArtifactTriggerMode = 'automatic' | 'explicit-only';

/**
 * Artifact 决策提示词的来源：
 * - `default`：使用 piwin 内置标准决策提示词，随版本自动更新
 * - `custom`：用用户填写的 `customPrompt` 替换内置决策段落
 */
/**
 * Whether the built-in or user-authored decision prompt is used.
 *
 * - `default`: piwin maintains the canonical prompt; upgrades apply automatically.
 * - `custom`: the user's text in `customPrompt` replaces the decision section.
 */
export type ArtifactPromptMode = 'default' | 'custom';

/** Artifact 在界面中的展示位置（写在代码围栏属性里）：`inline` 嵌在对话流中，`canvas` 打开在右侧画布面板。 */
/** Where an artifact is rendered in the product UI. Declared in the fence. */
export type ArtifactSurface = 'inline' | 'canvas';

/**
 * 按会话场景区分 Artifact 开关的键，与 `SessionScope.kind` 一一对应，确保 Host 和 Desktop 的判断一致：
 * - `general`：通用对话（素笺 / 无仓库目录）
 * - `project`：项目目录内的代码会话
 */
/**
 * Product-level artifact configuration stored under `~/.piwin/config.json`.
 */
/**
 * Session scope key for the per-scope Artifact switches. Mirrors
 * `SessionScope.kind` so Host compilation and Desktop rendering classify a
 * session exactly the same way:
 *
 * - `general` — Conversation chat (素笺 / No Repo), a general-scope session.
 * - `project` — Agent chat, a session inside a project folder.
 */
export type ArtifactScopeKey = 'general' | 'project';

/** 单个会话场景下各展示区域的启用开关。 */
/** Per-surface switches inside one scope. */
export type ArtifactSurfaceSwitches = {
  /** 是否允许在对话流里内联渲染 Inline Artifact（如对比表、小图表）。 */
  /** Inline Artifacts rendered in the chat column. */
  inline: boolean;
  /** 是否允许在右侧画布面板打开 Canvas Artifact（如审查报告、完整原型）。 */
  /** Right-side Canvas Artifacts. */
  canvas: boolean;
};

/** 按会话场景（`general` / `project`）分别配置的展示开关；旧配置缺少某项时按出厂默认值补齐。 */
/** Per-scope surface switches. A missing entry keeps every surface on. */
export type ArtifactScopesConfig = Record<ArtifactScopeKey, ArtifactSurfaceSwitches>;

/**
 * 结合总开关与当前会话场景开关计算出的最终可用 Artifact 能力。
 * 当总开关关闭，或当前场景下 `inline` 与 `canvas` 都关闭时，`enabled` 必为 `false`。
 */
/**
 * Effective Artifact capability for one session/generation: the master switch
 * intersected with the session's scope switches. `enabled` is false when the
 * master switch is off or when the scope has no surface left.
 */
export type ResolvedArtifactCapability = {
  enabled: boolean;
  inline: boolean;
  canvas: boolean;
};

/** 全部 Artifact 展示区域均关闭的常量配置。 */
/** No Artifact surface at all. */
export const DISABLED_ARTIFACT_CAPABILITY: ResolvedArtifactCapability = {
  enabled: false,
  inline: false,
  canvas: false,
};

/** Inline 与 Canvas 均开启的常量配置（出厂默认及独立调用时的回退值）。 */
/** Every surface on — the shipped default and the isolated-caller fallback. */
export const FULL_ARTIFACT_CAPABILITY: ResolvedArtifactCapability = {
  enabled: true,
  inline: true,
  canvas: true,
};

/**
 * 存储在 `~/.piwin/config.json`（`PiwinConfig.artifact`）里的全局 Artifact 配置。
 */
export type ArtifactConfig = {
  /** 总开关；关闭后不再向模型注入 Artifact 提示词，也不走沙箱解析和渲染流程。 */
  /** Master switch. When false, no artifact prompt is injected and the heavy path is disabled. */
  enabled: boolean;
  /**
   * 总开关之下的分场景展示开关（如项目会话默认只开 Canvas）；可选，用于兼容旧版 `config.json`。
   */
  /**
   * Per-scope surface switches below the master switch. Optional so older
   * `config.json` files keep working: a missing scope or surface means "on".
   */
  scopes?: ArtifactScopesConfig;
  /** 触发方式：模型自主判断（`automatic`）或只在用户明确要求时生成（`explicit-only`）。 */
  /** Proactive vs. explicit-only artifact generation. */
  triggerMode: ArtifactTriggerMode;
  /** 决策提示词配置（控制何时生成 Artifact 以及放到 Inline 还是 Canvas）。 */
  /** Decision prompt configuration (trigger + surface routing). */
  decisionPrompt: {
    mode: ArtifactPromptMode;
    /** 仅在 `mode === 'custom'` 时使用；为空或纯空白时自动回退到内置默认提示词。 */
    /** Used only when mode is 'custom'. Empty string falls back to default. */
    customPrompt: string;
  };
  /** 单个 Artifact 源码的最大字节数限制，防止超大内容拖垮解析和沙箱。 */
  /** Security byte cap for artifact evaluation. */
  maxBytes: number;
  /**
   * 为 `true`（默认）时拦截外部 `<script src>` 并阻止渲染；若 `blockExternalResources` 已为 `true` 则已包含此限制。
   */
  /**
   * When true (default), an external `<script src>` blocks render.
   * Ignored when {@link blockExternalResources} is also true — that already
   * covers scripts.
   */
  blockExternalScripts?: boolean;
  /** 为 `true`（默认）时拦截所有外部网络资源请求（如外链图片、字体、脚本）并阻止渲染。 */
  /** When true (default), any external resource blocks render. */
  blockExternalResources?: boolean;
  /**
   * 内部风格开关（不在设置页展示）：`model` 允许模型选用 `style="expressive"`，`host-only` 强制全部采用宿主风格。
   */
  /**
   * Internal switch, not in Settings. `model` (default) lets the model pick
   * `style="expressive"`; `host-only` renders everything under host style.
   */
  styleModes?: ArtifactStyleModes;
};

/** Artifact 视觉风格开关：`model` 允许模型自行选用 `style="expressive"`，`host-only` 强制统一使用宿主风格。 */
export type ArtifactStyleModes = 'model' | 'host-only';

// ---------------------------------------------------------------------------
// Artifact language aliases and runtime constants
// ---------------------------------------------------------------------------

/** 要求模型输出的标准 HTML Artifact 代码围栏语言名（`artifact-html`）；历史兼容别名不写入提示词。 */
/** Canonical model-output fence language. Parser-input aliases are not prompt-facing. */
export const CANONICAL_ARTIFACT_LANGUAGE = 'artifact-html' as const;

/** 解析器识别的 HTML Artifact 围栏语言别名列表（包含标准名 `artifact-html` 和历史兼容名如 `ui-html`）。 */
export const ARTIFACT_LANGUAGE_ALIASES = [
  CANONICAL_ARTIFACT_LANGUAGE,
  'artifact_html',
  'ui-html',
  'ui_html',
  'html-artifact',
] as const;

/** 可直接作为原生 HTML Artifact 识别的围栏语言名（`html`、`htm`）。 */
export const NATIVE_HTML_ARTIFACT_LANGUAGES = ['html', 'htm'] as const;

/** 可直接作为原生 SVG Artifact 识别的围栏语言名（`svg`）。 */
export const NATIVE_SVG_ARTIFACT_LANGUAGES = ['svg'] as const;

/** 默认单个 Artifact 源码体积上限（100 KiB）。 */
export const DEFAULT_MAX_ARTIFACT_BYTES = 100 * 1024;

/** 完整沙箱 HTML 文档的体积上限（2 MiB，包含内嵌图片、运行时脚本和主题样式）。 */
/** Complete sandbox document, including embedded media and runtime/theme. */
export const MAX_ARTIFACT_DOCUMENT_BYTES = 2 * 1024 * 1024;

/** 按需向模型返回 Artifact 规则与内置套件语法的 Host 工具名（`artifact_instructions`）。 */
/** Host tool that returns the decision policy + runtime contract on demand. */
export const ARTIFACT_INSTRUCTIONS_TOOL_NAME = 'artifact_instructions' as const;

/**
 * 客户端在 `PromptInput.artifactKit` 上声明的渲染器版本号（`1` 表示支持扩展主题变量、`style` 与内置套件的 v14 规则）。
 */
/**
 * Renderer generation a shell advertises on `PromptInput.artifactKit`.
 * 1 = renders runtime contract v14 (extended tokens, `style`, built-in kit).
 */
export const ARTIFACT_KIT_VERSION = 1 as const;

/** Kit v1 内置图标名称列表（如 `check`、`code`、`git`）；`@piwin/artifact` 必须精确实现这里的全部图标（由测试校验）。 */
/** Kit v1 icon names; `@piwin/artifact` draws exactly this set (checked by test). */
export const ARTIFACT_KIT_V1_ICONS = ['activity', 'alert', 'arrow-down', 'arrow-left', 'arrow-right', 'arrow-up', 'book', 'bookmark', 'brain', 'bug', 'calendar', 'chart', 'check', 'check-circle', 'clock', 'cloud', 'code', 'coffee', 'database', 'doc', 'download', 'external', 'eye', 'file', 'flame', 'folder', 'fork', 'git', 'globe', 'heart', 'image', 'info', 'leaf', 'link', 'lock', 'minus', 'moon', 'pause', 'pin', 'play', 'plus', 'refresh', 'search', 'server', 'settings', 'shield', 'star', 'sun', 'table', 'target', 'terminal', 'trend-down', 'trend-up', 'user', 'users', 'warn', 'x', 'x-circle', 'zap'] as const;

/**
 * 汇总生成按需下发给模型的完整 Artifact 内置套件参考（通过 `artifact_instructions` 返回，不占常驻提示词）。
 * 包含 Report Kit、内置图标、图表、脚本 API、Diagram Kit、Viz Kit、Interact Kit 与 Component Kit 的用法。
 */
/**
 * Kit reference returned by `artifact_instructions` (not resident: the
 * resident contract only carries the one-line pointer).
 */
export function formatArtifactKitReference(): string {
  return [
    '[piwin-artifact-kit version="1"]',
    'Local built-in kits, no network. Combine freely with custom `<style>`, CSS Grid/Flex, inline `<svg viewBox>`, or vanilla JS.',
    ...formatArtifactReportKit(),
    'Tables & Responsive Layout: wrap long data cells with `overflow-wrap: break-word` to keep column min-content readable; row/column labels may use `white-space: nowrap` or `width: max-content`. Stack narrow Inline layouts with `@container`; place wide comparison tables on Canvas (`surface="canvas"`) with `overflow-x: auto`.',
    `Icons: \`<i data-piwin-icon="NAME" data-size="16"></i>\` (stroke = currentColor; size 8–96). Names: ${ARTIFACT_KIT_V1_ICONS.join(' ')}.`,
    'Charts: `<figure data-piwin-chart="bar|hbar|line|donut|stack|spark">` holding `<script type="application/json">` with {"labels": [..], "series": [{"name": "..", "values": [..], "tone": "ok"}], "tones": [..], "unit": "ms", "min": n, "max": n, "height": px, "values": true, "area": true, "center": "96%", "centerLabel": "passed"}. Always add a `<figcaption>` that states the takeaway in words; it stays readable if the chart cannot draw.',
    '- bar: grouped bars per label on a value axis; values print above the bars when there are few. hbar: one row per label with the label on the left and the value on the right — the choice for rankings and long category names. line: one line per series; a single series gets a soft area fill and its latest value. donut: first series as parts of `labels`, legend with shares beside it, optional `center` / `centerLabel`. stack: one bar split into the shares of `labels`, for composition in a single row. spark: tiny inline trend.',
    '- `unit` is appended to values and ticks; `min`/`max` fix the axis; `values` forces value labels on or off; `area` fills under every line.',
    '- line extras: `refs` [{"y": 16, "from": 0, "to": 12, "label": "ssthresh"}] draws dashed threshold segments; `marks` [{"at": 12, "label": "超时", "tone": "risk"}] labels a point of the first series.',
    '- Colors: status data says so with `tone` (ok=green, warn=amber, risk=red, info=blue; also accent, accent-2, muted): pass/fail, success/error, blocked, flaky. Donut slices take `tones` in label order. Series and slices named like 成功/通过/失败/阻塞/建议 (success/pass/fail/blocked/warning) get that tone automatically. Neutral data omits tone and uses `series-1`…`series-6` in order (blue first; status hues last). `color` accepts only `var(--piwin-artifact-*)`. Charts redraw with the container width.',
    'Script API for interactive artifacts: `piwin.chart(el, {kind, labels, series, height})`, `piwin.icon(name, size)` → SVG string, `piwin.hydrate(root)` after inserting kit markup, `piwin.version`.',
    ...formatArtifactDiagramKitReference(),
    ...formatArtifactVizKitReference(),
    ...formatArtifactInteractKitReference(),
    ...formatArtifactComponentKitReference(),
    '[/piwin-artifact-kit]',
  ].join('\n');
}

/** 当 `artifact.styleModes === 'host-only'` 时附加在指令开头的约束，要求所有 Artifact 统一使用 `style="host"`。 */
/** Trigger constraint prefixed onto instructions whenever triggerMode is explicit-only. */
/** Prefixed onto instructions when `artifact.styleModes` is `host-only`. */
export const ARTIFACT_HOST_STYLE_ONLY_HINT =
  'Expressive style is off for this Host: every artifact fence uses `style="host"`.';

/** 当 `triggerMode === 'explicit-only'` 时附加在指令开头的约束（不会被用户自定义决策提示词覆盖）。 */
export const ARTIFACT_EXPLICIT_ONLY_HINT =
  'Use an Artifact only when the user explicitly requests an artifact, visualization, interactive page, prototype, or UI.';

/**
 * 当当前会话场景只开启了 Inline 展示时，附加在指令开头的限制提示（告知模型右侧 Canvas 不可用）。
 */
/**
 * Surface constraint prefixed onto instructions when the session's scope keeps
 * only the Inline surface. Like {@link ARTIFACT_EXPLICIT_ONLY_HINT} this is a
 * product constraint, not part of the editable decision prompt.
 */
export const ARTIFACT_INLINE_ONLY_HINT =
  'Artifact surfaces for this session: Inline only (the right-side Canvas panel is unavailable). Every artifact is an Inline `artifact-html`/`svg` fence without a `surface` attribute, and the Canvas rules in the decision policy are inactive. Use Inline when a visualization helps, otherwise answer in Markdown.';

/**
 * 当当前会话场景只开启了 Canvas 展示时，附加在指令开头的限制提示（告知模型对话内联预览不可用）。
 */
/**
 * Surface constraint prefixed onto instructions when the session's scope keeps
 * only the Canvas surface.
 */
export const ARTIFACT_CANVAS_ONLY_HINT =
  'Artifact surfaces for this session: Canvas only (the chat-column Artifact preview is unavailable). Every artifact declares `surface="canvas"`: standalone deliverables go there, and everything else stays ordinary Markdown.';

/**
 * 返回出厂默认的分场景 Artifact 展示开关：
 * - `general`（通用对话）：Inline 与 Canvas 均开启
 * - `project`（项目编程会话）：只开 Canvas，保持代码对话流简洁，独立报告或原型则在右侧画布打开
 */
/**
 * Shipped per-scope surface switches.
 *
 * Conversation chat renders Artifacts by default. Agent chat (a project folder
 * session) ships with **Canvas only**: a coding transcript stays Markdown and
 * source, while a standalone deliverable (a report, a prototype) can open in
 * the side workspace instead of flooding the chat column.
 */
export function createDefaultArtifactScopes(): ArtifactScopesConfig {
  return {
    general: { inline: true, canvas: true },
    project: { inline: false, canvas: true },
  };
}

/**
 * 将全局总开关与指定会话场景的开关合并为最终生效的 `ResolvedArtifactCapability`。
 * 配置尚未加载（`undefined`）或缺少对应场景字段时，按 `createDefaultArtifactScopes()` 回退到出厂默认值。
 */
/**
 * Resolve the master switch and the per-scope switches into the capability a
 * generation or a transcript render actually gets.
 *
 * `undefined` config means "Host config not loaded yet" and keeps the shipped
 * default scopes, which is also what isolated callers rely on.
 *
 * A missing scope or surface follows {@link createDefaultArtifactScopes} rather
 * than "on", so a config written before `scopes` existed adopts the shipped
 * default and an explicit `true` is what opts a surface back in.
 */
export function resolveArtifactCapability(
  config: ArtifactConfig | undefined,
  scopeKey: ArtifactScopeKey,
): ResolvedArtifactCapability {
  const artifact = config ?? createDefaultArtifactConfig();
  if (!artifact.enabled) {
    return { ...DISABLED_ARTIFACT_CAPABILITY };
  }
  const scopeDefaults = createDefaultArtifactScopes()[scopeKey];
  const scope = artifact.scopes?.[scopeKey];
  const inline = scope?.inline ?? scopeDefaults.inline;
  const canvas = scope?.canvas ?? scopeDefaults.canvas;
  if (!inline && !canvas) {
    return { ...DISABLED_ARTIFACT_CAPABILITY };
  }
  return { enabled: true, inline, canvas };
}

/**
 * 根据最终能力返回单区域限制提示（如仅 Inline 或仅 Canvas）；双区域均可用或整体关闭时返回 `undefined`。
 */
/**
 * Constraint line describing a surface-restricted capability. Undefined when
 * both surfaces are available (nothing to override) or when nothing is
 * enabled (the instructions must not be injected at all).
 */
export function resolveArtifactSurfaceHint(
  capability: ResolvedArtifactCapability,
): string | undefined {
  if (!capability.enabled) {
    return undefined;
  }
  if (capability.inline && capability.canvas) {
    return undefined;
  }
  return capability.inline ? ARTIFACT_INLINE_ONLY_HINT : ARTIFACT_CANVAS_ONLY_HINT;
}

/** 生成出厂默认的完整 `ArtifactConfig`（默认开启 Artifact、自动触发、拦截外部脚本与外部资源）。 */
export function createDefaultArtifactConfig(): ArtifactConfig {
  return {
    enabled: true,
    scopes: createDefaultArtifactScopes(),
    triggerMode: 'automatic',
    decisionPrompt: {
      mode: 'default',
      customPrompt: '',
    },
    maxBytes: DEFAULT_MAX_ARTIFACT_BYTES,
    blockExternalScripts: true,
    blockExternalResources: true,
  };
}

// ---------------------------------------------------------------------------
// Default artifact decision prompt
// ---------------------------------------------------------------------------

/**
 * 内置标准 Artifact 决策提示词（用户可在设置中替换），指导模型判断何时用普通 Markdown、Inline Artifact 或 Canvas Artifact。
 * 围栏格式、主题变量等渲染规则由 `formatArtifactProtocol` 单独提供，不在此重复。
 */
/**
 * The canonical artifact decision prompt. This is the *configurable* part
 * that tells the model when to choose Markdown vs. artifact, and when to
 * choose inline vs. canvas. Surface rules (theme, layout, fence format)
 * come from `formatArtifactProtocol` and must not be restated here.
 *
 * Users can replace this via `decisionPrompt.mode = 'custom'`.
 */
export const DEFAULT_ARTIFACT_DECISION_PROMPT = [
  '[piwin-prompt-meta kind="artifact:decision" version="16" applies="artifacts-enabled"]',
  '## Decision Criteria',
  'Choose the presentation that lets the reader scan, understand, search, copy, compare, and reuse the information.',
  'Use an Artifact proactively for structured or information-dense content when visual layout, diagrams, comparisons, or interactive controls communicate better than a Markdown wall of text, even without an explicit UI request.',
  '',
  '- **Ordinary Markdown**: Short answers (1–2 paragraphs), direct code explanations, debugging, teaching a specific snippet, patches/PRs, or when the user asks for plain text, Markdown, or source code.',
  '- **Inline Artifact** (`artifact-html` without surface attr): Default Artifact surface for content embedded in the conversation — architecture or data-flow diagrams, comparative tables, cheatsheets, command summaries, timelines, categorized cards, or views with search, filtering, tabs, sorting, or accordions.',
  '- **Canvas Artifact** (`artifact-html` with `surface="canvas"`): Right-side workspace panel for standalone analytical deliverables and wide layouts — architecture / plan / design / codebase reviews, security audits, delivery reports, findings write-ups, full app/page prototypes, interactive tools/calculators, and wide comparison tables. Choose Canvas by user intent whenever a standalone analytical deliverable belongs there (declaring `surface="canvas"` opens the right workspace automatically).',
  '- **Code beside an Artifact**: an Artifact cites code by location (`path:line`) and quotes at most a few lines. Full code, patches, diffs, and commands to copy go in an ordinary Markdown code fence before or after the artifact fence, where the reader can copy them.',
  'Unprompted artifacts use `style="host"`.',
].join('\n');

/**
 * 根据配置返回实际生效的决策提示词：仅在 `custom` 模式且自定义文本非空时使用自定义内容，否则回退到内置默认提示词。
 */
/**
 * Resolves the effective artifact decision prompt based on configuration.
 * Falls back to the default prompt when custom mode is selected but the
 * custom prompt is empty.
 */
export function resolveArtifactDecisionPrompt(config: ArtifactConfig): string {
  if (
    config.decisionPrompt.mode === 'custom' &&
    config.decisionPrompt.customPrompt.trim().length > 0
  ) {
    return config.decisionPrompt.customPrompt;
  }
  return DEFAULT_ARTIFACT_DECISION_PROMPT;
}

// ---------------------------------------------------------------------------
// Model-facing runtime protocol (fence format, theme, layout)
// ---------------------------------------------------------------------------

/**
 * 生成面向模型的标准 Artifact 渲染规则文本（代码围栏写法、主题 CSS 变量、背景/视口流式规则及内置套件入口）。
 * 生成的 HTML 围栏语言只写标准名 `artifact-html`，绝不暴露历史兼容别名。
 */
/**
 * Canonical output-surface rules. The only HTML fence language this formatter
 * may emit is `artifact-html`. Parser-input aliases stay out of prompts.
 */
export function formatArtifactProtocol(): string {
  const fenceClose = '```';
  const inlineOpen = `\`\`\`${CANONICAL_ARTIFACT_LANGUAGE} title="Short descriptive title" style="host"`;
  const canvasOpen = `\`\`\`${CANONICAL_ARTIFACT_LANGUAGE} title="Short descriptive title" surface="canvas" style="host"`;
  const svgOpen = '```svg title="Short descriptive title" style="host"';
  return [
    '[piwin-prompt-meta kind="artifact:runtime" version="18" applies="artifacts-enabled"]',
    '## HTML Artifact Runtime Contract',
    'Design visual layout and interaction freely: write custom `<style>`, CSS Grid/Flex layouts, inline `<svg viewBox="0 0 W H">` diagrams, and interactive vanilla JS (search, filter, tabs, accordions, sorting, calculators, local state), or use the sandbox\'s built-in report classes (`<main class="piwin-report">`, `.piwin-card`, `.piwin-stat`, `.piwin-badge`).',
    '',
    '### Code Fences',
    'Put a line break between a sentence and the opening fence. Start the opening fence at column 0 of its own line with `title`, `surface` (optional), and `style` together on that one line, place all HTML/CSS/SVG/JS inside the fence, and close with ``` on its own line:',
    '',
    'Inline:',
    inlineOpen,
    '<!-- self-contained HTML/CSS + optional inline JS -->',
    fenceClose,
    '',
    'Canvas:',
    canvasOpen,
    '<!-- self-contained HTML/CSS + optional inline JS -->',
    fenceClose,
    '',
    'SVG:',
    svgOpen,
    '<!-- self-contained SVG, all assets inline -->',
    fenceClose,
    '',
    '(Use `style="host"` by default; use `style="expressive"` when the user asks for a custom visual look, high-fidelity prototype, game, or poster.)',
    '',
    '### Sandbox Rendering Rules',
    '- **Theme Tokens**: Take colors from `--piwin-artifact-*` CSS variables so light and dark themes adapt automatically: base `bg, surface, surface-2, text, muted, subtle, accent, accent-2, on-accent, border, border-strong`; status `ok, warn, info, risk`; charts `series-1`…`series-6`; geometry `radius-sm, radius-lg, shadow-1, shadow-2, font`. Soft tint: `color-mix(in srgb, var(--piwin-artifact-<token>) 12%, transparent)`.',
    '- **Backgrounds & Host Theme**: Keep the outermost wrapper background `transparent` so the host page shows through, and place `var(--piwin-artifact-surface)` on inner cards, panels, and floating layers. Follow the host `light` or `dark` mode across all styles: a light host gets a light design and a dark host gets a dark one.',
    '- **Viewport & Streaming**: Inline uses a fluid chat-column width (`width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box`) with `height: auto` so the conversation owns scrolling. Canvas fills the workspace viewport (`width: 100%; height: 100dvh`). Emit `<style>` complete before any visible HTML markup, close each visual block before starting siblings, and keep core content in static HTML with JS for progressive enhancement.',
    '- **Media & Built-in Kits**: Render session media with `<img data-piwin-media="<mediaId>" alt="short label">` (the host resolves the id to the image). Call `artifact_instructions` when you want the syntax reference for built-in charts (`data-piwin-chart`), icons (`data-piwin-icon`), diagrams (`.piwin-flow`, `.piwin-lanes`, `.piwin-timeline`, `.piwin-tree`), step-through visualizations (`data-piwin-viz`), interactive widgets (`data-piwin-lab`, `data-piwin-quiz`, `data-piwin-xray`), or component/report kits.',
  ].join('\n');
}

/**
 * 随决策提示词一并下发的固定 Artifact 渲染规则常量（由 `formatArtifactProtocol()` 生成）。
 */
/**
 * Fixed artifact runtime contract injected alongside the configurable
 * decision prompt. Always produced by `formatArtifactProtocol`.
 */
export const ARTIFACT_RUNTIME_CONTRACT = formatArtifactProtocol();

/**
 * 拼装完整的面向模型 Artifact 指令：依次拼接硬性约束（如仅显式触发、仅宿主风格、仅单区域可用）、决策提示词和渲染规则。
 * 当当前会话没有可用 Artifact 能力（`!capability.enabled`）时返回空字符串，调用方不应注入指令。
 */
/**
 * Full model-facing Artifact instructions: configured decision policy plus
 * the shared runtime protocol. `artifact_instructions` and any default
 * prompt path must call this instead of concatenating surface rules.
 * Explicit-only is a product constraint, not part of the editable decision
 * prompt, so it is prefixed whenever `triggerMode === 'explicit-only'`. The
 * same pattern carries a surface restriction (`capability`): the shared
 * decision policy and runtime protocol stay byte-identical, and the prefix
 * states which surfaces this session actually has.
 *
 * Returns an empty string when the capability is disabled — callers must not
 * inject instructions for a session with no Artifact surface.
 */
export function formatArtifactInstructions(
  config: ArtifactConfig,
  capability: ResolvedArtifactCapability = FULL_ARTIFACT_CAPABILITY,
  decisionPromptOverride?: string,
): string {
  if (!capability.enabled) {
    return '';
  }
  const decisionPrompt =
    decisionPromptOverride !== undefined
      ? decisionPromptOverride.trim()
      : resolveArtifactDecisionPrompt(config);
  const parts = [
    config.triggerMode === 'explicit-only' ? ARTIFACT_EXPLICIT_ONLY_HINT : undefined,
    config.styleModes === 'host-only' ? ARTIFACT_HOST_STYLE_ONLY_HINT : undefined,
    resolveArtifactSurfaceHint(capability),
    decisionPrompt.length > 0 ? decisionPrompt : undefined,
    formatArtifactProtocol(),
  ].filter((part): part is string => part !== undefined && part.length > 0);
  return parts.join('\n\n');
}

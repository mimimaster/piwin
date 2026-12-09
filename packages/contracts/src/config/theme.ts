/**
 * 主题包数据结构：仅包含颜色/字体等样式 Token 与清单信息，不包含可执行 CSS 或 JS。
 * Theme package contracts — tokens only, no executable CSS/JS payloads.
 */

/** 基础主题颜色与排版 Token（如背景 `bg`、强调色 `accent`、圆角 `radius`、字体 `font`），内置与第三方主题均须提供。 */
export type ThemeColorTokens = {
  bg: string;
  panel: string;
  panel2: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  danger: string;
  ok: string;
  radius: string;
  font: string;
};

/**
 * Desktop Deck 界面使用的完整层级表面、文字、边框与状态色阶（如运行中 `ember`、成功 `mint`、警告 `amber`）。
 * 内置主题手动填写以精确控制层次感；仅提供基础 `ThemeColorTokens` 的第三方主题会由前端自动推导。
 *
 * Deck palette — the full surface/content/signal ramp used by the desktop
 * shell (docs/design/deck-design-system.md).
 *
 * Optional on the manifest: product built-ins declare it explicitly so the
 * shell's layered depth is authored rather than guessed, while installed theme
 * packages that only ship `ThemeColorTokens` get a derived ramp instead.
 */
export type ThemeDeckTokens = {
  /** The field behind the deck; visible in the gaps between floating panels. */
  void: string;
  /** Chrome panels — rail, sidebar, inspector. */
  surface1: string;
  /** The stage / transcript canvas. */
  surface2: string;
  /** Raised — composer, cards, tool rows, menus. */
  surface3: string;
  /** Highest — dropdowns, tooltips, command palette. */
  surface4: string;

  /** Primary → disabled content ramp. */
  text1: string;
  text2: string;
  text3: string;
  text4: string;

  /** Subtle → emphasis stroke ramp. */
  line1: string;
  line2: string;
  line3: string;

  /** Affordance / focus / primary action. */
  iris: string;
  /** Iris raised for text and icons on dark surfaces. */
  irisLift: string;
  /** Iris pressed state. */
  irisPress: string;
  /** Text and icons on a solid iris fill. */
  onIris: string;

  /** Reserved: the agent is running. Never used for anything else. */
  ember: string;
  /** Completed, added. */
  mint: string;
  /** Needs your input. */
  amber: string;
  /** Failed, destructive. */
  coral: string;
  /** Subagent lane, waiting. */
  sky: string;
};

/** 单个主题包的完整清单，包含基础 Token、可选 Deck 色阶，以及 `@piwin/artifact` 沙箱的 CSS 变量映射。 */
export type ThemeManifest = {
  id: string;
  name: string;
  version: string;
  description?: string;
  mode: 'dark' | 'light';
  /** Optional product-owned visual layer; absent means token-only rendering. */
  visualStyle?: 'flat' | 'paper';
  tokens: ThemeColorTokens;
  /** Authored Deck ramp; derived from `tokens` when absent. */
  deck?: ThemeDeckTokens;
  /** Maps to @piwin/artifact theme CSS variables. */
  artifact?: Partial<{
    bg: string;
    surface: string;
    text: string;
    muted: string;
    accent: string;
    /** Ink on a solid accent fill (runtime v14 artifacts); defaults to Deck `onIris`. */
    onAccent: string;
    border: string;
    radius: string;
    font: string;
    /** Runtime v14 vocabulary; each defaults to the Deck ramp. */
    surface2: string;
    subtle: string;
    borderStrong: string;
    ok: string;
    warn: string;
    risk: string;
    info: string;
    accent2: string;
  }>;
};

/** 主题列表项摘要，标注主题来源（内置 `bundled` 或用户安装 `user`）及当前是否激活。 */
export type ThemeSummary = {
  id: string;
  name: string;
  version: string;
  mode: 'dark' | 'light';
  path: string;
  source: 'bundled' | 'user';
  active: boolean;
};

/** 持久化保存的用户主题偏好（记录当前生效的 `activeThemeId`，如 `deck-dark`）。 */
export type ThemePreference = {
  activeThemeId: string;
};

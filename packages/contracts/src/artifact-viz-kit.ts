/**
 * 分步可视化图示套件（Viz Kit，ADR 0093）的图示类型、图标清单与模型参考说明。
 * 适用于算法、内存、系统调度和网络协议演示（如数组排序、TCP 头部、网络拓扑）：模型只输出每一步的 JSON 状态，由 `@piwin/artifact` 负责绘制，避免手写易错的动画脚本。
 */
/**
 * Viz kit (ADR 0093): step-through figures for algorithms, memory, OS and
 * networking. The model writes each step's state as JSON; the host kit only
 * draws it. `@piwin/artifact` must implement every kind and icon listed here
 * (checked by test).
 */

/**
 * Viz Kit 支持的全部图示类型（对应 `<figure data-piwin-viz="KIND">`，如 `array` 数组、`gantt` 甘特图、`topo` 拓扑图、`seq` 时序图）。
 * `@piwin/artifact` 必须为每一项提供渲染器（由测试校验）。
 */
export const ARTIFACT_VIZ_KINDS = [
  'array',
  'stack',
  'list',
  'tree',
  'graph',
  'hash',
  'window',
  'bits',
  'grid',
  'gantt',
  'blocks',
  'seek',
  'layers',
  'topo',
  'seq',
] as const;

/** Viz Kit 支持的图示类型（如 `'array'`、`'tree'`、`'topo'`）。 */
export type ArtifactVizKind = (typeof ARTIFACT_VIZ_KINDS)[number];

/**
 * 网络拓扑（`topo`）和时序图（`seq`）节点可用的内置图标名称（如 `server`、`db`、`router`、`cloud`）。
 * `@piwin/artifact` 的图标注册表必须包含这里的全部名称。
 */
export const ARTIFACT_VIZ_ICONS = ['host', 'laptop', 'phone', 'server', 'db', 'hub', 'switch', 'router', 'firewall', 'ap', 'cloud'] as const;

/**
 * 生成常驻对话提示词中的 Viz Kit 简要说明（单行）。
 * 为控制常驻提示词 token 预算（CHT-803），只列出标签格式与支持的图示类型，详细 JSON 字段通过 `artifact_instructions` 按需获取。
 */
/** Resident pointer (fixed token budget, CHT-803): names the markup and kinds only. */
export function formatArtifactVizKit(): string {
  return `- Step-through figures: \`<figure data-piwin-viz="KIND">\` + JSON, kinds ${ARTIFACT_VIZ_KINDS.join(' ')}; prefer them over hand-written animation for algorithms, memory, scheduling and networking. \`artifact_instructions\` has the fields.`;
}

/**
 * 生成按需下发给模型的 Viz Kit 完整 JSON 字段参考（通过 `artifact_instructions` 返回，不占常驻提示词）。
 * 说明通用的 `steps` 步进控制、配色标记、辅助表格以及 15 种图示各自的字段和可用图标。
 */
/** Field reference returned by `artifact_instructions` (not resident). */
export function formatArtifactVizKitReference(): string[] {
  return [
    'Viz figures: `<figure data-piwin-viz="KIND"><script type="application/json">{..}</script><figcaption>takeaway</figcaption></figure>`. The kit only draws: you compute every state.',
    '- `steps`: list of partial specs, each shallow-merged over the top-level fields, with `note` (one short sentence). The figure rests on the last step and gets ◀ ▶ controls; `speed` ms per step. Omit `steps` for a still figure.',
    '- Tones for marks: warn (comparing/waiting), accent (current/changed), ok (done/hit), risk (fault/miss), info, muted. `table`: {"head":[..],"rows":[["label",..]],"marks":{"r.c":tone}} under any figure.',
    '- array {items, marks{i}, pointers{i:"j"}, index:false}. stack {items bottom→top, capacity, marks{i}}. list {nodes[{id,value,col,row:0|1,head}], next{id:id}, marks{id}, linkMarks{fromId}, pointers{id:"p"}}; a node without next shows ∧.',
    '- tree {tree:[level-order, null gaps, heap indexing k→2k+1,2k+2], marks{value}, balance:true shows balance factors}. graph {nodes{id:[x,y]}, edges[[a,b,weight]], directed, marks{id}, edgeMarks[[a,b,tone]]}. hash {buckets[[keys]], marks{"b"|"b.i"}}. window {count, size, start, marks{i}}: unmarked cells in the window read as sendable.',
    '- bits {fields[{name,bits,value,tone,dashed}], width}: one register with bit ranges when the fields fit `width`, otherwise a header grid of `width`-bit rows (TCP/IP headers, width 32).',
    '- grid {cols[..], rows[{label,cells[..]}], marks{"r.c"}, now, upto}: pipeline space-time (cell "~" = bubble), page replacement. gantt {segments[{label,from,to}], upto}. blocks {total, unit, blocks[{label,from,to,kind:"free"|"fixed",tone}]}. seek {range[min,max], path[..], upto}. layers {cols[weights], rows[{label,sub,parts[{text,from,to,series:1-6}]}], upto}: encapsulation.',
    `- topo {nodes[{id,icon,x,y,label,sub}], links[[a,b,"wireless"?]], zones[{x,y,w,h,label}], at (packet at node), via[a,b] (lit link), marks{id}}; place nodes ~110px apart. seq {actors[{id,label,icon}], msgs[{from,to,label}], states{actorId:[[label,afterMsgCount]]}, upto}. Icons: ${ARTIFACT_VIZ_ICONS.join(' ')}.`,
  ];
}

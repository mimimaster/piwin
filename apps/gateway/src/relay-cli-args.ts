/**
 * @file relay-cli-args.ts
 * @description
 * 一个极简的命令行参数解析器（零依赖，不用任何第三方库）。
 *
 * 支持三种写法：
 *   piwin-gateway serve --port 7466      （--名字 值）
 *   piwin-gateway serve --port=7466      （--名字=值）
 *   piwin-gateway serve --trust-proxy    （布尔开关，值记为 "true"）
 *
 * 解析结果分为两组：positionals（位置参数，如 "serve"）和 flags（选项映射）。
 */

export type ParsedRelayArgs = {
  /** 位置参数：不带 -- 前缀的参数，如 `serve`、`user add` 里的第一个词。 */
  positionals: string[];
  /** `--name value` 和 `--name=value` 都存这里；布尔开关 `--flag` 的值是 "true"。 */
  flags: Map<string, string>;
};

const BOOLEAN_FLAGS = new Set(['trust-proxy', 'log-ips', 'help']);

/**
 * 解析命令行参数。
 * @param argv 进程参数列表（不含 node 可执行文件路径和脚本名）
 */
export function parseRelayArgs(argv: readonly string[]): ParsedRelayArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    if (equals !== -1) {
      flags.set(body.slice(0, equals), body.slice(equals + 1));
      continue;
    }
    if (BOOLEAN_FLAGS.has(body)) {
      flags.set(body, 'true');
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`--${body} needs a value`);
    }
    flags.set(body, value);
    index += 1;
  }
  return { positionals, flags };
}

/**
 * 读取一个整数型选项并校验取值范围。
 * @param flags 选项映射（parseRelayArgs 的结果）
 * @param name 选项名，如 'port'
 * @param range 允许的最小/最大值，超范围直接报错而不是静默修正
 * @returns 未提供该选项时返回 undefined，由调用方决定默认值
 */
export function readIntegerFlag(
  flags: Map<string, string>,
  name: string,
  range: { min: number; max: number },
): number | undefined {
  const raw = flags.get(name);
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < range.min || value > range.max) {
    throw new Error(`--${name} must be an integer between ${range.min} and ${range.max}`);
  }
  return value;
}

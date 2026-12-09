/**
 * @file relay-static.ts
 * @description
 * 中继自带的极简静态文件服务器：把浏览器版 piwin 壳（Web Shell）
 * 提供给访问中继地址的浏览器（ADR 0101 §8）。
 *
 * 安全细节：
 * - 只允许 GET / HEAD；
 * - 路径做了解码 + 归一化，任何试图跳出去根目录的请求（比如 /../etc/passwd）
 *   一律 403 拒绝（路径穿越防护）；
 * - 未知路径回退到 index.html（配对链接形如 /#pair=…，井号后面的部分
 *   不会发到服务器，由浏览器自己处理）；
 * - 响应带 nosniff / no-referrer 等安全头，HTML 不缓存、其余缓存 1 小时。
 *
 * 为什么不复用 Host 的静态服务？因为架构红线（AGENTS.md §1.13）规定
 * gateway 只能依赖 contracts + host-transport，不许引 host-server，
 * 所以这里保留了一个 30 行的小实现。
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/**
 * Serves the browser shell from `--web-root` (ADR 0101 §8). Unknown paths fall
 * back to index.html (a pairing link is `/#pair=…`; the fragment never reaches
 * here). Anything resolving outside the root is 403.
 *
 * The Host serves the same bundle with its own `web-shell.ts`; the relay may
 * not depend on `@piwin/host-server` (AGENTS.md §1.13), so it keeps this
 * 所以这里保留了一个 30 行的小实现。
 */

/**
 * 向浏览器提供 Web Shell 静态资源。
 * @param root     --web-root 指定的静态文件根目录
 * @param request  HTTP 请求（只接受 GET / HEAD）
 * @param response HTTP 响应（直接把文件流写回去）
 */
export async function serveRelayStatic(
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const rootPath = resolve(root);
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://relay').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const candidate = resolve(rootPath, `.${pathname}`);
  if (candidate !== rootPath && !candidate.startsWith(rootPath + sep)) {
    response.writeHead(403).end();
    return;
  }
  const file =
    (await existingFile(candidate)) ?? (await existingFile(join(candidate, 'index.html')));
  const target = file ?? (await existingFile(join(rootPath, 'index.html')));
  if (target === undefined) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': target.endsWith('.html') ? 'no-cache' : 'public, max-age=3600',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(target).pipe(response);
}

async function existingFile(path: string): Promise<string | undefined> {
  try {
    return (await stat(path)).isFile() ? path : undefined;
  } catch {
    return undefined;
  }
}

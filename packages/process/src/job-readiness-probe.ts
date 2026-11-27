import { createConnection } from 'node:net';
import type { JobReadinessProbe } from '@piwin/contracts';

/**
 * One readiness attempt. Resolves true once the service answers: a refused
 * connection or a 5xx response means "not ready yet", never a thrown error.
 * The caller owns retries and the overall timeout.
 */
export function probeReadiness(
  probe: JobReadinessProbe,
  host: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (probe.type === 'tcp') return probeTcp(host, probe.port, signal);
  if (probe.type === 'http') return probeHttp(host, probe.port, probe.path ?? '/', signal);
  return Promise.resolve(false);
}

async function probeTcp(host: string, port: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return false;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ready: boolean): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(ready);
    };
    const onAbort = (): void => {
      conn.destroy();
      finish(false);
    };
    const conn = createConnection({ host, port }, () => {
      conn.destroy();
      finish(true);
    });
    conn.on('error', () => {
      conn.destroy();
      finish(false);
    });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function probeHttp(
  host: string,
  port: number,
  path: string,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const url = `http://${host}:${port}${path}`;
    const response = await fetch(url, { signal });
    return response.ok || response.status < 500;
  } catch {
    return false;
  }
}

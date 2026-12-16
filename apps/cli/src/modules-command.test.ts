import { describe, expect, it } from 'vitest';
import { formatModuleUnavailableHint } from './modules-command.js';

describe('CLI modules-command helpers (ADR 0106 Step 06)', () => {
  it('formats actionable hints for module-not-installed and module-unavailable Host responses', () => {
    const notInstalled = formatModuleUnavailableHint({
      type: 'response',
      command: 'health/status',
      success: false,
      error: 'Optional module "health" is not installed on this Host.',
      problem: {
        code: 'module-not-installed',
        data: { moduleId: 'health', command: 'health/status' },
      },
    });
    expect(notInstalled).toContain('piwin modules install <path-to-health-package>');

    const disabled = formatModuleUnavailableHint({
      type: 'response',
      command: 'cron/list',
      success: false,
      error: 'Optional module "automation" is currently unavailable (disabled-by-user).',
      problem: {
        code: 'module-unavailable',
        data: { moduleId: 'automation', command: 'cron/list', reasons: ['disabled-by-user'] },
      },
    });
    expect(disabled).toContain('piwin modules enable automation');

    expect(
      formatModuleUnavailableHint({
        type: 'response',
        command: 'host/ping',
        success: true,
        data: { pong: true },
      }),
    ).toBeUndefined();
  });
});

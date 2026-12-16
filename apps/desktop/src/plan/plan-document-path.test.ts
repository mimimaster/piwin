import { describe, expect, it } from 'vitest';
import {
  isSessionPlanDisplayPath,
  parseSessionPlanDisplayPath,
  resolveSessionPlanDiskPath,
  sessionPlanDisplayPath,
} from './plan-document-path';

describe('session plan display path', () => {
  it('matches only the current session logical path', () => {
    const path = sessionPlanDisplayPath('session-1');
    expect(path).toBe('plans/session-1.md');
    expect(isSessionPlanDisplayPath(path, 'session-1')).toBe(true);
    expect(isSessionPlanDisplayPath('file://plans/session-1.md', 'session-1')).toBe(true);
    expect(isSessionPlanDisplayPath('plans\\session-1.md', 'session-1')).toBe(true);
    expect(isSessionPlanDisplayPath('docs/plans/session-1.md', 'session-1')).toBe(false);
    expect(isSessionPlanDisplayPath('plans/session-2.md', 'session-1')).toBe(false);
  });

  it('extracts safe session ids and rejects traversal or nested paths', () => {
    expect(parseSessionPlanDisplayPath('plans/session-mxk2eagr.md')).toBe('session-mxk2eagr');
    expect(parseSessionPlanDisplayPath('./plans/session-1.md')).toBe('session-1');
    expect(parseSessionPlanDisplayPath('plans/..md')).toBeNull();
    expect(parseSessionPlanDisplayPath('plans/sub/session-1.md')).toBeNull();
    expect(parseSessionPlanDisplayPath('docs/plans/session-1.md')).toBeNull();
  });

  it('maps the active session logical plan path to <piwinRoot>/sessions/<id>/plan.json', () => {
    expect(
      resolveSessionPlanDiskPath('plans/session-1.md', {
        piwinRoot: '/Users/me/.piwin',
        activeSessionId: 'session-1',
      }),
    ).toBe('/Users/me/.piwin/sessions/session-1/plan.json');

    expect(
      resolveSessionPlanDiskPath('plans/session-1.md', {
        piwinRoot: 'C:\\Users\\me\\.piwin\\',
        activeSessionId: 'session-1',
      }),
    ).toBe('C:/Users/me/.piwin/sessions/session-1/plan.json');
  });

  it('keeps non-active plans/*.md untouched unless allowAnySessionId is set', () => {
    expect(
      resolveSessionPlanDiskPath('plans/001-roadmap.md', {
        piwinRoot: '/Users/me/.piwin',
        activeSessionId: 'session-1',
      }),
    ).toBeNull();

    expect(
      resolveSessionPlanDiskPath('plans/session-old.md', {
        piwinRoot: '/Users/me/.piwin',
        activeSessionId: 'session-1',
        allowAnySessionId: true,
      }),
    ).toBe('/Users/me/.piwin/sessions/session-old/plan.json');

    expect(
      resolveSessionPlanDiskPath('plans/session-1.md', {
        piwinRoot: '~/.piwin',
        activeSessionId: 'session-1',
      }),
    ).toBeNull();
  });
});

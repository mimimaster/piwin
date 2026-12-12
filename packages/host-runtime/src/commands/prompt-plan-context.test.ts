import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PromptInput, SessionRunAcceptedData } from '@piwin/contracts';
import { loadSessionPlan, saveSessionPlan } from '@piwin/session';
import { getPiwinSessionPlanPath } from '../paths.js';
import { createDelayedSessionHandle } from '../delayed-session-fixture.js';
import { handleSessionLiveCommand } from './session-live-commands.js';
import { createPromptContext } from './session-live-test-context.js';

describe('prompt plan context degradation', () => {
  it('still calls liveSession.prompt when plan.json is corrupt', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-prompt-corrupt-plan-'));
    const session = createDelayedSessionHandle();
    const { context, events } = createPromptContext(session);
    context.piwinRoot = rootDir;
    context.resolveIsConversationChat = async () => false;
    let promptCalls = 0;
    let modelFacingText = '';
    const originalPrompt = session.prompt.bind(session);
    session.prompt = async (input: PromptInput) => {
      promptCalls += 1;
      modelFacingText = input.text;
      return originalPrompt(input);
    };
    const planPath = getPiwinSessionPlanPath(rootDir, session.id);
    await mkdir(dirname(planPath), { recursive: true });
    await writeFile(planPath, '{not-json', 'utf8');

    const response = await handleSessionLiveCommand(
      {
        type: 'session/prompt',
        sessionId: session.id,
        input: { text: 'continue the work' },
      },
      undefined,
      context,
    );
    expect(response?.success).toBe(true);
    await session.promptSettled;
    await vi.waitFor(() => {
      expect(promptCalls).toBe(1);
    });
    expect(modelFacingText).toContain('continue the work');
    expect(modelFacingText).not.toContain('not-json');
    expect(
      events.some(
        (event) =>
          event.type === 'host/log' &&
          event.level === 'warn' &&
          event.message.includes('session plan load failed'),
      ),
    ).toBe(false);
  });

  it('approves a draft when the user selects one execution mode in a normal prompt', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-prompt-plan-selection-'));
    const session = createDelayedSessionHandle();
    const { context, events } = createPromptContext(session);
    context.piwinRoot = rootDir;
    context.resolveIsConversationChat = async () => false;
    let modelFacingText = '';
    const originalPrompt = session.prompt.bind(session);
    session.prompt = async (input: PromptInput) => {
      modelFacingText = input.text;
      return originalPrompt(input);
    };
    const planPath = getPiwinSessionPlanPath(rootDir, session.id);
    const now = new Date().toISOString();
    await saveSessionPlan(planPath, {
      id: 'selection-plan',
      sessionId: session.id,
      projectPath: '/tmp/project',
      status: 'draft',
      title: 'Mode selection',
      goal: 'Execute after the user chooses a mode',
      steps: [{ id: '1', title: 'Verify', status: 'pending' }],
      revision: 0,
      createdAt: now,
      updatedAt: now,
      source: 'assistant',
    });

    const response = await handleSessionLiveCommand(
      {
        type: 'session/prompt',
        sessionId: session.id,
        input: { text: 'inline' },
      },
      undefined,
      context,
    );
    expect(response?.success).toBe(true);
    await session.promptSettled;
    await vi.waitFor(() => {
      expect(modelFacingText).toContain('[piwin plan context v2');
    });
    expect(modelFacingText).toContain('Status: approved');
    expect(modelFacingText).toContain(`Plan file: ${planPath}`);
    expect(modelFacingText).toContain('execute the plan directly in this session');
    expect(await loadSessionPlan(planPath)).toMatchObject({
      id: 'selection-plan',
      status: 'approved',
      revision: 1,
      execution: { mode: 'inline', status: 'idle' },
    });
    expect(
      events.some((event) => event.type === 'plan/updated' && event.plan?.status === 'approved'),
    ).toBe(true);
  });

  it('does not approve a draft from 执行一下', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-prompt-plan-vague-'));
    const session = createDelayedSessionHandle();
    const { context } = createPromptContext(session);
    context.piwinRoot = rootDir;
    context.resolveIsConversationChat = async () => false;
    let modelFacingText = '';
    const originalPrompt = session.prompt.bind(session);
    session.prompt = async (input: PromptInput) => {
      modelFacingText = input.text;
      return originalPrompt(input);
    };
    const planPath = getPiwinSessionPlanPath(rootDir, session.id);
    const now = new Date().toISOString();
    await saveSessionPlan(planPath, {
      id: 'vague-plan',
      sessionId: session.id,
      projectPath: '/tmp/project',
      status: 'draft',
      title: 'Needs a mode',
      goal: 'Stay draft until a mode is chosen',
      steps: [{ id: '1', title: 'Verify', status: 'pending' }],
      revision: 0,
      createdAt: now,
      updatedAt: now,
      source: 'assistant',
    });

    const response = await handleSessionLiveCommand(
      {
        type: 'session/prompt',
        sessionId: session.id,
        input: { text: '执行一下' },
      },
      undefined,
      context,
    );
    expect(response?.success).toBe(true);
    await session.promptSettled;
    await vi.waitFor(() => {
      expect(modelFacingText).toContain('执行一下');
    });
    expect(modelFacingText).not.toContain('[piwin plan context v2');
    expect(await loadSessionPlan(planPath)).toMatchObject({
      id: 'vague-plan',
      status: 'draft',
      revision: 0,
    });
  });

  it('reuses the stored mode when the user asks to execute an approved plan', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-prompt-plan-reuse-'));
    const session = createDelayedSessionHandle();
    const { context } = createPromptContext(session);
    context.piwinRoot = rootDir;
    context.resolveIsConversationChat = async () => false;
    let modelFacingText = '';
    const originalPrompt = session.prompt.bind(session);
    session.prompt = async (input: PromptInput) => {
      modelFacingText = input.text;
      return originalPrompt(input);
    };
    const planPath = getPiwinSessionPlanPath(rootDir, session.id);
    const now = new Date().toISOString();
    await saveSessionPlan(planPath, {
      id: 'reuse-plan',
      sessionId: session.id,
      projectPath: '/tmp/project',
      status: 'approved',
      title: 'Already chosen',
      goal: 'Continue without repeating keywords',
      steps: [{ id: '1', title: 'Verify', status: 'pending' }],
      revision: 1,
      createdAt: now,
      updatedAt: now,
      source: 'assistant',
      execution: {
        sessionId: session.id,
        planId: 'reuse-plan',
        mode: 'subagent-driven',
        status: 'idle',
        childSessionIds: [],
      },
    });

    const response = await handleSessionLiveCommand(
      {
        type: 'session/prompt',
        sessionId: session.id,
        input: { text: '执行一下' },
      },
      undefined,
      context,
    );
    expect(response?.success).toBe(true);
    await session.promptSettled;
    await vi.waitFor(() => {
      expect(modelFacingText).toContain('[piwin plan context v2');
    });
    expect(modelFacingText).toContain('Status: approved');
    expect(modelFacingText).toContain('Chosen execution mode: subagent-driven.');
    expect(modelFacingText).toContain(
      'delegate eligible plan steps to subagents, then summarize and verify their results',
    );
    expect(await loadSessionPlan(planPath)).toMatchObject({
      id: 'reuse-plan',
      status: 'approved',
      execution: { mode: 'subagent-driven' },
    });
  });

  it('switches a failed plan to inline and reloads only unfinished work with delegation disabled', async () => {
    const rootDir = await mkdtemp(join(tmpdir(), 'piwin-prompt-plan-switch-'));
    try {
      const session = createDelayedSessionHandle();
      const { context } = createPromptContext(session);
      context.piwinRoot = rootDir;
      context.resolveIsConversationChat = async () => false;
      const prepareDelegationRuntime = vi.fn(async () => undefined);
      context.prepareDelegationRuntime = prepareDelegationRuntime;
      const originalPrompt = session.prompt.bind(session);
      const received: PromptInput[] = [];
      session.prompt = async (input) => {
        received.push(input);
        return originalPrompt(input);
      };
      const planPath = getPiwinSessionPlanPath(rootDir, session.id);
      const now = new Date().toISOString();
      await saveSessionPlan(planPath, {
        id: 'failed-plan', sessionId: session.id, projectPath: '/tmp/project',
        title: 'Resume plan', goal: 'Finish only remaining work',
        source: 'assistant', status: 'approved', revision: 0, createdAt: now, updatedAt: now,
        steps: [
          { id: '1', title: 'Already accepted child work', status: 'done' },
          { id: '2', title: 'Remaining verification', status: 'active' },
        ],
        execution: {
          sessionId: session.id, planId: 'failed-plan', mode: 'subagent-driven',
          status: 'failed', error: '429', childSessionIds: ['child-1'],
          stepActors: [{ stepId: '1', actor: 'subagent', childSessionId: 'child-1' }],
        },
      });
      const switched = await handleSessionLiveCommand({
        type: 'session/prompt', sessionId: session.id, input: { text: '改为当前会话执行', source: 'user' },
      }, undefined, context);
      if (!switched?.success) throw new Error('switch prompt was not accepted');
      expect(await context.joinRun((switched.data as SessionRunAcceptedData).runId)).toMatchObject({ status: 'completed' });
      expect(await loadSessionPlan(planPath)).toMatchObject({
        execution: { mode: 'inline', requestedMode: 'subagent-driven', childSessionIds: ['child-1'] },
      });

      // A new context (restart/model generation replacement) has no in-memory selection.
      const restarted = createDelayedSessionHandle({ sessionId: session.id });
      expect(restarted.id).toBe(session.id);
      const fresh = createPromptContext(restarted).context;
      fresh.piwinRoot = rootDir;
      fresh.resolveIsConversationChat = async () => false;
      fresh.prepareDelegationRuntime = prepareDelegationRuntime;
      const restartPrompt = restarted.prompt.bind(restarted);
      restarted.prompt = async (input) => {
        received.push(input);
        return restartPrompt(input);
      };
      const resumed = await handleSessionLiveCommand({
        type: 'session/prompt', sessionId: restarted.id, input: { text: '继续' },
      }, undefined, fresh);
      if (!resumed?.success) throw new Error('resume prompt was not accepted');
      expect(await fresh.joinRun((resumed.data as SessionRunAcceptedData).runId)).toMatchObject({ status: 'completed' });
      expect(received).toHaveLength(2);
      for (const input of received) {
        expect(input.text).toContain('Remaining verification');
        expect(input.text).not.toContain('Already accepted child work');
        expect(input.delegationMode).toBe('disabled');
      }
      expect(prepareDelegationRuntime.mock.calls).toEqual([
        [session.id, 'disabled', expect.any(String)], [restarted.id, 'disabled', expect.any(String)],
      ]);
    } finally {
      await rm(rootDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

});

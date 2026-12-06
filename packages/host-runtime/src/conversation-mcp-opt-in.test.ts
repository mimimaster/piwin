import { describe, expect, it } from 'vitest';
import type { HostToolDescriptor, McpConfigDocument, SessionToolFamily } from '@piwin/contracts';
import { createDefaultPiwinConfig } from './config-store.js';
import { compileBlueprintForWorker } from './blueprint-compiler.js';
import { HOST_TOOLBOX_NAME } from './host-toolbox.js';
import { buildMcpCapabilityBrief } from './mcp-capability-brief.js';
import { filterMcpConfigForConversation } from './session-mcp-overrides.js';

const MOCK_DESCRIPTORS: HostToolDescriptor[] = [
  { name: HOST_TOOLBOX_NAME, description: 'toolbox', parameters: { type: 'object', properties: {} } },
  {
    name: 'mcp__agent-memory__agent_memory_search',
    description: 'Search memory',
    parameters: { type: 'object', properties: {} },
  },
];

const MOCK_FAMILY_INDEX: ReadonlyMap<SessionToolFamily, readonly string[]> = new Map([
  ['mcp', [HOST_TOOLBOX_NAME, 'mcp__agent-memory__agent_memory_search']],
]);

describe('conversation MCP opt-in (allowInConversation)', () => {
  it('filters MCP config to only allowInConversation servers and their enabled pinned selectors', () => {
    const doc: McpConfigDocument = {
      mcpServers: {
        'agent-memory': { url: 'https://pam.example/mcp', allowInConversation: true },
        'ida-mcp': { command: 'ida-mcp' },
        'disabled-mem': {
          url: 'https://off.example/mcp',
          allowInConversation: true,
          disabled: true,
        },
      },
      pinnedSelectors: [
        'agent-memory.agent_memory_search',
        'ida-mcp.decompile',
        'disabled-mem.recall',
      ],
    };

    const filtered = filterMcpConfigForConversation(doc);
    expect(Object.keys(filtered.mcpServers).sort()).toEqual(['agent-memory', 'disabled-mem']);
    expect(filtered.pinnedSelectors).toEqual(['agent-memory.agent_memory_search']);

    const noneOptedIn = filterMcpConfigForConversation({
      mcpServers: { 'ida-mcp': { command: 'ida-mcp' } },
      pinnedSelectors: ['ida-mcp.decompile'],
    });
    expect(noneOptedIn).toEqual({ mcpServers: {} });
  });

  it('keeps Conversation chat MCP-free when no server sets allowInConversation', async () => {
    const config = createDefaultPiwinConfig();
    const compiled = await compileBlueprintForWorker(
      { scope: { kind: 'general' } },
      {
        config,
        mcpConfig: { mcpServers: { 'ida-mcp': { command: 'ida-mcp' } } },
        hostToolDescriptors: MOCK_DESCRIPTORS,
        hostToolFamilyIndex: MOCK_FAMILY_INDEX,
      },
    );
    expect(compiled.blueprint.tools.enabledFamilies).not.toContain('mcp');
    expect(compiled.blueprint.tools.enabledMcpServerIds).toEqual([]);
    expect(compiled.blueprint.appendSystemPrompt ?? '').not.toContain('ida-mcp');
  });

  it('exposes only opted-in MCP servers to Conversation chat and keeps Side Chat MCP-free', async () => {
    const config = createDefaultPiwinConfig();
    const mcpConfig: McpConfigDocument = {
      mcpServers: {
        'agent-memory': { url: 'https://pam.example/mcp', allowInConversation: true },
        'ida-mcp': { command: 'ida-mcp' },
      },
      pinnedSelectors: ['agent-memory.agent_memory_search', 'ida-mcp.decompile'],
    };
    const conversationBrief = buildMcpCapabilityBrief({
      config: filterMcpConfigForConversation(mcpConfig),
      cachedToolsByServer: {},
      directExposedNames: ['mcp__agent-memory__agent_memory_search'],
    });

    const conversation = await compileBlueprintForWorker(
      { scope: { kind: 'general' } },
      {
        config,
        mcpConfig,
        mcpCapabilityBrief: conversationBrief,
        hostToolDescriptors: MOCK_DESCRIPTORS,
        hostToolFamilyIndex: MOCK_FAMILY_INDEX,
      },
    );
    expect(conversation.blueprint.tools.enabledFamilies).toContain('mcp');
    expect(conversation.blueprint.tools.enabledMcpServerIds).toEqual(['agent-memory']);
    expect(conversation.blueprint.tools.hostTools.map((t) => t.name)).toContain(
      'mcp__agent-memory__agent_memory_search',
    );
    expect(conversation.blueprint.appendSystemPrompt ?? '').toContain('agent-memory');
    expect(conversation.blueprint.appendSystemPrompt ?? '').not.toContain('ida-mcp');

    const sideChat = await compileBlueprintForWorker(
      { scope: { kind: 'general' }, sessionKind: 'side-chat' },
      {
        config,
        mcpConfig,
        mcpCapabilityBrief: conversationBrief,
        hostToolDescriptors: MOCK_DESCRIPTORS,
        hostToolFamilyIndex: MOCK_FAMILY_INDEX,
      },
    );
    expect(sideChat.blueprint.tools.enabledMcpServerIds).toEqual([]);
  });
});

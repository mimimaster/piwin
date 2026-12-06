import { describe, expect, it } from 'vitest';
import {
  emptyMcpServerFormDraft,
  hasLiteralMcpCredential,
  hasMcpServerEndpoint,
  maskMcpCredentialText,
  mcpFormDraftToServer,
  mcpServerToFormDraft,
  validateMcpServerFormDraft,
} from './mcp-server-form-draft.js';

describe('MCP server form draft', () => {
  it('round-trips a stdio server, keeping env values as typed', () => {
    const server = {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-memory'],
      env: { TOKEN: ' padded', API: '${API_KEY}' },
    };
    const draft = mcpServerToFormDraft('memory', server);
    expect(draft.transport).toBe('stdio');
    expect(mcpFormDraftToServer(draft)).toEqual(server);
  });

  it('round-trips a remote server and drops the space after header colons', () => {
    const draft = mcpServerToFormDraft('linear', {
      type: 'sse',
      url: 'https://mcp.linear.app/sse',
      headers: { Authorization: 'Bearer ${LINEAR}' },
    });
    expect(draft).toMatchObject({ transport: 'remote', remoteType: 'sse' });
    expect(draft.headersText).toBe('Authorization: Bearer ${LINEAR}');
    expect(mcpFormDraftToServer({ ...draft, headersText: 'X-Key:  abc\n# note\nbad' })).toEqual({
      type: 'sse',
      url: 'https://mcp.linear.app/sse',
      headers: { 'X-Key': 'abc' },
    });
  });

  it('omits type in auto mode so the Host can fall back to SSE', () => {
    const draft = {
      ...emptyMcpServerFormDraft(),
      id: 'r',
      transport: 'remote' as const,
      url: ' https://x.dev/mcp ',
    };
    expect(mcpFormDraftToServer(draft)).toEqual({ url: 'https://x.dev/mcp' });
  });

  it('keeps the other transport fields when switching back and forth', () => {
    const stdio = mcpServerToFormDraft('s', { command: 'node', args: ['server.js'] });
    const remote = { ...stdio, transport: 'remote' as const, url: 'https://x.dev/mcp' };
    expect(mcpFormDraftToServer({ ...remote, transport: 'stdio' })).toEqual({
      command: 'node',
      args: ['server.js'],
    });
  });

  it('validates the field the chosen transport needs', () => {
    const remote = {
      ...emptyMcpServerFormDraft(),
      id: 'r',
      transport: 'remote' as const,
      url: 'ftp://x',
    };
    expect(validateMcpServerFormDraft(remote, false)).toEqual({
      url: 'Enter an http:// or https:// URL.',
    });
    expect(hasMcpServerEndpoint(remote)).toBe(true);
    const stdio = { ...emptyMcpServerFormDraft(), id: 'bad id' };
    expect(validateMcpServerFormDraft(stdio, false)).toEqual({
      id: 'Only letters, digits, - and _ are allowed.',
      command: 'Command is required.',
    });
    expect(hasMcpServerEndpoint(stdio)).toBe(false);
  });

  it('detects and masks literal credentials while leaving env placeholders readable', () => {
    expect(hasLiteralMcpCredential('Authorization: Bearer ${LINEAR}', ':')).toBe(false);
    expect(maskMcpCredentialText('Authorization: Bearer ${LINEAR}', ':')).toBe(
      'Authorization: Bearer ${LINEAR}',
    );
    expect(hasLiteralMcpCredential('API_KEY=${API_KEY}', '=')).toBe(false);
    expect(maskMcpCredentialText('API_KEY=${API_KEY}', '=')).toBe('API_KEY=${API_KEY}');

    const rawHeaders = '# auth header\nAuthorization: Bearer pam_secret_token\nX-Env: ${VAR}';
    expect(hasLiteralMcpCredential(rawHeaders, ':')).toBe(true);
    expect(maskMcpCredentialText(rawHeaders, ':')).toBe(
      '# auth header\nAuthorization: Bearer ••••••••••••\nX-Env: ${VAR}',
    );

    const rawEnv = 'API_TOKEN=secret_val\nSAFE=${ENV_VAR}';
    expect(hasLiteralMcpCredential(rawEnv, '=')).toBe(true);
    expect(maskMcpCredentialText(rawEnv, '=')).toBe('API_TOKEN=••••••••••••\nSAFE=${ENV_VAR}');
  });

  it('round-trips allowInConversation and omits it when false', () => {
    const enabled = mcpServerToFormDraft('agent-memory', {
      url: 'https://pam.example/mcp',
      allowInConversation: true,
    });
    expect(enabled.allowInConversation).toBe(true);
    expect(mcpFormDraftToServer(enabled)).toEqual({
      url: 'https://pam.example/mcp',
      allowInConversation: true,
    });

    const disabled = mcpFormDraftToServer({ ...enabled, allowInConversation: false });
    expect('allowInConversation' in disabled).toBe(false);
  });
});

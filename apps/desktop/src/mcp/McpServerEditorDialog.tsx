/**
 * MCP server editor dialog — popup form for adding/editing a single MCP server.
 * Extracted from McpPanel so the main page stays a clean list.
 */
import { useEffect, useState, type ReactElement } from 'react';
import {
  Button,
  Field,
  Modal,
  Notice,
  SegmentedControl,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextArea,
  TextInput,
} from '@piwin/ui-kit';
import type { McpConfigDocument, McpServerConfig, McpToolSummary } from '@piwin/contracts';
import { formatError } from '@piwin/contracts';
import { McpToolCatalogRow } from './mcp-tool-catalog-row.js';
import {
  emptyMcpServerFormDraft,
  hasLiteralMcpCredential,
  hasMcpServerEndpoint,
  maskMcpCredentialText,
  mcpFormDraftToServer,
  mcpServerToFormDraft,
  validateMcpServerFormDraft,
  type McpServerFormDraft,
  type McpServerFormErrors,
} from './mcp-server-form-draft.js';
import { buildMcpToolCatalogEntries } from './mcp-visibility-model.js';
import { getBehaviorActivitySpec } from '../run-activity/behavior-activity.js';
import { IconEye, IconEyeOff } from '../tool-cards/shell-icons.js';

export type McpServerEditorDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When editing an existing server, its current id. Empty for "add new". */
  serverId: string;
  /** Current server config (when editing) or undefined (when adding). */
  server: McpServerConfig | undefined;
  /** Already-loaded tools for this server from the parent panel, if any. */
  initialTools?: readonly McpToolSummary[] | undefined;
  /** Full document (for raw JSON tab). */
  document: McpConfigDocument;
  /** Pre-filled draft from marketplace install. */
  prefillDraft?: McpServerConfig | null;
  /** Pre-filled id from marketplace install. */
  prefillId?: string;
  isChinese: boolean;
  onSave: (id: string, config: McpServerConfig, originalId: string) => Promise<boolean>;
  onValidateRaw: (document: unknown) => Promise<{
    valid: boolean;
    document?: McpConfigDocument;
    issues?: Array<{ path: string; message: string }>;
  }>;
  onSaveRaw: (document: McpConfigDocument) => Promise<boolean>;
  onPreviewTools: (serverId: string, config: McpServerConfig) => Promise<McpToolSummary[]>;
  onTestConnection: (
    serverId: string,
    config: McpServerConfig,
  ) => Promise<{ ok: boolean; message: string }>;
  onTogglePinned: (selector: string, pinned: boolean) => Promise<boolean>;
};

export function McpServerEditorDialog(props: McpServerEditorDialogProps): ReactElement {
  const isChinese = props.isChinese;
  const [tab, setTab] = useState<'form' | 'raw'>('form');
  const [draft, setDraft] = useState<McpServerFormDraft>(emptyMcpServerFormDraft());
  const [rawJson, setRawJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<McpServerFormErrors>({});
  const [info, setInfo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tools, setTools] = useState<McpToolSummary[]>([]);
  const [loadingTools, setLoadingTools] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [togglingPinSelector, setTogglingPinSelector] = useState<string | null>(null);
  const [revealCredentials, setRevealCredentials] = useState(true);
  const pinnedSelectors = props.document.pinnedSelectors ?? [];

  // Reset editor form when the dialog opens or the target server changes.
  // Intentionally does NOT depend on `document` or `initialTools`: pin toggles
  // and tool probes update parent state and must not wipe the form mid-edit.
  useEffect(() => {
    if (!props.open) return;
    setError(null);
    setFieldErrors({});
    setInfo(null);
    setTestingConnection(false);
    setTab('form');
    setTogglingPinSelector(null);

    let nextDraft: McpServerFormDraft;
    if (props.prefillDraft) {
      nextDraft = mcpServerToFormDraft(props.prefillId ?? '', props.prefillDraft);
    } else if (props.serverId && props.server) {
      nextDraft = mcpServerToFormDraft(props.serverId, props.server);
    } else {
      nextDraft = emptyMcpServerFormDraft();
    }
    setDraft(nextDraft);
    setTools(props.serverId && props.initialTools ? [...props.initialTools] : []);
    const hasStoredLiteralCredential =
      Boolean(props.serverId && props.server) &&
      (nextDraft.transport === 'remote'
        ? hasLiteralMcpCredential(nextDraft.headersText, ':')
        : hasLiteralMcpCredential(nextDraft.envText, '='));
    setRevealCredentials(!hasStoredLiteralCredential);
    setRawJson(`${JSON.stringify(props.document, null, 2)}\n`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- document/initialTools are intentionally omitted; mid-edit saves must not reset the form
  }, [props.open, props.serverId, props.server, props.prefillDraft, props.prefillId]);

  // Keep raw JSON tab in sync when pins change while the dialog is open.
  useEffect(() => {
    if (!props.open || tab !== 'raw') return;
    setRawJson(`${JSON.stringify(props.document, null, 2)}\n`);
  }, [props.open, props.document, tab]);

  function clearFieldError(field: keyof McpServerFormErrors): void {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  /** Inline, per-field validation so errors sit next to the offending input. */
  function validateDraft(): boolean {
    const next = validateMcpServerFormDraft(draft, isChinese);
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSaveForm(): Promise<void> {
    if (!validateDraft()) return;
    const id = draft.id.trim();
    setSaving(true);
    setError(null);
    const ok = await props.onSave(id, mcpFormDraftToServer(draft), props.serverId);
    setSaving(false);
    if (ok) {
      props.onOpenChange(false);
    }
  }

  async function handleValidateRaw(): Promise<boolean> {
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (parseError) {
      setError(formatError(parseError));
      return false;
    }
    const result = await props.onValidateRaw(parsed);
    if (!result.valid) {
      setError((result.issues ?? []).map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
      return false;
    }
    if (result.document) {
      setRawJson(`${JSON.stringify(result.document, null, 2)}\n`);
    }
    setInfo(isChinese ? 'mcp.json 有效。' : 'Valid mcp.json.');
    return true;
  }

  async function handleSaveRaw(): Promise<void> {
    if (!(await handleValidateRaw())) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }
    setSaving(true);
    const ok = await props.onSaveRaw(parsed as McpConfigDocument);
    setSaving(false);
    if (ok) {
      props.onOpenChange(false);
    }
  }

  async function handlePreviewTools(): Promise<void> {
    if (!validateDraft()) return;
    const id = draft.id.trim();
    setLoadingTools(true);
    setError(null);
    const result = await props.onPreviewTools(id, mcpFormDraftToServer(draft));
    setLoadingTools(false);
    setTools(result);
    setInfo(
      result.length === 0
        ? isChinese
          ? `${id} 未提供工具`
          : `No tools from ${id}`
        : isChinese
          ? `已从 ${id} 加载 ${result.length} 个工具`
          : `Loaded ${result.length} tool(s) from ${id}`,
    );
  }

  async function handleTestConnection(): Promise<void> {
    if (!validateDraft()) return;
    const id = draft.id.trim();
    setTestingConnection(true);
    setError(null);
    const result = await props.onTestConnection(id, mcpFormDraftToServer(draft));
    setTestingConnection(false);
    if (result.ok) {
      setInfo(result.message);
    } else {
      setError(result.message);
    }
  }

  async function handleTogglePinned(selector: string, nextPinned: boolean): Promise<void> {
    setTogglingPinSelector(selector);
    setError(null);
    try {
      const ok = await props.onTogglePinned(selector, nextPinned);
      if (!ok) {
        setError(
          isChinese ? '固定状态保存失败，请重试。' : 'Failed to save pin state. Please try again.',
        );
      }
    } finally {
      setTogglingPinSelector(null);
    }
  }

  const isEditing = Boolean(props.serverId);
  const draftServerId = draft.id.trim();
  const activeTools = tools.filter((tool) => !tool.serverId || tool.serverId === draftServerId);
  const catalogEntries = buildMcpToolCatalogEntries({
    serverId: draftServerId || 'server',
    tools: activeTools,
    pinnedSelectors,
    source: 'live',
  });
  const pinnedCountForServer = catalogEntries.filter(
    (entry) => entry.exposure === 'direct' || entry.exposure === 'dormant-pin',
  ).length;
  // Probing and testing both persist the draft server first, so both need a
  // complete id + endpoint (command or URL) before they can run.
  const canProbe = draftServerId.length > 0 && hasMcpServerEndpoint(draft);
  const isRemote = draft.transport === 'remote';
  const credentialText = isRemote ? draft.headersText : draft.envText;
  const credentialSep: ':' | '=' = isRemote ? ':' : '=';
  const hasLiteralSecret = hasLiteralMcpCredential(credentialText, credentialSep);
  const isCredentialMasked = hasLiteralSecret && !revealCredentials;
  const probeRequirementHint = isChinese
    ? `先填写服务器 ID 与${isRemote ? '地址' : '命令'}`
    : `Fill in the server ID and ${isRemote ? 'URL' : 'command'} first`;
  const pinnedCountLabel =
    activeTools.length > 0
      ? `${pinnedCountForServer}/${activeTools.length}`
      : pinnedCountForServer > 0
        ? isChinese
          ? `已固定 ${pinnedCountForServer}`
          : `${pinnedCountForServer} pinned`
        : null;

  return (
    <Modal
      title={
        isEditing
          ? isChinese
            ? '编辑服务器'
            : 'Edit Server'
          : isChinese
            ? '添加服务器'
            : 'Add Server'
      }
      open={props.open}
      onOpenChange={props.onOpenChange}
      className="mcp-editor-modal"
      testId="mcp-editor-dialog"
      size="lg"
    >
      <div className="cherry-dialog-body cherry-dialog--mcp-editor">
        {error ? <Notice tone="error">{error}</Notice> : null}
        {info ? <Notice tone="info">{info}</Notice> : null}

        <Tabs value={tab} onValueChange={(value) => setTab(value as 'form' | 'raw')}>
          <TabsList className="segmented-control" label={isChinese ? '编辑模式' : 'Editor mode'}>
            <TabsTrigger className="segmented-control-item" value="form">
              {isChinese ? '表单' : 'Form'}
            </TabsTrigger>
            <TabsTrigger className="segmented-control-item" value="raw">
              Raw JSON
            </TabsTrigger>
          </TabsList>

          <TabsContent value="form" className="mcp-tab-content">
            {/* Enter in any single-line field saves, matching the rest of the settings dialogs. */}
            <div
              className="mcp-editor-body"
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey) return;
                if ((event.target as HTMLElement).tagName !== 'INPUT') return;
                event.preventDefault();
                void handleSaveForm();
              }}
            >
              <div className="mcp-form-grid">
                <Field
                  label={isChinese ? '服务器 ID' : 'Server ID'}
                  description={
                    isChinese
                      ? '唯一名称，仅限字母、数字、- 和 _'
                      : 'Unique name: letters, digits, - and _'
                  }
                  error={fieldErrors.id ?? null}
                  required
                >
                  <TextInput
                    value={draft.id}
                    onChange={(event) => {
                      setDraft({ ...draft, id: event.currentTarget.value });
                      clearFieldError('id');
                    }}
                    placeholder="memory"
                    data-testid="mcp-editor-id"
                    autoFocus
                  />
                </Field>
                <Field label={isChinese ? '连接方式' : 'Transport'}>
                  <SegmentedControl
                    fullWidth
                    value={draft.transport}
                    onChange={(value) => {
                      setDraft({ ...draft, transport: value === 'remote' ? 'remote' : 'stdio' });
                      setFieldErrors({});
                    }}
                    data={[
                      { value: 'stdio', label: isChinese ? '本地命令' : 'Local command' },
                      { value: 'remote', label: isChinese ? '远程地址' : 'Remote URL' },
                    ]}
                    testId="mcp-editor-transport"
                  />
                </Field>
              </div>
              {isRemote ? (
                <>
                  <Field
                    label={isChinese ? '地址' : 'URL'}
                    description={
                      isChinese ? 'MCP 服务器的 HTTP 端点' : 'The MCP server\u2019s HTTP endpoint'
                    }
                    error={fieldErrors.url ?? null}
                    required
                  >
                    <TextInput
                      value={draft.url}
                      onChange={(event) => {
                        setDraft({ ...draft, url: event.currentTarget.value });
                        clearFieldError('url');
                      }}
                      placeholder="https://mcp.example.com/mcp"
                      data-testid="mcp-editor-url"
                    />
                  </Field>
                  <Field
                    label={isChinese ? '协议' : 'Protocol'}
                    description={
                      isChinese
                        ? '自动：先试 Streamable HTTP，再回退 SSE'
                        : 'Auto tries Streamable HTTP, then SSE'
                    }
                  >
                    <SegmentedControl
                      fullWidth
                      value={draft.remoteType}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          remoteType: value === 'http' || value === 'sse' ? value : 'auto',
                        })
                      }
                      data={[
                        { value: 'auto', label: isChinese ? '自动' : 'Auto' },
                        { value: 'http', label: 'HTTP' },
                        { value: 'sse', label: 'SSE' },
                      ]}
                      testId="mcp-editor-remote-type"
                    />
                  </Field>
                  <div className="mcp-credentials-field">
                    <Field
                      label={isChinese ? '请求头' : 'Headers'}
                      description={
                        isChinese
                          ? '每行一条 Name: value，可用 ${VAR} 引用系统变量，避免把密钥写进配置'
                          : 'One Name: value per line; ${VAR} reads from the environment so keys stay out of the config'
                      }
                    >
                      {isCredentialMasked ? (
                        <button
                          type="button"
                          className="mcp-masked-credentials"
                          data-testid="mcp-editor-credentials-masked"
                          onClick={() => setRevealCredentials(true)}
                        >
                          <code className="mcp-masked-credentials-code">
                            {maskMcpCredentialText(credentialText, credentialSep)}
                          </code>
                        </button>
                      ) : (
                        <TextArea
                          rows={3}
                          value={draft.headersText}
                          onChange={(nextValue) => setDraft({ ...draft, headersText: nextValue })}
                          placeholder="Authorization: Bearer ${API_KEY}"
                          testId="mcp-editor-headers"
                          nativeProps={{ spellCheck: false }}
                        />
                      )}
                    </Field>
                    {hasLiteralSecret ? (
                      <Button
                        variant="ghost"
                        size="compact"
                        className="mcp-credentials-toggle-btn"
                        data-testid="mcp-editor-toggle-credentials"
                        onClick={() => setRevealCredentials((current) => !current)}
                      >
                        {isCredentialMasked ? (
                          <>
                            <IconEye width={13} height={13} />
                            {isChinese ? '显示并编辑' : 'Show & edit'}
                          </>
                        ) : (
                          <>
                            <IconEyeOff width={13} height={13} />
                            {isChinese ? '隐藏' : 'Hide'}
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <Field
                    label={isChinese ? '命令' : 'Command'}
                    description={
                      isChinese ? '启动程序，如 npx、uvx、node' : 'Launcher, e.g. npx, uvx, node'
                    }
                    error={fieldErrors.command ?? null}
                    required
                  >
                    <TextInput
                      value={draft.command}
                      onChange={(event) => {
                        setDraft({ ...draft, command: event.currentTarget.value });
                        clearFieldError('command');
                      }}
                      placeholder="npx"
                      data-testid="mcp-editor-command"
                    />
                  </Field>
                  <Field
                    label={isChinese ? '参数' : 'Args'}
                    description={isChinese ? '以空格分隔' : 'Space-separated'}
                  >
                    <TextInput
                      value={draft.argsText}
                      onChange={(event) =>
                        setDraft({ ...draft, argsText: event.currentTarget.value })
                      }
                      placeholder="-y @modelcontextprotocol/server-memory"
                      data-testid="mcp-editor-args"
                    />
                  </Field>
                  <div className="mcp-credentials-field">
                    <Field
                      label={isChinese ? '环境变量' : 'Environment'}
                      description={
                        isChinese
                          ? '每行一条 KEY=VALUE，可用 ${VAR} 引用系统变量'
                          : 'One KEY=VALUE per line; ${VAR} reads from the environment'
                      }
                    >
                      {isCredentialMasked ? (
                        <button
                          type="button"
                          className="mcp-masked-credentials"
                          data-testid="mcp-editor-credentials-masked"
                          onClick={() => setRevealCredentials(true)}
                        >
                          <code className="mcp-masked-credentials-code">
                            {maskMcpCredentialText(credentialText, credentialSep)}
                          </code>
                        </button>
                      ) : (
                        <TextArea
                          rows={3}
                          value={draft.envText}
                          onChange={(nextValue) => setDraft({ ...draft, envText: nextValue })}
                          placeholder="API_KEY=${API_KEY}"
                          testId="mcp-editor-env"
                          nativeProps={{ spellCheck: false }}
                        />
                      )}
                    </Field>
                    {hasLiteralSecret ? (
                      <Button
                        variant="ghost"
                        size="compact"
                        className="mcp-credentials-toggle-btn"
                        data-testid="mcp-editor-toggle-credentials"
                        onClick={() => setRevealCredentials((current) => !current)}
                      >
                        {isCredentialMasked ? (
                          <>
                            <IconEye width={13} height={13} />
                            {isChinese ? '显示并编辑' : 'Show & edit'}
                          </>
                        ) : (
                          <>
                            <IconEyeOff width={13} height={13} />
                            {isChinese ? '隐藏' : 'Hide'}
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </>
              )}
              <Field
                label={isChinese ? '适用范围' : 'Session scope'}
                description={
                  isChinese
                    ? '默认仅在打开项目目录的 Agent 对话中启用；开启后也会在素笺（日常问答）中提供，适合记忆/知识类 MCP'
                    : 'Agent (project) sessions only by default; enable for Conversation chat for memory or knowledge servers'
                }
              >
                <SegmentedControl
                  fullWidth
                  value={draft.allowInConversation ? 'both' : 'agent'}
                  onChange={(value) =>
                    setDraft({ ...draft, allowInConversation: value === 'both' })
                  }
                  data={[
                    { value: 'agent', label: isChinese ? '仅 Agent 对话' : 'Agent only' },
                    { value: 'both', label: isChinese ? 'Agent + 素笺对话' : 'Agent + Chat' },
                  ]}
                  testId="mcp-editor-allow-conversation"
                />
              </Field>
            </div>

            <section className="mcp-tools-preview" data-testid="mcp-tools-preview">
              <div className="mcp-tools-preview-header">
                <h5>{isChinese ? '工具固定（直调）' : 'Pin tools (direct call)'}</h5>
                {pinnedCountLabel ? (
                  <span className="mcp-tools-count" data-testid="mcp-editor-pin-count">
                    {pinnedCountLabel}
                  </span>
                ) : null}
                <div className="mcp-tools-preview-actions">
                  <Button
                    variant="secondary"
                    size="compact"
                    disabled={loadingTools || !canProbe}
                    title={canProbe ? undefined : probeRequirementHint}
                    onClick={() => void handlePreviewTools()}
                    data-testid="mcp-editor-tools"
                    data-activity-id="mcp.discovery"
                    data-activity-animation={getBehaviorActivitySpec('mcp.discovery').animation}
                    data-tool-status={loadingTools ? 'running' : 'done'}
                  >
                    {loadingTools
                      ? isChinese
                        ? '探测中…'
                        : 'Probing…'
                      : isChinese
                        ? '探测工具'
                        : 'Probe tools'}
                  </Button>
                </div>
              </div>
              <p className="mcp-tools-preview-hint muted">
                {isChinese
                  ? '固定的工具以 mcp__server__tool 直接暴露给 Agent；其余仍可通过 piwin_toolbox 搜索调用。'
                  : 'Pinned tools are exposed to the agent as mcp__server__tool; the rest stay reachable through piwin_toolbox.'}
              </p>
              {loadingTools && activeTools.length === 0 ? (
                <p className="mcp-tools-empty muted">
                  {isChinese ? '正在探测工具列表…' : 'Probing tools…'}
                </p>
              ) : null}
              {!loadingTools && catalogEntries.length === 0 ? (
                <p className="mcp-tools-empty muted">
                  {canProbe
                    ? isChinese
                      ? '点击「探测工具」列出该服务器的工具并固定高频项（会先保存当前配置）。'
                      : 'Click "Probe tools" to list this server\u2019s tools and pin the ones you use most (the config is saved first).'
                    : isChinese
                      ? `填写服务器 ID 与${isRemote ? '地址' : '命令'}后，即可测试连接或探测工具。`
                      : `Fill in the server ID and ${isRemote ? 'URL' : 'command'} to test the connection or probe tools.`}
                </p>
              ) : null}
              {catalogEntries.length > 0 ? (
                <ul className="mcp-tools-list mcp-tool-catalog-list">
                  {catalogEntries.map((entry) => (
                    <McpToolCatalogRow
                      key={entry.selector}
                      entry={entry}
                      isChinese={isChinese}
                      pinning={togglingPinSelector === entry.selector}
                      onTogglePinned={(selector, pinned) => {
                        void handleTogglePinned(selector, pinned);
                      }}
                    />
                  ))}
                </ul>
              ) : null}
            </section>
          </TabsContent>

          <TabsContent value="raw" className="mcp-tab-content">
            <Field
              label="mcpServers"
              description={
                isChinese
                  ? '直接编辑 mcp.json 全文；保存前会自动校验结构。'
                  : 'Edit the whole mcp.json document; it is validated before saving.'
              }
              required
            >
              <TextArea
                rows={16}
                value={rawJson}
                onChange={setRawJson}
                testId="mcp-raw-json"
                nativeProps={{ spellCheck: false }}
              />
            </Field>
          </TabsContent>
        </Tabs>
      </div>

      <footer className="cherry-dialog-footer">
        <div className="mcp-editor-actions">
          {tab === 'form' ? (
            <>
              <Button
                disabled={testingConnection || !canProbe}
                title={canProbe ? undefined : probeRequirementHint}
                onClick={() => void handleTestConnection()}
                data-testid="mcp-editor-test-connection"
              >
                {testingConnection
                  ? isChinese
                    ? '测试中…'
                    : 'Testing…'
                  : isChinese
                    ? '测试连接'
                    : 'Test connection'}
              </Button>
              <span className="mcp-editor-spacer" />
              <Button onClick={() => props.onOpenChange(false)}>
                {isChinese ? '取消' : 'Cancel'}
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleSaveForm()}
                data-testid="mcp-editor-save"
              >
                {saving ? (isChinese ? '保存中…' : 'Saving…') : isChinese ? '保存' : 'Save'}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => void handleValidateRaw()} data-testid="mcp-editor-validate">
                {isChinese ? '验证' : 'Validate'}
              </Button>
              <span className="mcp-editor-spacer" />
              <Button onClick={() => props.onOpenChange(false)}>
                {isChinese ? '取消' : 'Cancel'}
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleSaveRaw()}
                data-testid="mcp-editor-save-raw"
              >
                {saving
                  ? isChinese
                    ? '保存中…'
                    : 'Saving…'
                  : isChinese
                    ? '保存 JSON'
                    : 'Save JSON'}
              </Button>
            </>
          )}
        </div>
      </footer>
    </Modal>
  );
}

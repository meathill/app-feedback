import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const VERSION = '2026-07-28';
const site = 'https://feedback.example.org';
const url = new URL('/admin/api/mcp', site);
const row = {
  id: 42,
  appId: 'demo',
  content: 'example',
  tags: '["custom"]',
  status: 'pending',
  createdAt: 1734444444,
  contact: 'private@example.org',
  deviceInfo: '{"model":"private"}',
  location: null,
};
const bind = vi.fn();
const all = vi.fn();
const first = vi.fn();
const run = vi.fn();
const prepare = vi.fn(() => ({ bind, all }));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ env: { DB: { prepare }, GEMINI_API_KEY: 'test' } }),
}));
vi.mock('@/lib/gemini', () => ({ translateToEnglish: async () => 'translated' }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('限定新版客户端完成服务发现及七个工具调用，数据查询和写入不发起外部请求', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', site);
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  bind.mockReturnValue({ all, first, run });
  run.mockResolvedValue({ meta: { changes: 1 } });
  first.mockResolvedValue(row);
  const client = new Client(
    { name: 'integration', version: '1.0.0' },
    { versionNegotiation: { mode: { pin: VERSION } } },
  );
  const methods: string[] = [];
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const req = new Request(input, init);
      if (req.method !== 'POST') return new Response(null, { status: 405 });
      expect(req.headers.get('MCP-Protocol-Version')).toBe(VERSION);
      methods.push(req.headers.get('Mcp-Method') ?? '');
      const response = await POST(req);
      expect(response.headers.has('Mcp-Session-Id')).toBe(false);
      return response;
    },
  });
  try {
    await client.connect(transport);
    expect(client.getNegotiatedProtocolVersion()).toBe(VERSION);
    expect(methods).toEqual(['server/discover']);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(7);
    expect(tools.find((tool) => tool.name === 'delete_feedbacks')?.annotations?.destructiveHint).toBe(true);
    expect(client.getInstructions()).toContain('不可信');
    function call(name: string, args: Record<string, unknown> = {}) {
      return client.callTool({ name, arguments: args });
    }
    all
      .mockResolvedValueOnce({ results: [{ total: 1 }] })
      .mockResolvedValueOnce({ results: [row] })
      .mockResolvedValueOnce({ results: [{ app_id: 'demo' }] });
    const list = await call('list_feedbacks', { appId: 'demo' });
    expect(list.structuredContent).toMatchObject({ data: [{ id: 42 }], total: 1 });
    expect(bind).toHaveBeenCalledWith('demo', 'pending', 20, 0);
    const detail = await call('get_feedback', { id: 42 });
    expect(detail.structuredContent).toMatchObject({ id: 42, content: 'example' });
    expect(JSON.stringify([list, detail])).not.toContain('private');
    expect((await call('get_feedback', { id: 42, includeSensitive: true })).structuredContent).toMatchObject({
      contact: row.contact,
    });
    expect((await call('update_feedback', { id: 42, addTags: ['bug'] })).structuredContent).toMatchObject({
      success: true,
    });
    expect(bind).toHaveBeenCalledWith('["custom","bug"]', 42);
    expect(
      (await call('batch_update_status', { ids: [42, 42, 43], status: 'archived' })).structuredContent,
    ).toMatchObject({
      updated: 1,
      requested: 2,
    });
    expect(bind).toHaveBeenCalledWith('archived', '[42,43]');
    expect((await call('translate_feedback', { id: 42 })).structuredContent).toMatchObject({
      id: 42,
      contentEn: 'translated',
    });
    all.mockResolvedValueOnce({ results: [] });
    expect((await call('get_tag_counts', { tag: 'bug' })).structuredContent).toEqual({
      tag: 'bug',
      days: 30,
      buckets: [],
    });
    expect((await call('delete_feedbacks', { ids: [42] })).structuredContent).toMatchObject({ updated: 1 });
    expect(bind).toHaveBeenCalledWith('deleted', '[42]');
    expect(methods).not.toContain('initialize');
    expect(network).not.toHaveBeenCalled();
  } finally {
    await client.close();
  }
});

it('拒绝跨站 Origin，且不会访问数据库', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', site);
  const response = await POST(new Request(url, { method: 'POST', headers: { Origin: 'https://other.example.org' } }));
  expect(response.status).toBe(403);
  expect(prepare).not.toHaveBeenCalled();
});

it('同源的无效 JSON 由 MCP 协议层拒绝', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', site);
  const response = await POST(
    new Request(url, {
      method: 'POST',
      headers: { Origin: site, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: '{',
    }),
  );
  expect(response.status).toBe(400);
  expect(prepare).not.toHaveBeenCalled();
});

function rpc(
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
  version: string = VERSION,
) {
  return POST(
    new Request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'Mcp-Method': method,
        'MCP-Protocol-Version': version,
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
  );
}

it('不需要初始化或发现即可直接调用工具，保留筛选条件', async () => {
  bind.mockReturnValue({ all });
  all.mockResolvedValueOnce({ results: [{ total: 0 }] }).mockResolvedValue({ results: [] });
  const response = await rpc(
    'tools/call',
    { name: 'list_feedbacks', arguments: { status: 'all', appId: 'a&b', tag: 'ab +', page: 2, limit: 5 } },
    { 'Mcp-Name': 'list_feedbacks' },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { structuredContent: { page: 2, total: 0 } } });
  expect(bind).toHaveBeenCalledWith('a&b', 'ab +', 5, 5);
});

it.each(['initialize', 'tools/list', 'tools/call'])('拒绝旧协议的 %s', async (method) => {
  const response = await POST(
    new Request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(method === 'initialize' ? {} : { 'MCP-Protocol-Version': '2025-11-25' }),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method,
        params:
          method === 'initialize'
            ? { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'legacy', version: '1' } }
            : method === 'tools/call'
              ? { name: 'delete_feedbacks', arguments: { ids: [42] } }
              : {},
      }),
    }),
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: -32022, data: { supported: [VERSION] } } });
  expect(prepare).not.toHaveBeenCalled();
});

it.each<Record<string, string>>([
  { 'Mcp-Method': 'tools/list' },
  { 'Mcp-Name': 'list_feedbacks' },
  { 'MCP-Protocol-Version': '2025-11-25' },
])('拒绝与正文不一致的请求头 %o', async (headers) => {
  const response = await rpc(
    'tools/call',
    { name: 'delete_feedbacks', arguments: { ids: [42] } },
    { 'Mcp-Name': 'delete_feedbacks', ...headers },
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: -32020 } });
  expect(prepare).not.toHaveBeenCalled();
});

it('参数错误不会读写反馈', async () => {
  for (const [name, args] of [
    ['list_feedbacks', { limit: 101 }],
    ['get_feedback', { id: -1 }],
    ['delete_feedbacks', { ids: [] }],
    ['delete_feedbacks', { ids: Array.from({ length: 101 }, (_, index) => index + 1) }],
    ['update_feedback', { id: 7 }],
    ['update_feedback', { id: 7, addTags: ['bug'], removeTags: ['bug'] }],
    ['update_feedback', { id: 7, status: 'deleted' }],
    ['batch_update_status', { ids: [7], status: 'deleted' }],
    ['get_tag_counts', { tag: 'x', days: 91 }],
  ] as const) {
    const result = (await (await rpc('tools/call', { name, arguments: args }, { 'Mcp-Name': name })).json()) as {
      result?: { isError?: boolean };
      error?: { code: number };
    };
    expect(result.result?.isError || result.error?.code === -32602).toBe(true);
  }
  expect(prepare).not.toHaveBeenCalled();
});

it('只写备注无需加载详情，反馈不存在时不更新标签', async () => {
  bind.mockReturnValue({ run, first });
  run.mockResolvedValue({ meta: { changes: 1 } });
  function update(args: Record<string, unknown>) {
    return rpc(
      'tools/call',
      { name: 'update_feedback', arguments: { id: 42, ...args } },
      { 'Mcp-Name': 'update_feedback' },
    );
  }
  await update({ notes: '已确认' });
  expect(first).not.toHaveBeenCalled();
  expect(bind).toHaveBeenCalledWith('已确认', 42);
  first.mockResolvedValueOnce(null);
  const res = await update({ addTags: ['bug'] });
  expect(await res.json()).toMatchObject({ result: { isError: true } });
  expect(run).toHaveBeenCalledTimes(1);
});

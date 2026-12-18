import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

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

it('通过无状态 HTTP 完成握手及七个工具调用，数据查询和写入不发起外部请求', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', site);
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  bind.mockReturnValue({ all, first, run });
  run.mockResolvedValue({ meta: { changes: 1 } });
  first.mockResolvedValue(row);
  const client = new Client({ name: 'integration', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const req = new Request(input, init);
      if (req.method !== 'POST') return new Response(null, { status: 405 });
      return POST(req);
    },
  });
  try {
    await client.connect(transport);
    expect(transport.sessionId).toBeUndefined();
    expect((await client.listTools()).tools).toHaveLength(7);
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
    expect((await call('batch_update_status', { ids: [42], status: 'archived' })).structuredContent).toMatchObject({
      updated: 1,
    });
    expect(bind).toHaveBeenCalledWith('archived', '[42]');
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
    expect((await call('update_feedback', { id: 42, status: 'deleted' })).isError).toBe(true);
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

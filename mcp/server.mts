import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFeedbackServer } from '../src/lib/feedback-mcp.mts';

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  method?: 'GET' | 'PATCH' | 'POST';
  body?: Record<string, unknown>;
}

async function request(path: string, { query, method = 'GET', body }: RequestOptions = {}): Promise<Response> {
  const { APP_FEEDBACK_URL, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
  const url = new URL('/admin/api/mcp/' + path, APP_FEEDBACK_URL || 'https://feedback.meathill.com');
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:'))
    throw new Error('APP_FEEDBACK_URL 必须使用 HTTPS，回环地址允许 HTTP。');
  const headers = new Headers({ Accept: 'application/json' });
  if (CF_ACCESS_CLIENT_ID && CF_ACCESS_CLIENT_SECRET) {
    if (!/^[\x21-\x7e]+$/.test(CF_ACCESS_CLIENT_ID + CF_ACCESS_CLIENT_SECRET)) {
      throw new Error('Access 凭据格式错误，请检查空格和换行。');
    }
    headers.set('CF-Access-Client-Id', CF_ACCESS_CLIENT_ID);
    headers.set('CF-Access-Client-Secret', CF_ACCESS_CLIENT_SECRET);
  } else if (!isLocal || CF_ACCESS_CLIENT_ID || CF_ACCESS_CLIENT_SECRET) {
    throw new Error('请在 MCP 环境变量中配置 CF_ACCESS_CLIENT_ID 和 CF_ACCESS_CLIENT_SECRET。');
  }
  for (const [name, value] of Object.entries(query ?? {}))
    if (value !== undefined) url.searchParams.set(name, String(value));
  if (body) headers.set('Content-Type', 'application/json');
  return fetch(url, {
    method,
    headers,
    body: JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
  }).catch(() => {
    throw new Error('管理接口连接失败或超时。写操作请先查询结果再决定是否重试。');
  });
}

const server = createFeedbackServer({
  list: (query) => request('feedbacks', { query }),
  get: (id) => request('feedbacks/' + id),
  update: (id, body) => request('feedbacks/' + id, { method: 'PATCH', body }),
  batch: (body) => request('feedbacks/batch', { method: 'PATCH', body }),
  translate: (id) => request('feedbacks/' + id + '/translate', { method: 'POST' }),
  counts: (query) => request('stats/tag-counts', { query }),
});
await server.connect(new StdioServerTransport());

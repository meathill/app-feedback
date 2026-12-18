import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { NextRequest } from 'next/server';
import { createFeedbackServer, type FeedbackApi } from '@/lib/feedback-mcp.mts';
import { GET as list } from './feedbacks/route';
import { GET as get, PATCH as update } from './feedbacks/[id]/route';
import { PATCH as batch } from './feedbacks/batch/route';
import { POST as translate } from './feedbacks/[id]/translate/route';
import { GET as counts } from './stats/tag-counts/route';

// 直接调用已有处理函数，避免 Worker 回请求本站或持有 Access 令牌。
function createApi(endpoint: string): FeedbackApi {
  function queryRequest(query: Record<string, string | number | undefined>) {
    const url = new URL(endpoint);
    url.search = '';
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return new NextRequest(url);
  }
  function patchRequest(body: object) {
    return new Request(endpoint, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  function context(id: number) {
    return { params: Promise.resolve({ id: String(id) }) };
  }
  return {
    list: (query) => list(queryRequest(query)),
    get: (id) => get(new Request(endpoint), context(id)),
    update: (id, body) => update(patchRequest(body), context(id)),
    batch: (body) => batch(patchRequest(body)),
    translate: (id) => translate(new Request(endpoint, { method: 'POST' }), context(id)),
    counts: (query) => counts(queryRequest(query)),
  };
}

export async function POST(request: Request) {
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(process.env.NEXT_PUBLIC_SITE_URL || request.url).origin) {
    return new Response(null, { status: 403 });
  }

  // 每次请求独立处理，连接不依赖同一个 Worker 实例。
  const server = createFeedbackServer(createApi(request.url));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

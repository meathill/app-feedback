import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const mockAll = vi.fn();
const mockBind = vi.fn(() => ({ all: mockAll }));
const mockPrepare = vi.fn((_sql: string) => ({ bind: mockBind }));

interface TagCountsBody {
  tag: string;
  days: number;
  buckets: { appId: string; date: string; count: number }[];
}

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: vi.fn(() => ({
    env: {
      DB: {
        prepare: mockPrepare,
      },
    },
  })),
}));

function createGetRequest(query = '') {
  return new NextRequest(new Request(`http://localhost/admin/api/stats/tag-counts${query}`, { method: 'GET' }));
}

const NOW = 1_700_000_000_000;

describe('GET /admin/api/stats/tag-counts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('缺少 tag 参数返回 400', async () => {
    const response = await GET(createGetRequest());
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toHaveProperty('error');
  });

  it('days 缺省或非数字时默认 30', async () => {
    mockAll.mockResolvedValueOnce({ results: [] });

    const response = await GET(createGetRequest('?tag=uninstall-survey'));
    const body = (await response.json()) as TagCountsBody;
    expect(body.days).toBe(30);
    expect(mockBind).toHaveBeenCalledWith(Math.floor(NOW / 1000) - 30 * 86400, 'uninstall-survey');

    vi.clearAllMocks();
    mockAll.mockResolvedValueOnce({ results: [] });

    const response2 = await GET(createGetRequest('?tag=uninstall-survey&days=abc'));
    const body2 = (await response2.json()) as TagCountsBody;
    expect(body2.days).toBe(30);
  });

  it('days 越界时钳到 [1, 90]', async () => {
    mockAll.mockResolvedValue({ results: [] });

    const low = await GET(createGetRequest('?tag=t&days=0'));
    expect(((await low.json()) as TagCountsBody).days).toBe(1);

    const high = await GET(createGetRequest('?tag=t&days=365'));
    expect(((await high.json()) as TagCountsBody).days).toBe(90);
  });

  it('bind 参数为 sinceSeconds 和 tag，SQL 聚合按 appId+date 分组', async () => {
    mockAll.mockResolvedValueOnce({ results: [] });

    await GET(createGetRequest('?tag=bug&days=7'));

    const sql = mockPrepare.mock.calls[0][0] as string;
    expect(sql).toContain("date(created_at, 'unixepoch')");
    expect(sql).toContain('json_each(tags)');
    expect(sql).toContain('GROUP BY app_id, date');
    expect(mockBind).toHaveBeenCalledWith(Math.floor(NOW / 1000) - 7 * 86400, 'bug');
  });

  it('响应 buckets 只含 appId / date / count 三个字段', async () => {
    mockAll.mockResolvedValueOnce({
      results: [{ appId: 'com.example.app', date: '2026-12-01', count: 3, content: '不应泄露', contact: 'x@y.z' }],
    });

    const response = await GET(createGetRequest('?tag=bug'));
    const body = (await response.json()) as TagCountsBody;

    expect(body.tag).toBe('bug');
    expect(body.buckets).toEqual([{ appId: 'com.example.app', date: '2026-12-01', count: 3 }]);
    expect(Object.keys(body.buckets[0]).sort()).toEqual(['appId', 'count', 'date']);
  });

  it('数据库异常时返回 500', async () => {
    mockAll.mockRejectedValueOnce(new Error('D1 down'));

    const response = await GET(createGetRequest('?tag=bug'));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toEqual({ error: 'Internal Server Error' });
  });
});

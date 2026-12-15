import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, PATCH } from './route';

const mockFirst = vi.fn();
const mockRun = vi.fn();
const mockBind = vi.fn(() => ({ run: mockRun, first: mockFirst }));
const mockPrepare = vi.fn(() => ({ bind: mockBind }));

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: vi.fn(() => ({
    env: {
      DB: {
        prepare: mockPrepare,
      },
    },
  })),
}));

function createRequest(body: unknown) {
  return new Request('http://localhost/admin/api/feedbacks/1', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

function withParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe('GET /admin/api/feedbacks/[id]', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['0', '-1', '1x', '9007199254740992'])('拒绝无效 ID %s', async (id) => {
    const response = await GET(new Request('https://example.com'), withParams(id));
    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('解析详情的 JSON 字段，保留自定义标签', async () => {
    mockFirst.mockResolvedValueOnce({
      id: 5,
      tags: '["uninstall-survey","custom"]',
      deviceInfo: '{"os":"iOS"}',
      location: null,
    });
    const response = await GET(new Request('https://example.com'), withParams('5'));
    expect(mockBind).toHaveBeenCalledWith(5);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 5,
      tags: ['uninstall-survey', 'custom'],
      deviceInfo: { os: 'iOS' },
      location: null,
    });
  });

  it('已删除和不存在的记录均返回 404', async () => {
    mockFirst.mockResolvedValueOnce(null);
    const response = await GET(new Request('https://example.com'), withParams('5'));
    expect(mockPrepare).toHaveBeenCalledWith(expect.stringContaining("status != 'deleted'"));
    expect(response.status).toBe(404);
  });
});

describe('PATCH /admin/api/feedbacks/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue({ meta: { changes: 1 } });
  });

  it('id 非数字时返回 400', async () => {
    const response = await PATCH(createRequest({ status: 'processed' }), withParams('abc'));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('status 非法时返回 400', async () => {
    const response = await PATCH(createRequest({ status: 'invalid' }), withParams('1'));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('tags 非数组时返回 400', async () => {
    const response = await PATCH(createRequest({ tags: 'bug' }), withParams('1'));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('无有效字段时返回 400', async () => {
    const response = await PATCH(createRequest({}), withParams('1'));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('成功更新 status 与 notes', async () => {
    const response = await PATCH(createRequest({ status: 'processed', notes: '已跟进' }), withParams('7'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
    expect(mockPrepare).toHaveBeenCalledWith(
      "UPDATE feedbacks SET status = ?, notes = ? WHERE id = ? AND status != 'deleted'",
    );
    expect(mockBind).toHaveBeenCalledWith('processed', '已跟进', 7);
  });

  it('tags 按 JSON 字符串落库', async () => {
    const response = await PATCH(createRequest({ tags: ['bug', 'feature'] }), withParams('3'));

    expect(response.status).toBe(200);
    expect(mockBind).toHaveBeenCalledWith('["bug","feature"]', 3);
  });

  it('记录不存在时返回 404', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    const response = await PATCH(createRequest({ status: 'archived' }), withParams('999'));

    expect(response.status).toBe(404);
  });
});

describe('DELETE /admin/api/feedbacks/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue({ meta: { changes: 1 } });
  });

  it('id 非数字时返回 400', async () => {
    const request = new Request('http://localhost/admin/api/feedbacks/abc', { method: 'DELETE' });
    const response = await DELETE(request, withParams('abc'));

    expect(response.status).toBe(400);
  });

  it('软删除成功', async () => {
    const request = new Request('http://localhost/admin/api/feedbacks/1', { method: 'DELETE' });
    const response = await DELETE(request, withParams('1'));

    expect(response.status).toBe(200);
    expect(mockPrepare).toHaveBeenCalledWith(expect.stringContaining("status = 'deleted'"));
    expect(mockBind).toHaveBeenCalledWith(1);
  });

  it('已删除或不存在时返回 404', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    const request = new Request('http://localhost/admin/api/feedbacks/999', { method: 'DELETE' });
    const response = await DELETE(request, withParams('999'));

    expect(response.status).toBe(404);
  });
});

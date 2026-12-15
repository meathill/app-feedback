import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH } from './route';

const mockRun = vi.fn();
const mockBind = vi.fn(() => ({ run: mockRun }));
const mockPrepare = vi.fn((_sql: string) => ({ bind: mockBind }));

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
  return new Request('http://localhost/admin/api/feedbacks/batch', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

describe('PATCH /admin/api/feedbacks/batch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue({ meta: { changes: 0 } });
  });

  it('should return 400 when ids is empty', async () => {
    const response = await PATCH(createRequest({ ids: [], status: 'processed' }));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('should return 400 when status is invalid', async () => {
    const response = await PATCH(createRequest({ ids: [1], status: 'invalid' }));

    expect(response.status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('should dedupe ids before updating feedbacks', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 2 } });

    const response = await PATCH(createRequest({ ids: [1, 2, 1], status: 'archived' }));

    expect(response.status).toBe(200);
    expect(mockPrepare).toHaveBeenCalledWith(expect.stringContaining('json_each(?)'));
    expect(mockBind).toHaveBeenCalledWith('archived', '[1,2]');
  });

  it('100 个 ID 只需两个参数，已删除记录不可被批量恢复', async () => {
    const ids = Array.from({ length: 100 }, (_, index) => index + 1);
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE feedbacks(id INTEGER PRIMARY KEY, status TEXT)');
      db.prepare("INSERT INTO feedbacks SELECT value, 'pending' FROM json_each(?)").run(JSON.stringify(ids));
      db.exec("UPDATE feedbacks SET status = 'deleted' WHERE id = 1");
      await PATCH(createRequest({ ids, status: 'processed' }));
      expect(mockBind).toHaveBeenCalledWith('processed', JSON.stringify(ids));
      const sql = vi.mocked(mockPrepare).mock.calls[0][0];
      expect(db.prepare(sql).run('processed', JSON.stringify(ids)).changes).toBe(99);
      expect(db.prepare('SELECT status FROM feedbacks WHERE id = 1').get()?.status).toBe('deleted');
    } finally {
      db.close();
    }
  });

  it('拒绝超过 100 个不同 ID', async () => {
    const ids = Array.from({ length: 101 }, (_, index) => index + 1);
    expect((await PATCH(createRequest({ ids, status: 'deleted' }))).status).toBe(400);
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('should return updated count on success', async () => {
    mockRun.mockResolvedValue({ meta: { changes: 3 } });

    const response = await PATCH(createRequest({ ids: [1, 2, 3], status: 'deleted' }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, updated: 3 });
  });
});

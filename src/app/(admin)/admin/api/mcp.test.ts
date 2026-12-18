import { expect, it } from 'vitest';
import * as list from './feedbacks/route';
import * as item from './feedbacks/[id]/route';
import * as batch from './feedbacks/batch/route';
import * as translate from './feedbacks/[id]/translate/route';
import * as stats from './stats/tag-counts/route';

it('MCP 专用路径只复用七个工具所需的管理接口', async () => {
  expect({ ...(await import('./mcp/feedbacks/route')) }).toEqual({ GET: list.GET });
  expect({ ...(await import('./mcp/feedbacks/[id]/route')) }).toEqual({ GET: item.GET, PATCH: item.PATCH });
  expect({ ...(await import('./mcp/feedbacks/batch/route')) }).toEqual({ PATCH: batch.PATCH });
  expect({ ...(await import('./mcp/feedbacks/[id]/translate/route')) }).toEqual({ POST: translate.POST });
  expect({ ...(await import('./mcp/stats/tag-counts/route')) }).toEqual({ GET: stats.GET });
});

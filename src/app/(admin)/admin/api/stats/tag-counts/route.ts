import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextRequest, NextResponse } from 'next/server';

const DEFAULT_DAYS = 30;
const MIN_DAYS = 1;
const MAX_DAYS = 90;

interface TagCountBucket {
  appId: string;
  date: string;
  count: number;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const tag = searchParams.get('tag');
  if (!tag) {
    return NextResponse.json({ error: 'Missing required parameter: tag' }, { status: 400 });
  }

  const parsedDays = parseInt(searchParams.get('days') || '');
  const days = Number.isNaN(parsedDays) ? DEFAULT_DAYS : Math.min(MAX_DAYS, Math.max(MIN_DAYS, parsedDays));
  const sinceSeconds = Math.floor(Date.now() / 1000) - days * 86400;

  const { env } = await getCloudflareContext();

  try {
    const { results } = await env.DB.prepare(
      `SELECT app_id AS appId, date(created_at, 'unixepoch') AS date, COUNT(*) AS count
       FROM feedbacks
       WHERE status != 'deleted' AND created_at >= ?
         AND EXISTS (SELECT 1 FROM json_each(tags) WHERE json_each.value = ?)
       GROUP BY app_id, date ORDER BY date`,
    )
      .bind(sinceSeconds, tag)
      .all<TagCountBucket>();

    const buckets = results.map((row) => ({ appId: row.appId, date: row.date, count: row.count }));

    return NextResponse.json({ tag, days, buckets });
  } catch (error) {
    console.error('Error fetching tag counts:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

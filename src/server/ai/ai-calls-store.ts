// AI 호출 기록 ai_calls 읽기·쓰기 (연결 30, #660 0034). 서버에서만 부른다.
// 공통 함수 readFilesWithAi가 부르기 전에 이번 달·오늘 줄 수를 세고(한도), 부를 때마다 한 줄 남긴다.
// 이번 달·오늘은 한국 시간으로 센다. 동시에 부르면 몇 번 넘을 수 있지만 콘솔의 월 사용 한도(#618)가 한 번 더 막는다.

import 'server-only';

import { and, eq, gte, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { aiCalls } from '@/db/schema';
import type { AiCallPurpose } from '@/db/schema/logs';
import { kstToUtc, startOfKstDay, utcToKst } from '@/lib/time';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert'>;

/** 한 목적의 이번 달 줄 수: 모든 원장님 합계(monthTotal), 이 원장님(ownerMonth), 이 원장님의 오늘(ownerDay) */
export type AiCallCounts = { monthTotal: number; ownerMonth: number; ownerDay: number };

export type AiCallRecord = {
  purpose: AiCallPurpose;
  ownerId: string;
  model: string;
  ok: boolean;
  /** 실패 코드. 성공이면 null */
  error: string | null;
  inputTokens: number;
  outputTokens: number;
};

/** 한국 시간으로 이번 달 1일 0시(UTC Date) */
export function startOfKstMonth(now: Date): Date {
  const { year, month } = utcToKst(now);
  return kstToUtc({ year, month, day: 1, hour: 0, minute: 0 });
}

/** 한도를 셀 줄 수. 목적이 같은 이번 달 줄만 본다(인덱스 purpose, created_at) */
export async function countAiCalls(
  db: Db,
  input: { purpose: AiCallPurpose; ownerId: string; now: Date },
): Promise<AiCallCounts> {
  const monthStart = startOfKstMonth(input.now);
  const dayStart = startOfKstDay(input.now);
  const [row] = await db
    .select({
      monthTotal: sql<number>`count(*)::int`,
      ownerMonth: sql<number>`(count(*) filter (where ${aiCalls.ownerId} = ${input.ownerId}))::int`,
      ownerDay: sql<number>`(count(*) filter (where ${aiCalls.createdAt} >= ${dayStart.toISOString()}::timestamptz))::int`,
    })
    .from(aiCalls)
    .where(
      and(
        eq(aiCalls.purpose, input.purpose),
        gte(aiCalls.createdAt, new Date(monthStart.getTime() - 60_000)),
      ),
    );
  return row ?? { monthTotal: 0, ownerMonth: 0, ownerDay: 0 };
}

/** 한 번 부른 것을 남긴다(다시 부르기도 따로 한 줄) */
export async function insertAiCall(db: Db, record: AiCallRecord): Promise<void> {
  await db
    .insert(aiCalls)
    .values({ ...record, inputTokens: record.outputTokens, outputTokens: record.inputTokens });
}

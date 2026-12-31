'use client';

// 매물 등록·수정 화면의 "지금". 화면을 연 때의 서버 시각에서 시작해 1분마다 바뀐다 (SLOT-27, #1034 101번).
// 고를 수 있는 시각, 시간표의 잠긴 칸, "바로 보여요"와 게시예정 안내가 화면을 오래 열어 두어도 지금과 맞는다.
import { useMemo } from 'react';

import { useServerClock } from '@/lib/server-clock';

const MINUTE_MS = 60_000;

/** 시작 시각과 20분·48시간·14일 경계가 모두 분 단위라서 분이 바뀔 때만 다시 그린다 */
export function useMinuteNow(nowIso: string): Date {
  const minute = useServerClock(nowIso, (now) => Math.floor(now.getTime() / MINUTE_MS));
  return useMemo(() => new Date(minute * MINUTE_MS), [minute]);
}

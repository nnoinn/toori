// 우수의 마지막 날과 끝나는 때(ends_at) 바꾸기 (X-210, A-118). 화면과 서버 어디서나 가져올 수 있다.
// 운영자는 마지막 날(그날까지 혜택)을 고르고, DB에는 그다음 날 0시(한국 시간)를 저장한다.

import { addHours, kstDateKey, kstToUtc } from '@/lib/time';

/** 마지막 날 'YYYY-MM-DD' → 끝나는 때. 모양이 다르거나 달력에 없는 날이면 null. 예: '2028-01-31' → 2월 1일 0시 */
export function endsAtFromLastDay(lastDay: unknown): Date | null {
  const match = typeof lastDay === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(lastDay) : null;
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  // 2월 30일처럼 없는 날은 다른 날짜로 넘어가므로 되돌려 봐서 가른다
  if (kstDateKey(kstToUtc({ year, month, day, hour: 0, minute: 0 })) !== lastDay) return null;
  return kstToUtc({ year, month, day: day + 1, hour: 0, minute: 0 });
}

/** 끝나는 때 → 마지막 날 'YYYY-MM-DD'. 예: 2월 1일 0시 → '2028-01-31' */
export function lastDayKey(endsAt: Date): string {
  return kstDateKey(addHours(endsAt, -24));
}

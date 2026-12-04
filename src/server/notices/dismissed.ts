// 닫은 공지를 기억하는 기기 쿠키(A-107, 11/29 nnoinn (가)). 공지 띠(공통 UI, 'use client')와 띠 조회(read.ts)가 같이 쓴다.
// 브라우저로 실리는 파일이라 DB 코드(src/db/, drizzle-orm)를 가져오지 않는다(12/1 #689, tests/config/client-bundle.test.ts가 막는다).

import { NOTICE_DISMISSED_KEEP } from '@/server/policy/notices';

/**
 * 쿠키 이름. 값은 닫은 공지 번호를 쉼표로 이은 것(가장 최근 것부터 NOTICE_DISMISSED_KEEP개).
 * 로그인하지 않은 손님도 닫을 수 있고, 서버가 읽어 띠를 아예 그리지 않는다
 */
export const NOTICE_DISMISSED_COOKIE = 'toori_closed_notices';

/** 쿠키를 남기는 기간(초). 띠 기간(최대 30일)보다 길게 둔다 */
export const NOTICE_DISMISSED_COOKIE_MAX_AGE = 60 * 60 * 24 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 쿠키 값에서 닫은 공지 번호들. 모양이 틀린 값은 버린다 */
export function parseDismissedNotices(value: string | null | undefined): string[] {
  if (!value) return [];
  const ids = value
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID.test(id));
  return [...new Set(ids)].slice(0, NOTICE_DISMISSED_KEEP);
}

/** 공지 하나를 닫은 뒤의 쿠키 값: 맨 앞에 두고, 가장 최근 NOTICE_DISMISSED_KEEP개만 남긴다 */
export function addDismissedNotice(value: string | null | undefined, noticeId: string): string {
  const id = noticeId.toLowerCase();
  const rest = parseDismissedNotices(value).filter((item) => item !== id);
  return [id, ...rest].slice(0, NOTICE_DISMISSED_KEEP).join(',');
}

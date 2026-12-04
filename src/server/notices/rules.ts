// 공지(A-107)의 순수 규칙: 입력 검사, 알림함 문구, 본문 주소, 대상 이름표. DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다.
// DB 스키마에서는 타입만 가져온다(값을 가져오면 브라우저로 DB 표 정의가 실린다, 12/1 #689). 대상 목록은 이름표 키로 보고,
// 키가 DB 대상 목록(NOTICE_AUDIENCES)과 같은지는 rules.test.ts가 본다. 닫은 공지 쿠키는 dismissed.ts에 있다.

import type { NoticeAudience } from '@/db/schema/notifications';
import {
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BANNER_DAYS_MIN,
  NOTICE_BODY_MAX,
  NOTICE_INBOX_PREVIEW_MAX,
  NOTICE_TITLE_MAX,
} from '@/server/policy/notices';

import type { NoticeErrorCode } from './errors';

/** 공지를 받는 계정 종류(띠·본문 화면) */
export type NoticeAccount = 'customer' | 'owner';

/** 알림 기록의 이벤트 이름 */
export const NOTICE_EVENT = 'notice.posted';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 대상 이름표(운영자 공지 화면). 키가 곧 대상 목록이다 */
export const NOTICE_AUDIENCE_LABELS: Record<NoticeAudience, string> = {
  all: '전체',
  customer: '고객만',
  owner: '원장님만',
};

/** 대상 목록(이름표 순서) */
export const NOTICE_AUDIENCE_OPTIONS = Object.keys(NOTICE_AUDIENCE_LABELS) as NoticeAudience[];

/** 그 계정에 보이는 공지 대상 */
export function noticeAudiencesFor(account: NoticeAccount): NoticeAudience[] {
  return ['all', account];
}

/** 대상이 그 계정 종류를 포함하는지 */
export function noticeReaches(audience: NoticeAudience, account: NoticeAccount): boolean {
  return audience === 'all' || audience === account;
}

/** 알림함 제목 */
export function noticeInboxTitle(title: string): string {
  return `[공지] ${title}`;
}

/** 알림함 내용 줄: 줄바꿈·여러 칸 공백을 한 칸으로 줄이고 앞 NOTICE_INBOX_PREVIEW_MAX자(넘으면 …) */
export function noticePreview(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > NOTICE_INBOX_PREVIEW_MAX
    ? `${chars.slice(0, NOTICE_INBOX_PREVIEW_MAX).join('')}…`
    : flat;
}

/** 공지 본문 화면 주소(연결 24). 알림함 알림과 띠의 [자세히 보기]가 연다 */
export function noticeHref(account: NoticeAccount, noticeId: string): string {
  return account === 'owner' ? `/owner/notices/${noticeId}` : `/notices/${noticeId}`;
}

/** 같은 공지는 계정마다 알림함에 한 번만 */
export function noticeDedupeKey(noticeId: string, account: NoticeAccount, userId: string): string {
  return `${NOTICE_EVENT}:${noticeId}:${account}:${userId}`;
}

/** 띠를 내리는 때: 쓴 때부터 days일 */
export function noticeBannerEndsAt(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

/** 띠가 지금 보이는 중인지(쓴 때부터 끝나는 때 전까지) */
export function isNoticeBannerShowing(notice: { bannerEndsAt: Date }, now: Date): boolean {
  return notice.bannerEndsAt.getTime() > now.getTime();
}

export type NoticeInput = {
  title: string;
  body: string;
  audience: NoticeAudience;
  bannerDays: number;
};

/** 운영자가 쓴 공지를 검사한다. 제목·본문은 앞뒤 공백을 뺀 값으로 돌려준다(글자 수는 그 값으로 센다) */
export function checkNoticeInput(
  input: unknown,
): { ok: true; data: NoticeInput } | { ok: false; code: NoticeErrorCode } {
  const raw = (input ?? {}) as Record<string, unknown>;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const body = typeof raw.body === 'string' ? raw.body.trim() : '';
  if (title === '') return { ok: false, code: 'TITLE_REQUIRED' };
  if (Array.from(title).length > NOTICE_TITLE_MAX) return { ok: false, code: 'TITLE_TOO_LONG' };
  if (body === '') return { ok: false, code: 'BODY_REQUIRED' };
  if (Array.from(body).length > NOTICE_BODY_MAX) return { ok: false, code: 'BODY_TOO_LONG' };
  const audience = raw.audience;
  if (typeof audience !== 'string' || !Object.hasOwn(NOTICE_AUDIENCE_LABELS, audience)) {
    return { ok: false, code: 'AUDIENCE_INVALID' };
  }
  const days = raw.bannerDays;
  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    days < NOTICE_BANNER_DAYS_MIN ||
    days > NOTICE_BANNER_DAYS_MAX
  ) {
    return { ok: false, code: 'BANNER_DAYS_INVALID' };
  }
  return {
    ok: true,
    data: { title, body, audience: audience as NoticeAudience, bannerDays: days },
  };
}

// 공지(A-107)의 순수 규칙: 입력 검사, 알림함 문구, 본문 주소, 닫은 공지 쿠키. DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다.

import { NOTICE_AUDIENCES, type NoticeAudience } from '@/db/schema/notifications';
import {
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BANNER_DAYS_MIN,
  NOTICE_BODY_MAX,
  NOTICE_DISMISSED_KEEP,
  NOTICE_INBOX_PREVIEW_MAX,
  NOTICE_TITLE_MAX,
} from '@/server/policy/notices';

import type { NoticeErrorCode } from './errors';

/** 공지를 받는 계정 종류(띠·본문 화면) */
export type NoticeAccount = 'customer' | 'owner';

/** 알림 기록의 이벤트 이름 */
export const NOTICE_EVENT = 'notice.posted';

/**
 * 닫은 공지를 기억하는 기기 쿠키(11/29 nnoinn (가)). 값은 닫은 공지 번호를 쉼표로 이은 것(가장 최근 것부터 NOTICE_DISMISSED_KEEP개).
 * 로그인하지 않은 손님도 닫을 수 있고, 서버가 읽어 띠를 아예 그리지 않는다
 */
export const NOTICE_DISMISSED_COOKIE = 'toori_closed_notices';

/** 쿠키를 남기는 기간(초). 띠 기간(최대 30일)보다 길게 둔다 */
export const NOTICE_DISMISSED_COOKIE_MAX_AGE = 60 * 60 * 24 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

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
  if (typeof audience !== 'string' || !(NOTICE_AUDIENCES as readonly string[]).includes(audience)) {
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

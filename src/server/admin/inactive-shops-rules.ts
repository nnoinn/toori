// 활동이 줄어든 샵(A-112, 3단계 3-B). 2주(INACTIVE_SHOP_DAYS) 넘게 새 매물이 없는 승인된 샵을 운영자에게 보여 주고,
// 운영자가 그 샵 원장님에게 알림을 보내거나(A-109 대상 알림, 정보성) [연락함] 표시를 남긴다. 화면과 서버가 같이 쓴다.
// 알림은 정해 둔 양식 중에서 고르거나 직접 쓴다(12/15 nnoinn). 직접 쓰기도 정보성만이다.

import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';
import { checkTargetNotifyInput, type TargetNotifyInput } from '@/server/target-notify/rules';

import type { InactiveShopErrorCode } from './inactive-shops-errors';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 운영자 [연락함] 표시(admin_actions.action). 대상은 샵(target_type 'shop'), 메모는 선택 */
export const SHOP_CONTACTED_ACTION = 'shop.contacted';
export const SHOP_TARGET_TYPE = 'shop';

/**
 * 이 시각보다 전에 마지막 매물을 올렸으면(매물이 없으면 승인 시각) 활동이 줄어든 샵이다. 같은 시각은 아직 아니다.
 * [연락함]을 이 시각 뒤에 남긴 샵은 첫 화면 카드 수에서 뺀다
 */
export function inactiveCutoff(now: Date): Date {
  return new Date(now.getTime() - INACTIVE_SHOP_DAYS * DAY_MS);
}

/** 며칠 지났는지(24시간 단위, 내림). 미래 시각이면 0 */
export function daysSince(now: Date, at: Date): number {
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));
}

/** 원장님에게 보내는 알림 문구. url은 누르면 열 화면이고, null이면 원장님 알림함이 열린다 */
export type InactiveShopNotice = { title: string; body: string; url: string | null };

/** 누르면 열 원장님 화면. 직접 쓰기에서는 이 중에서만 고른다(고르지 않으면 알림함) */
export const INACTIVE_SHOP_NOTICE_LINKS = [
  { url: '/owner/slots/new', label: '매물 등록' },
  { url: '/owner/settings/images', label: '사진·링크' },
  { url: '/owner/settings/menu', label: '메뉴·가격표' },
  { url: '/owner/settings/shop', label: '샵 정보' },
  { url: '/owner/inquiries/new', label: '새 문의 쓰기' },
] as const;

/** [알림 보내기] 양식(🟡 문구, 12/15 nnoinn). 첫 양식이 기본이다. 모두 서비스 이용 안내(정보성)다 */
export const INACTIVE_SHOP_TEMPLATES = [
  {
    key: 'post_slots',
    label: '빈 시간 올리기',
    title: '이번 주 빈 시간을 올려 보세요',
    body: '빈 시간을 할인 매물로 올리면 근처 손님에게 바로 보여요.',
    url: '/owner/slots/new',
  },
  {
    key: 'cancelled_time',
    label: '취소로 빈 시간 올리기',
    title: '예약이 취소된 시간도 바로 올릴 수 있어요',
    body: '갑자기 빈 시간이 생기면 할인 매물로 올려 보세요. 근처 손님이 바로 예약할 수 있어요.',
    url: '/owner/slots/new',
  },
  {
    key: 'photos_menu',
    label: '사진·메뉴 채우기',
    title: '샵 사진과 메뉴를 채워 보세요',
    body: '사진과 메뉴 설명이 있으면 손님이 샵을 더 믿고 예약해요.',
    url: '/owner/settings/images',
  },
  {
    key: 'help',
    label: '도움 안내',
    title: '매물 올리기가 어려우신가요?',
    body: '궁금한 점을 문의로 남겨 주시면 투리가 도와드릴게요.',
    url: '/owner/inquiries/new',
  },
] as const satisfies readonly (InactiveShopNotice & { key: string; label: string })[];

/** 양식 대신 운영자가 제목·본문을 직접 쓴다 */
export const CUSTOM_NOTICE_KEY = 'custom';

export type InactiveShopNoticeKey =
  (typeof INACTIVE_SHOP_TEMPLATES)[number]['key'] | typeof CUSTOM_NOTICE_KEY;

/** 누르면 열 화면 이름. 정해 둔 화면이 아니면(알림함) '알림함' */
export function noticeLinkLabel(url: string | null): string {
  return INACTIVE_SHOP_NOTICE_LINKS.find((link) => link.url === url)?.label ?? '알림함';
}

const NOTICE_TEXT_CODES = [
  'TITLE_REQUIRED',
  'TITLE_TOO_LONG',
  'BODY_REQUIRED',
  'BODY_TOO_LONG',
] as const;

/**
 * 화면이 보낸 알림 고르기({ template, title, body, url })를 보낼 문구로 바꾼다. 양식이면 서버의 양식 문구를 쓰고 화면이 보낸
 * 제목·본문은 쓰지 않는다. 직접 쓰기면 대상 지정 알림(A-109)과 같은 검사(앞뒤 공백 빼고 제목 40자·본문 200자)를 하고,
 * 누르면 열 화면은 INACTIVE_SHOP_NOTICE_LINKS 중 하나이거나 비어야 한다(비면 알림함)
 */
export function checkInactiveShopNotice(
  raw: unknown,
): { ok: true; notice: InactiveShopNotice } | { ok: false; code: InactiveShopErrorCode } {
  const input = (raw ?? {}) as Record<string, unknown>;
  const template = INACTIVE_SHOP_TEMPLATES.find((item) => item.key === input.template);
  if (template) {
    return { ok: true, notice: { title: template.title, body: template.body, url: template.url } };
  }
  if (input.template !== CUSTOM_NOTICE_KEY) return { ok: false, code: 'NOTICE_INVALID' };

  const url = input.url ?? '';
  if (
    typeof url !== 'string' ||
    (url !== '' && !INACTIVE_SHOP_NOTICE_LINKS.some((link) => link.url === url))
  ) {
    return { ok: false, code: 'LINK_INVALID' };
  }
  const checked = checkTargetNotifyInput({
    audience: 'owner',
    accountIds: null,
    kind: 'info',
    regionCodes: [],
    categories: [],
    title: input.title,
    body: input.body,
    url: '',
  });
  if (!checked.ok) {
    const code = NOTICE_TEXT_CODES.find((item) => item === checked.code);
    return { ok: false, code: code ?? 'NOTICE_INVALID' };
  }
  return {
    ok: true,
    notice: {
      title: checked.data.title,
      body: checked.data.body,
      url: url === '' ? null : url,
    },
  };
}

/** 그 샵 원장님 한 명에게 보내는 정보성 대상 알림(A-109). 원장님에게는 광고성 알림을 보내지 않는다 */
export function inactiveShopNoticeInput(
  ownerId: string,
  notice: InactiveShopNotice,
): TargetNotifyInput {
  return {
    audience: 'owner',
    accountIds: [ownerId],
    kind: 'info',
    regionCodes: [],
    categories: [],
    ...notice,
  };
}

/** [연락함] 메모: 앞뒤 공백을 빼고, 비었거나 글자가 아니면 null. 상한(ADMIN_REASON_LIMIT)을 넘으면 실패 */
export function toContactMemo(raw: unknown): { ok: true; memo: string | null } | { ok: false } {
  const memo = typeof raw === 'string' ? raw.trim() : '';
  if (memo.length > ADMIN_REASON_LIMIT) return { ok: false };
  return { ok: true, memo: memo === '' ? null : memo };
}

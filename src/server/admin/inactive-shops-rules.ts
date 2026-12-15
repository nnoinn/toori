// 활동이 줄어든 샵(A-112, 3단계 3-B). 2주(INACTIVE_SHOP_DAYS) 넘게 새 매물이 없는 승인된 샵을 운영자에게 보여 주고,
// 운영자가 그 샵 원장님에게 알림을 보내거나(A-109 대상 알림, 정보성) [연락함] 표시를 남긴다. 화면과 서버가 같이 쓴다.

import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';
import type { TargetNotifyInput } from '@/server/target-notify/rules';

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

/** [알림 보내기]로 보내는 알림. 누르면 원장님 매물 등록 화면이 열린다(🟡 문구) */
export const INACTIVE_SHOP_NOTICE = {
  title: '이번 주 빈 시간을 올려 보세요',
  body: '빈 시간을 할인 매물로 올리면 근처 손님에게 바로 보여요.',
  url: '/owner/slots/new',
} as const;

/** 그 샵 원장님 한 명에게 보내는 정보성 대상 알림(A-109). 원장님에게는 광고성 알림을 보내지 않는다 */
export function inactiveShopNoticeInput(ownerId: string): TargetNotifyInput {
  return {
    audience: 'owner',
    accountId: ownerId,
    kind: 'info',
    regionCodes: [],
    categories: [],
    ...INACTIVE_SHOP_NOTICE,
  };
}

/** [연락함] 메모: 앞뒤 공백을 빼고, 비었거나 글자가 아니면 null. 상한(ADMIN_REASON_LIMIT)을 넘으면 실패 */
export function toContactMemo(raw: unknown): { ok: true; memo: string | null } | { ok: false } {
  const memo = typeof raw === 'string' ? raw.trim() : '';
  if (memo.length > ADMIN_REASON_LIMIT) return { ok: false };
  return { ok: true, memo: memo === '' ? null : memo };
}

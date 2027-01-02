// 알림 보내기 화면(A-109)의 주소와 문구. 서버·화면 어디서나 쓴다.

import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';
import type { TargetKind } from '@/server/target-notify/rules';

/** 알림 보내기 화면 주소. 고객(customers.id)이나 원장님(owners.id) 한 사람을 정해 열 수 있다 */
export function targetNotifyHref(to: { customer?: string; owner?: string } = {}): string {
  if (to.customer) return `/admin/notify?customer=${encodeURIComponent(to.customer)}`;
  if (to.owner) return `/admin/notify?owner=${encodeURIComponent(to.owner)}`;
  return '/admin/notify';
}

const people = (count: number) => `${count.toLocaleString('ko-KR')}명`;

/** 받을 사람을 세어 보니 지금은 보낼 수 없는 까닭. 보낼 수 있으면 null */
export function sendBlockedText({
  count,
  quietHours,
}: {
  count: number;
  quietHours: boolean;
}): string | null {
  if (count === 0) return TARGET_NOTIFY_ERRORS.NO_RECIPIENTS;
  return quietHours ? TARGET_NOTIFY_ERRORS.QUIET_HOURS : null;
}

/** 확인 창을 연 사이에 받을 사람 수가 바뀌어서 보내지 않고 새 수로 다시 물을 때 */
export function recountText(count: number): string {
  return `그사이 받을 사람 수가 바뀌어서 아직 보내지 않았어요. 지금은 ${people(count)}이에요.`;
}

/** 보낸 뒤 결과 문구 */
export function sentSummaryText({
  count,
  pushCount,
}: {
  count: number;
  pushCount: number;
}): string {
  const push =
    pushCount > 0
      ? `푸시 알림을 켜 둔 ${people(pushCount)}은 푸시로도 받아요.`
      : '푸시 알림을 켜 둔 사람은 없어요.';
  return `${people(count)}에게 보냈어요. 알림함에 들어갔고, ${push}`;
}

/** 회원 목록에서 고른 사람 중 몇 명이 받는지(A-109 ③). 빠지는 사람이 있으면 까닭을 같이 적는다 */
export function chosenCountText(input: {
  chosen: number;
  count: number;
  kind: TargetKind;
}): string {
  const { chosen, count, kind } = input;
  const left = chosen - count;
  if (left <= 0) return `고른 ${people(chosen)}이 모두 받아요.`;
  const why = kind === 'ad' ? '광고성 정보 수신에 동의하지 않았거나 탈퇴한' : '그사이 탈퇴한';
  return `고른 ${people(chosen)} 중 ${people(count)}이 받아요. ${why} ${people(left)}은 빠져요.`;
}

// 손님이 고른 추가 요금 옵션 확인 (S-111 ②, #659 4장). 계산만 한다. 예약 확인(getMyHold·previewCheckoutAmount)과 결제 시작(startPayment),
// 쿠폰 목록(getMyCoupons)이 같은 함수로 확인해서 결과가 늘 같다.
//
// - 고를 수 있는 것은 그 매물에 지금 복사돼 있는 옵션 줄(slots.extra_options)이다. 손님이 보낸 id만 믿고 이름·금액은 매물 줄에서 가져온다
// - 없는 id, 같은 id 두 번, 같은 묶음(group)에서 둘 이상이면 실패(INVALID_OPTIONS). 묶음도 고르지 않아도 된다(S-111 5번)
// - 고른 줄은 매물에 적힌 순서 그대로 돌려준다(주문에 그대로 복사한다)

import { z } from 'zod';

import type { ExtraOption } from '@/db/schema/shops';
import { EXTRA_OPTIONS_PER_MENU } from '@/server/policy/extra-options';

/** 화면이 보내는 고른 옵션 id 목록. 매물 하나의 옵션 줄 수(10)를 넘을 수 없다. 모양이 틀리면 INVALID_OPTIONS */
export const optionIdsSchema = z.array(z.string().min(1).max(100)).max(EXTRA_OPTIONS_PER_MENU);

export type PickedOptions = {
  /** 고른 옵션 줄(매물에 적힌 순서) */
  options: ExtraOption[];
  /** 고른 옵션 금액 합(할인 없는 정가) */
  optionsAmount: number;
};

/** 고른 옵션 id를 매물의 옵션 줄로 바꾼다. 고를 수 없는 조합이면 null */
export function pickExtraOptions(
  slotOptions: readonly ExtraOption[],
  optionIds: readonly string[],
): PickedOptions | null {
  const wanted = new Set(optionIds);
  if (wanted.size !== optionIds.length) return null;
  const options = slotOptions.filter((option) => wanted.has(option.id));
  if (options.length !== wanted.size) return null;
  const groups = options
    .map((option) => option.group)
    .filter((group) => group !== undefined && group !== '');
  if (new Set(groups).size !== groups.length) return null;
  return {
    options,
    optionsAmount: options.reduce((sum, option) => sum + option.amount, 0),
  };
}

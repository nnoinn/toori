// 시간대 매물 할인율 수정 (11/16 정민석). 대시보드 시간대 줄의 [수정] 창과 서버 함수가 같이 쓴다.
// - 바꿀 수 있는 것은 서비스마다 할인율뿐이다. 시간은 바꾸지 않는다(바꾸려면 마감하고 새로 등록)
// - 할인율은 등록과 같은 선택지(10~50%)이고, 할인가는 등록과 같은 계산(calcSalePrice)으로 서버가 다시 만든다
// - 올린 서비스를 빼거나 더하지 않는다. 시간대에 없는 서비스를 보내면 받지 않는다
// - 창은 바꾼 서비스만 보내고, 보내지 않은 서비스는 지금 값 그대로다. 두 사람이 창을 같이 열어 서로 다른 서비스를 바꿔도
//   늦게 저장한 쪽이 먼저 바꾼 할인율을 되돌리지 않는다(#1034 원-4). 같은 서비스를 바꿨으면 늦은 쪽은 아무것도 저장하지 않고
//   다른 사람이 바꿨다고 알린다. 그래서 창을 연 때의 할인율(openedRate)을 같이 보낸다(SLOT-19)
// - 이미 예약됐거나 손님이 결제 중인 칸은 [예약하기] 때 값을 복사해 둔 매물이라 그 가격 그대로다. 새 할인율은 다음 [예약하기]부터

import { z } from 'zod';

import { calcSalePrice, DISCOUNT_RATE_OPTIONS, type DiscountRate } from '@/server/policy';

import { EDITED_BY_OTHER } from '../../edited-by-other';

/** 시간대 서비스 하나의 지금 값 */
export type WindowRateMenu = { menuId: string; listPrice: number; discountRate: number };

/** 저장할 서비스 하나 */
export type WindowRateUpdate = { menuId: string; discountRate: DiscountRate; salePrice: number };

export const WINDOW_RATES_MESSAGES = {
  INVALID_INPUT: '서비스마다 할인율을 골라 주세요',
  WINDOW_NOT_FOUND: '시간대 매물을 찾을 수 없어요',
  /** 디자이너 계정이 다른 디자이너나 디자이너를 정하지 않은 서비스가 같이 든 시간대를 고치려 할 때(S-415) */
  WINDOW_SHARED:
    '다른 디자이너의 서비스가 같이 든 시간대라 수정할 수 없어요. 원장님이나 매니저에게 말해 주세요',
  WINDOW_CLOSED: '이미 마감했거나 시간이 지난 시간대 매물이라 고칠 수 없어요',
  MENUS_CHANGED: '시간대의 서비스가 바뀌었어요. 화면을 새로 고친 뒤 다시 골라 주세요',
  EDITED_BY_OTHER: EDITED_BY_OTHER.message,
} as const;

export type WindowRatesProblem = keyof typeof WINDOW_RATES_MESSAGES;

/** 시간을 바꾸려면 어떻게 하는지(창 위 안내) */
export const WINDOW_TIME_LOCKED_NOTICE =
  '시간은 바꿀 수 없어요. 시간을 바꾸려면 [마감]하고 새로 등록해 주세요.';

export const windowRatesSchema = z.object({
  windowId: z.uuid(),
  rates: z
    .array(
      z.object({
        menuId: z.uuid(),
        discountRate: z
          .number()
          .refine((rate): rate is DiscountRate =>
            (DISCOUNT_RATE_OPTIONS as readonly number[]).includes(rate),
          ),
        openedRate: z.number(),
      }),
    )
    .min(1),
});

export type WindowRatesInput = {
  windowId: string;
  /** openedRate: 창을 연 때의 할인율 */
  rates: { menuId: string; discountRate: number; openedRate: number }[];
};

/** 창에서 보낼 값: 창을 열었을 때와 할인율이 달라진 서비스만, 연 때의 할인율과 같이 */
export function changedWindowRates(
  opened: readonly { menuId: string; discountRate: number }[],
  chosen: Readonly<Record<string, number>>,
): WindowRatesInput['rates'] {
  return opened
    .filter((menu) => chosen[menu.menuId] !== menu.discountRate)
    .map((menu) => ({
      menuId: menu.menuId,
      discountRate: chosen[menu.menuId],
      openedRate: menu.discountRate,
    }));
}

/** 보낸 할인율이 모두 지금 값인지. 연결이 끊겨 답을 받지 못했을 때 이미 저장됐는지 본다(ERR-05) */
export function windowRatesSaved(
  latest: readonly { menuId: string; discountRate: number }[],
  sent: WindowRatesInput['rates'],
): boolean {
  return sent.every(({ menuId, discountRate }) =>
    latest.some((menu) => menu.menuId === menuId && menu.discountRate === discountRate),
  );
}

/**
 * 보낸 할인율을 저장할 값으로. 시간대에 있는 서비스만, 한 번씩만 받는다. 보내지 않은 서비스는 바꾸지 않는다.
 * 할인율이 그대로인 서비스는 빼고 돌려준다(바뀐 것이 없으면 빈 목록).
 * 보낸 서비스 중 하나라도 창을 연 사이 다른 사람이 바꿨으면(지금 할인율이 연 때와도, 바꾸려는 값과도 다르면) 아무것도 저장하지 않는다
 */
export function planWindowRates(
  current: readonly WindowRateMenu[],
  rates: readonly { menuId: string; discountRate: DiscountRate; openedRate: number }[],
):
  | { ok: true; updates: WindowRateUpdate[] }
  | { ok: false; problem: 'MENUS_CHANGED' | 'EDITED_BY_OTHER' } {
  const sent = new Map(rates.map((rate) => [rate.menuId, rate]));
  const known = new Set(current.map((menu) => menu.menuId));
  const valid = sent.size === rates.length && rates.every((rate) => known.has(rate.menuId));
  if (!valid) return { ok: false, problem: 'MENUS_CHANGED' };
  const editedByOther = current.some((menu) => {
    const rate = sent.get(menu.menuId);
    return rate && menu.discountRate !== rate.openedRate && menu.discountRate !== rate.discountRate;
  });
  if (editedByOther) return { ok: false, problem: 'EDITED_BY_OTHER' };
  const updates = current.flatMap((menu) => {
    const discountRate = sent.get(menu.menuId)?.discountRate;
    return discountRate === undefined || discountRate === menu.discountRate
      ? []
      : [
          {
            menuId: menu.menuId,
            discountRate,
            salePrice: calcSalePrice(menu.listPrice, discountRate),
          },
        ];
  });
  return { ok: true, updates };
}

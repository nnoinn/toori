// 추가 요금 옵션 보이기(S-111 ①, #662·#658). 매물 상세의 가격 바로 아래에 둔다. 시간대 상세도 서비스마다 같은 규칙으로 쓴다.
// 화면과 서버 어디서나 쓴다(DB 코드는 타입만 가져온다).
// - 줄은 원장님이 적은 순서 그대로 "{이름} +{금액}원"이다. 옵션은 할인 없이 정가다(11/29 nnoinn)
// - 하나만 고르기 묶음(group)은 메뉴 저장 때 같은 묶음 줄을 붙여 둔다(#658). 그래서 이어진 같은 묶음 줄을 묶음 이름 아래에 모은다
// - 옵션이 없으면 아무것도 보이지 않는다. 목록 카드에는 넣지 않는다(🟡)

import type { ExtraOption } from '@/db/schema/shops';
import { formatWon } from '@/lib/format';

/** 상자 제목과 안내(12/2 정찬형: 할인가 바로 아래라 옵션도 할인되는 것처럼 보이지 않게 "할인 없음"을 같이 둔다) */
export const EXTRA_OPTIONS_TITLE = '추가 요금 옵션';
export const EXTRA_OPTIONS_NO_DISCOUNT = '할인 없이 정가예요';
/** 묶음 이름 옆 안내(#658 🟡) */
export const EXTRA_OPTION_GROUP_HINT = '하나만 고를 수 있어요';
/** 시간대 상세에서 고르지 않은 서비스에 옵션이 있다는 작은 표시(12/2 정찬형: 옵션 상자는 고른 서비스에만) */
export const EXTRA_OPTIONS_HINT = '추가 요금 있음';

/** 옵션 묶음 하나. group이 null이면 묶음에 넣지 않은 줄들(따로 고르는 옵션)이다 */
export type ExtraOptionBlock = { group: string | null; options: ExtraOption[] };

/** 묶음 이름(앞뒤 공백을 뺀 값). 비었거나 공백뿐이면 묶음이 아니다. 예약 확인의 고르기(S-111 ②)도 이 이름으로 묶음을 가른다 */
export function extraOptionGroup(option: ExtraOption): string | null {
  const group = option.group?.trim();
  return group ? group : null;
}

/**
 * 적은 순서 그대로, 이어진 같은 묶음 줄끼리 모은다. 묶음 없는 줄도 이어진 것끼리 한 덩어리다.
 * 같은 묶음 줄이 떨어져 있으면(메뉴 저장이 붙여 두므로 보통 없다) 순서를 지키려고 따로 보여 준다
 */
export function extraOptionBlocks(options: readonly ExtraOption[]): ExtraOptionBlock[] {
  const blocks: ExtraOptionBlock[] = [];
  for (const option of options) {
    const group = extraOptionGroup(option);
    const last = blocks.at(-1);
    if (last && last.group === group) last.options.push(option);
    else blocks.push({ group, options: [option] });
  }
  return blocks;
}

/** 옵션 금액 글자: "+5,000원" */
export function extraOptionAmountText(amount: number): string {
  return `+${formatWon(amount)}`;
}

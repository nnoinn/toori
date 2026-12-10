// 예약 확인에서 추가 요금 옵션 고르기(S-111 ②, C-401, #662). 화면과 테스트가 같이 쓴다.
// - 하나만 고르기 묶음(group)은 묶음마다 하나까지 고른다. 🟡 묶음도 고르지 않아도 된다(명세 5번)
// - 묶음 밖 옵션은 여러 개를 고른다. 수량은 두지 않는다
// - 고른 것은 매물 옵션 id 목록이다. 서버(previewCheckoutAmount·startPayment)에 그대로 넘기고 금액은 서버가 정한다
// - 목록은 늘 원장님이 적은 순서다. 고른 순서가 달라도 같은 선택이면 같은 목록이다
// 묶음은 앞뒤 공백을 뺀 묶음 이름으로 가른다(매물 상세 보이기와 같은 extraOptionGroup)

import { extraOptionGroup } from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';
import type { ExtraOption } from '@/db/schema/shops';

/** 고른 id만 적은 순서로 남긴다. 매물에 없는 id는 빠진다 */
function inOrder(options: readonly ExtraOption[], picked: ReadonlySet<string>): string[] {
  return options.filter((option) => picked.has(option.id)).map((option) => option.id);
}

/** 그 묶음에서 고른 옵션 id. 고르지 않았으면 null */
export function pickedIdInGroup(
  options: readonly ExtraOption[],
  selected: readonly string[],
  group: string,
): string | null {
  const picked = new Set(selected);
  return (
    options.find((option) => extraOptionGroup(option) === group && picked.has(option.id))?.id ??
    null
  );
}

/**
 * 하나만 고르기 묶음에서 고른다. optionId가 null이면 '고르지 않음'이다.
 * 같은 묶음에서 전에 고른 옵션은 빠지고, 다른 묶음과 묶음 밖 옵션은 그대로다
 */
export function pickInGroup(
  options: readonly ExtraOption[],
  selected: readonly string[],
  group: string,
  optionId: string | null,
): string[] {
  const picked = new Set(selected);
  for (const option of options) {
    if (extraOptionGroup(option) === group) picked.delete(option.id);
  }
  const target = options.find(
    (option) => option.id === optionId && extraOptionGroup(option) === group,
  );
  if (target) picked.add(target.id);
  return inOrder(options, picked);
}

/** 옵션 하나를 켜거나 끈다. 묶음 옵션을 켜면 같은 묶음의 다른 옵션은 빠진다 */
export function toggleOption(
  options: readonly ExtraOption[],
  selected: readonly string[],
  optionId: string,
  checked: boolean,
): string[] {
  const option = options.find((item) => item.id === optionId);
  const group = option ? extraOptionGroup(option) : null;
  if (option && checked && group !== null) return pickInGroup(options, selected, group, optionId);
  const picked = new Set(selected);
  if (option && checked) picked.add(option.id);
  else picked.delete(optionId);
  return inOrder(options, picked);
}

/** 고른 옵션 줄(적은 순서). 결제 금액 아래·내 예약에 이름과 금액을 보여 줄 때 쓴다 */
export function pickedOptions(
  options: readonly ExtraOption[],
  selected: readonly string[],
): ExtraOption[] {
  const picked = new Set(selected);
  return options.filter((option) => picked.has(option.id));
}

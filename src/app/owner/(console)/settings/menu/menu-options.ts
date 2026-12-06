// 메뉴의 추가 요금 옵션(S-111 ①, #658·#659). 메뉴 창('use client')과 서버 함수가 같이 쓰는 검사와 모양.
// - 옵션은 선택이다. 한 줄에 이름과 금액, 하나만 고르기 묶음 이름(선택)이고, 메뉴 하나에 10줄까지다
// - 숫자 한도는 정책 값(src/server/policy/extra-options.ts), 줄 모양(ExtraOption)은 스키마 파일에 있다
// - id는 줄을 만들 때 정하고 이름·금액을 고쳐도 바꾸지 않는다(3-B에서 손님이 고른 옵션을 이 id로 가리킨다)
// - 같은 묶음 줄은 저장할 때 붙여 둔다. 그래서 읽는 쪽(손님 화면·매물 등록 확인)은 목록 순서대로 보여 주기만 하면 묶음이 모여 있다(#658)

import { isUuid } from '@/lib/uuid';
import { formatWon } from '@/lib/format';
import {
  EXTRA_OPTION_AMOUNT_MAX,
  EXTRA_OPTION_AMOUNT_MIN,
  EXTRA_OPTION_AMOUNT_STEP,
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
  EXTRA_OPTIONS_PER_MENU,
  type ExtraOption,
} from '@/server/policy';

/** 메뉴 창의 옵션 한 줄(입력칸 그대로). 새 줄의 id는 화면 key로만 쓰는 임시 값(uuid가 아님)이라 저장할 때 새로 만든다 */
export type ExtraOptionInput = { id: string; name: string; amount: string; group: string };

export type ExtraOptionRowErrors = Partial<Record<'name' | 'amount' | 'group', string>>;

/** 저장된 옵션을 메뉴 창 입력칸 모양으로. 금액은 천 단위 쉼표를 붙인다 */
export function optionInputsFrom(options: readonly ExtraOption[]): ExtraOptionInput[] {
  return options.map((option) => ({
    id: option.id,
    name: option.name,
    amount: option.amount.toLocaleString('ko-KR'),
    group: option.group ?? '',
  }));
}

/** [옵션 추가]로 더하는 빈 줄 */
export function emptyOptionInput(): ExtraOptionInput {
  return { id: `new-${Math.random().toString(36).slice(2)}`, name: '', amount: '', group: '' };
}

/** 같은 묶음 줄을 처음 나온 자리에 붙인다. 묶음 밖 줄과 묶음끼리의 순서는 원장님이 적은 순서 그대로다 */
export function groupTogether(options: readonly ExtraOption[]): ExtraOption[] {
  const placed = new Set<string>();
  return options.flatMap((option) => {
    if (!option.group) return [option];
    if (placed.has(option.group)) return [];
    placed.add(option.group);
    return options.filter((item) => item.group === option.group);
  });
}

/** 보여 줄 때 이어진 같은 묶음 줄을 한 덩어리로. 묶음 밖 줄은 group이 null인 한 줄짜리 덩어리다 */
export function optionBlocks(
  options: readonly ExtraOption[],
): { group: string | null; options: ExtraOption[] }[] {
  const blocks: { group: string | null; options: ExtraOption[] }[] = [];
  for (const option of options) {
    const last = blocks.at(-1);
    if (option.group && last?.group === option.group) last.options.push(option);
    else blocks.push({ group: option.group ?? null, options: [option] });
  }
  return blocks;
}

/**
 * 한 줄 요약(시간대 등록 확인 표처럼 좁은 곳). 예: "기장(하나만) 어깨 아래 +5,000원, 가슴 아래 +10,000원 · 클리닉 추가 +20,000원"
 */
export function optionsSummaryText(options: readonly ExtraOption[]): string {
  return optionBlocks(options)
    .map((block) => {
      const items = block.options
        .map((option) => `${option.name} ${optionAmountLabel(option.amount)}`)
        .join(', ');
      return block.group ? `${block.group}(하나만) ${items}` : items;
    })
    .join(' · ');
}

/** 금액 문구. 예: "+5,000원" */
export function optionAmountLabel(amount: number): string {
  return `+${formatWon(amount)}`;
}

/**
 * 옵션 줄들을 검사해서 저장할 값으로 바꾼다. 줄이 없으면 빈 목록(옵션 없음)이다.
 * - 이름: 앞뒤 공백을 빼고 1~30자. 한 메뉴 안에서 같은 이름은 막는다(대소문자·공백 그대로 비교)
 * - 금액: 숫자만, 100원~1,000,000원, 10원 단위
 * - 묶음: 앞뒤 공백을 빼고 20자까지. 비우면 묶음 없음
 * - id: uuid 모양이고 이 메뉴 안에서 겹치지 않으면 그대로 두고, 아니면(새 줄) 새로 만든다
 */
export function validateExtraOptions(
  inputs: readonly ExtraOptionInput[],
  newId: () => string = () => crypto.randomUUID(),
):
  | { ok: true; data: ExtraOption[] }
  | { ok: false; message?: string; rows: (ExtraOptionRowErrors | null)[] } {
  if (inputs.length > EXTRA_OPTIONS_PER_MENU) {
    return {
      ok: false,
      message: `옵션은 ${EXTRA_OPTIONS_PER_MENU}줄까지 적을 수 있어요`,
      rows: [],
    };
  }
  const names = inputs.map((input) => input.name.trim());
  const usedIds = new Set<string>();
  const data: ExtraOption[] = [];
  const rows = inputs.map((input, index): ExtraOptionRowErrors | null => {
    const errors: ExtraOptionRowErrors = {};
    const name = names[index];
    if (!name) errors.name = '옵션 이름을 입력해 주세요';
    else if (name.length > EXTRA_OPTION_NAME_MAX)
      errors.name = `옵션 이름은 ${EXTRA_OPTION_NAME_MAX}자까지 쓸 수 있어요`;
    else if (names.indexOf(name) !== index) errors.name = '같은 이름의 옵션이 이미 있어요';

    const digits = input.amount.replace(/[,\s]/g, '');
    const amount = /^\d+$/.test(digits) ? Number(digits) : NaN;
    // 문구의 숫자도 정책 값에서 만든다(값을 바꾸면 문구도 같이 바뀌게)
    if (
      !Number.isSafeInteger(amount) ||
      amount < EXTRA_OPTION_AMOUNT_MIN ||
      amount > EXTRA_OPTION_AMOUNT_MAX
    )
      errors.amount = `금액은 ${formatWon(EXTRA_OPTION_AMOUNT_MIN)}부터 ${formatWon(EXTRA_OPTION_AMOUNT_MAX)}까지 입력해 주세요`;
    else if (amount % EXTRA_OPTION_AMOUNT_STEP !== 0)
      errors.amount = `금액은 ${formatWon(EXTRA_OPTION_AMOUNT_STEP)} 단위로 입력해 주세요`;

    const group = input.group.trim();
    if (group.length > EXTRA_OPTION_GROUP_MAX)
      errors.group = `묶음 이름은 ${EXTRA_OPTION_GROUP_MAX}자까지 쓸 수 있어요`;

    if (Object.keys(errors).length > 0) return errors;
    const id = isUuid(input.id) && !usedIds.has(input.id) ? input.id : newId();
    usedIds.add(id);
    data.push({ id, name, amount, ...(group ? { group } : {}) });
    return null;
  });
  if (rows.some(Boolean)) return { ok: false, rows };
  return { ok: true, data: groupTogether(data) };
}

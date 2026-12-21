// 메뉴·가격표 입력값 검사 (O3, S-106). 화면('use client')과 서버 함수가 같이 쓴다.
// 서버 함수(actions.ts)도 저장 전에 이 검사를 다시 한다. 화면 검사는 바로 알려 주려는 것이라 믿지 않는다.

import { z } from 'zod';

import { formatWon } from '@/lib/format';
import { isUuid } from '@/lib/uuid';
import {
  DESIGNER_NAME_MAX,
  isServiceTypeOf,
  MENU_DURATION_STEP_MINUTES,
  type ServiceType,
  type ExtraOption,
  type ShopCategory,
} from '@/server/policy';

import {
  type ExtraOptionInput,
  type ExtraOptionRowErrors,
  validateExtraOptions,
} from './menu-options';

// 정가는 10원 단위로 받는다(정민석 결정 10/28). 할인가 = 정가 × (1 − 할인율)에 원 미만이 생기지 않는다
export const MENU_PRICE = { min: 1_000, max: 1_000_000, unit: 10 } as const;

// 소요 시간은 정책 단위(30분, #108 결정)로 받는다. 시작 시각도 30분 단위라 끝 시각이 그 간격에 딱 떨어진다
export const MENU_DURATION = { step: MENU_DURATION_STEP_MINUTES, max: 8 * 60 } as const;

export const MENU_LIMITS = { name: 40, description: 500 } as const;

/** [메뉴 추가] 창과 사진으로 읽은 초안(S-109)이 처음에 채우는 소요 시간(분) */
export const MENU_DEFAULT_DURATION_MINUTES = 60;

/** 정가 입력칸: 숫자만 남기고 천 단위 쉼표를 붙인다. 예: "33500" → "33,500". [메뉴 추가] 창과 사진 초안 표가 같이 쓴다 */
export function formatPriceInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 7);
  return digits ? Number(digits).toLocaleString('ko-KR') : '';
}

/** 소요 시간 선택지(분). 예: 30분 간격이면 30, 60, …, 480 */
export const MENU_DURATION_OPTIONS: readonly number[] = Array.from(
  { length: MENU_DURATION.max / MENU_DURATION.step },
  (_, index) => (index + 1) * MENU_DURATION.step,
);

/**
 * 메뉴의 디자이너(S-414). 디자이너 목록에서 한 명(pick), 고르는 곳에서 이름만 적어 바로 더하는 새 디자이너(new), 또는 '정하지 않음'(none).
 * '정하지 않음'은 예전의 빈 이름과 같다(같은 시간의 모든 매물과 묶인다, S-110).
 * 고른 디자이너가 그 샵의 보이는 디자이너인지는 서버가 저장할 때 다시 본다(menu-store, DESIGNER-11)
 */
export type MenuDesignerChoice =
  { kind: 'none' } | { kind: 'pick'; id: string } | { kind: 'new'; name: string };

export const NO_DESIGNER: MenuDesignerChoice = { kind: 'none' };

export type MenuInput = {
  serviceType: string;
  name: string;
  /** 입력칸 그대로(문자열). 쉼표는 지운다 */
  listPrice: string;
  durationMinutes: number;
  description: string;
  /** 디자이너(S-414, 선택). 없으면 '정하지 않음' */
  designer?: MenuDesignerChoice;
  /** 추가 요금 옵션 줄(S-111 ①, 선택). 사진으로 읽은 초안(S-109)은 이 칸이 없어서 옵션 없음으로 본다 */
  extraOptions?: ExtraOptionInput[];
};

/** 검사를 통과한 값. 디자이너는 저장할 때(menu-store) 이름·id로 바꾸고, 나머지는 DB menus에 그대로 넣는다 */
export type MenuValues = {
  serviceType: ServiceType;
  name: string;
  listPrice: number;
  durationMinutes: number;
  description: string | null;
  /** 새 디자이너 이름은 앞뒤 공백을 뺀 값이다(DB check가 빈 글자·앞뒤 공백을 막는다) */
  designer: MenuDesignerChoice;
  /** 추가 요금 옵션(S-111 ①). 없으면 빈 목록. 같은 묶음 줄은 붙여 둔다 */
  extraOptions: ExtraOption[];
};

export type MenuField = keyof MenuInput;
/** 칸 오류. 옵션은 줄마다 칸 오류(optionRows, 틀리지 않은 줄은 null)와 옵션 전체 오류(extraOptions)를 따로 준다 */
export type MenuFieldErrors = Partial<Record<MenuField, string>> & {
  optionRows?: (ExtraOptionRowErrors | null)[];
};

const optionInputSchema = z.object({
  id: z.string(),
  name: z.string(),
  amount: z.string(),
  group: z.string(),
});

const designerInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('pick'), id: z.string() }),
  z.object({ kind: z.literal('new'), name: z.string() }),
]);

/** 디자이너 고르기를 검사한다. 고른 디자이너가 있는지는 서버가 저장할 때 본다 */
function checkDesigner(
  choice: MenuDesignerChoice,
): { ok: true; data: MenuDesignerChoice } | { ok: false; message: string } {
  if (choice.kind === 'none') return { ok: true, data: NO_DESIGNER };
  if (choice.kind === 'pick') {
    return isUuid(choice.id)
      ? { ok: true, data: { kind: 'pick', id: choice.id } }
      : { ok: false, message: '디자이너를 다시 골라 주세요' };
  }
  const name = choice.name.trim();
  if (!name) return { ok: false, message: '새 디자이너 이름을 입력해 주세요' };
  // DB char_length처럼 글자 하나(이모지 포함)를 한 글자로 센다(설정 > 디자이너와 같다)
  if (Array.from(name).length > DESIGNER_NAME_MAX)
    return { ok: false, message: `디자이너 이름은 ${DESIGNER_NAME_MAX}자까지 쓸 수 있어요` };
  return { ok: true, data: { kind: 'new', name } };
}

const inputSchema = z.object({
  serviceType: z.string(),
  name: z.string().transform((value) => value.trim()),
  listPrice: z.string().transform((value) => value.replace(/[,\s]/g, '')),
  durationMinutes: z.number(),
  description: z.string().transform((value) => value.trim()),
  designer: designerInputSchema.optional(),
  extraOptions: z.array(optionInputSchema).max(100).optional(),
});

/** 입력값을 검사해서 저장할 값으로 바꾼다. 서비스 종류는 지금 업종 목록 안에서만 받는다 */
export function validateMenu(
  category: ShopCategory,
  input: unknown,
): { ok: true; data: MenuValues } | { ok: false; fieldErrors: MenuFieldErrors } {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: { name: '입력값을 다시 확인해 주세요' } };
  const value = parsed.data;
  const errors: MenuFieldErrors = {};

  if (!isServiceTypeOf(category, value.serviceType))
    errors.serviceType = '서비스 종류를 골라 주세요';

  if (!value.name) errors.name = '서비스 이름을 입력해 주세요';
  else if (value.name.length > MENU_LIMITS.name)
    errors.name = `서비스 이름은 ${MENU_LIMITS.name}자까지 쓸 수 있어요`;

  const price = /^\d+$/.test(value.listPrice) ? Number(value.listPrice) : NaN;
  // 문구의 숫자도 MENU_PRICE에서 만든다(값을 바꾸면 문구도 같이 바뀌게, #213)
  if (!Number.isSafeInteger(price) || price < MENU_PRICE.min || price > MENU_PRICE.max)
    errors.listPrice = `정가는 ${formatWon(MENU_PRICE.min)}부터 ${formatWon(MENU_PRICE.max)}까지 입력해 주세요`;
  else if (price % MENU_PRICE.unit !== 0)
    errors.listPrice = `정가는 ${formatWon(MENU_PRICE.unit)} 단위로 입력해 주세요`;

  if (!MENU_DURATION_OPTIONS.includes(value.durationMinutes))
    errors.durationMinutes = '소요 시간을 골라 주세요';

  if (value.description.length > MENU_LIMITS.description)
    errors.description = `상세 설명은 ${MENU_LIMITS.description}자까지 쓸 수 있어요`;

  const designer = checkDesigner(value.designer ?? NO_DESIGNER);
  if (!designer.ok) errors.designer = designer.message;

  const options = validateExtraOptions(value.extraOptions ?? []);
  if (!options.ok) {
    if (options.message) errors.extraOptions = options.message;
    if (options.rows.length > 0) errors.optionRows = options.rows;
  }

  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };

  return {
    ok: true,
    data: {
      serviceType: value.serviceType as ServiceType,
      name: value.name,
      listPrice: price,
      durationMinutes: value.durationMinutes,
      description: value.description || null,
      designer: designer.ok ? designer.data : NO_DESIGNER,
      extraOptions: options.ok ? options.data : [],
    },
  };
}

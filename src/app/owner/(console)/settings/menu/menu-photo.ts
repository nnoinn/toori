// 메뉴판 사진·가격표 캡처로 메뉴 등록 (S-109). 화면('use client')과 서버 함수가 같이 쓴다.
// AI가 사진에서 읽은 줄(ReadMenuItem)을 원장님이 고칠 초안 줄(MenuDraftRow)로 바꾼다.
// 읽은 결과를 바로 저장하지 않는다(명세). 원장님이 고르고 [저장]을 누르면 메뉴 추가와 같은 검사(validateMenu)를 줄마다 다시 한다.

import { z } from 'zod';

import { formatDuration } from '@/lib/format';
import {
  EXTRA_OPTIONS_PER_MENU,
  isServiceTypeOf,
  MENU_DURATION_STEP_MINUTES,
  type ShopCategory,
} from '@/server/policy';

import {
  MENU_DURATION,
  MENU_DURATION_OPTIONS,
  type MenuDesignerChoice,
  type MenuFieldErrors,
  type MenuInput,
  type MenuValues,
  NO_DESIGNER,
  renameMenu,
  serviceTypeFromName,
  validateMenu,
} from './menu';
import { emptyOptionInput, type ExtraOptionInput } from './menu-options';

/** 사진으로 등록할 때의 한도(11/29 정민석 제안, S-109 🟡) */
export const MENU_PHOTO_LIMITS = {
  /** 한 번에 고르는 사진 수 */
  photos: 5,
  /** 초안에 담고 한 번에 저장하는 메뉴 수 */
  rows: 50,
  /** 보내기 전에 줄인 사진 한 장의 최대 크기(바이트). 서버 함수 요청 1MB 제한(Next.js 기본) 안에 들어가게 */
  maxBytes: 900_000,
  /** 샵 사진 크기로 줄여도 maxBytes를 넘으면 이 긴 변(px)으로 한 번 더 줄인다 */
  smallerLongSide: 1200,
} as const;

/** 사진으로 메뉴 등록 창의 단계: 사진 고르기 → 읽는 중 → 읽은 메뉴 확인 */
export type MenuPhotoStage = 'pick' | 'reading' | 'review';

/**
 * 창 바깥을 누르거나 Esc를 눌러 닫아도 되는 단계인지. 확인 단계에서는 X와 [취소]로만 닫는다(MENU-16).
 * 실수로 한 번 눌러 닫히면 고치던 초안이 사라지고 사진을 다시 읽어야 한다(AI를 또 부른다)
 */
export const closesFromOutside = (stage: MenuPhotoStage): boolean => stage === 'pick';

/** 사진 읽기가 실패했을 때 원장님에게 보이는 문구. 서버 함수가 돌려주고 사진 창이 사진마다 보여 준다 */
export const MENU_PHOTO_ERRORS = {
  /** 사진에서 메뉴를 읽지 못함(글자가 안 보임, AI 답의 모양이 틀림) */
  unreadable: '사진에서 메뉴를 읽지 못했어요. 메뉴판 글자가 잘 보이게 다시 찍어 올려 주세요',
  /** 읽기 함수가 없거나, AI를 지금 쓸 수 없음(사용 한도 초과, 키 없음·API 오류). 직접 입력을 안내한다(#756) */
  unavailable: '지금은 사진으로 등록할 수 없어요. [메뉴 추가]로 하나씩 등록해 주세요',
  /** 그 밖의 문제(공통 함수가 모르는 실패를 줌) */
  failed: '사진을 읽는 중에 문제가 생겼어요. 잠시 후 다시 시도하거나 [메뉴 추가]로 등록해 주세요',
} as const;

/**
 * AI가 읽은 줄의 글자 길이 한도. 이상한 답을 막으려는 것이라 메뉴 칸 한도(MENU_LIMITS)보다 넉넉하다.
 * 메뉴 칸 한도는 원장님이 초안을 고쳐 저장할 때 본다
 */
export const READ_MENU_TEXT_MAX = {
  name: 200,
  priceRange: 100,
  serviceType: 50,
  note: 500,
  optionName: 100,
  optionGroup: 100,
} as const;

/** AI가 읽은 추가 요금 한 줄(S-111 옵션 초안). 읽지 못한 이름은 빈 글자, 금액은 null이다(12/13 읽는 규칙) */
export const readMenuOptionSchema = z.object({
  name: z.string().max(READ_MENU_TEXT_MAX.optionName),
  /** 더 받는 금액(원). 메뉴판에 적힌 것만 읽고, 적혀 있지 않거나 읽지 못했으면 null */
  amount: z.number().int().nonnegative().nullable(),
  /** 하나만 고르는 묶음 이름(예: "기장 추가"). 묶음이 아니면 빈 글자 */
  group: z.string().max(READ_MENU_TEXT_MAX.optionGroup),
});

export type ReadMenuOption = z.infer<typeof readMenuOptionSchema>;

/** AI가 메뉴판에서 읽은 한 줄. 읽기 함수(menu-photo-reader.ts)가 이 모양으로 돌려주고, 서버 함수가 이 모양인지 다시 확인한다 */
export const readMenuItemSchema = z.object({
  /** 서비스 이름. 읽지 못했으면 빈 글자(다른 칸을 읽었으면 줄은 남긴다, 12/13) */
  name: z.string().max(READ_MENU_TEXT_MAX.name),
  /** 정가(원). 범위로 적혀 있으면 낮은 값, 읽지 못했으면 null */
  price: z.number().int().nonnegative().nullable(),
  /** 가격이 범위로 적혀 있으면 사진에 적힌 글자 그대로(예: "15,000~20,000"). 아니면 빈 글자 */
  priceRange: z.string().max(READ_MENU_TEXT_MAX.priceRange),
  /**
   * 소요 시간(분). 사진에 적혀 있으면 그 값, 아예 적혀 있지 않으면 AI가 짐작한 값(durationGuessed),
   * 적혀 있지만 읽지 못했거나 짐작하지 못했으면 null
   */
  durationMinutes: z.number().int().positive().nullable(),
  /** durationMinutes가 사진에 없어 AI가 짐작한 값인지 */
  durationGuessed: z.boolean(),
  /** 업종 서비스 종류 key 추천. 고르지 못했으면 null */
  serviceType: z.string().max(READ_MENU_TEXT_MAX.serviceType).nullable(),
  /** 이름 옆에 적힌 설명(예: "샴푸 포함"). 없으면 빈 글자 */
  note: z.string().max(READ_MENU_TEXT_MAX.note),
  /** 사진이 흐리거나 가려져 이름·가격을 확실히 읽지 못한 줄(2차 모델로 다시 읽은 뒤에도 남으면 초안에서 확인, 12/16) */
  unsure: z.boolean(),
  /** 그 메뉴에 붙는 추가 요금(예: 기장 추가). 메뉴 하나에 EXTRA_OPTIONS_PER_MENU줄까지 */
  options: z.array(readMenuOptionSchema).max(EXTRA_OPTIONS_PER_MENU),
});

export type ReadMenuItem = z.infer<typeof readMenuItemSchema>;

/** 초안 줄의 "확인 필요" 이유 */
export type MenuDraftCheck =
  | 'unsure'
  | 'noName'
  | 'priceRange'
  | 'noPrice'
  | 'durationGuessed'
  | 'noDuration'
  | 'durationRounded'
  | 'optionBlank'
  | 'duplicate';

/**
 * 초안 줄의 칸. 사진에서 읽은 추가 요금이 있어서 옵션 줄(extraOptions)을 늘 가진다.
 * 디자이너는 사진에서 읽지 않고 '정하지 않음'으로 시작해 원장님이 줄마다 고른다(S-414)
 */
export type MenuDraftInput = MenuInput & {
  extraOptions: ExtraOptionInput[];
  designer: MenuDesignerChoice;
};

export type MenuDraftRow = {
  /** 화면 줄 key */
  key: string;
  /** 담기(체크하면 저장한다) */
  include: boolean;
  /** 원장님이 고치는 칸. [메뉴 추가] 창과 같은 모양. 소요 시간을 비웠으면 DRAFT_NO_DURATION(고를 때까지 저장되지 않는다) */
  input: MenuDraftInput;
  /** 종류를 이름으로 정한 줄. 이름을 고치면 종류도 따라간다. AI나 원장님이 고른 종류면 false */
  typeFollowsName: boolean;
  checks: MenuDraftCheck[];
  /** 안내 문구에 쓰는 사진 속 글자: 범위 가격, 사진의 소요 시간(분) */
  source: { priceRange: string; durationMinutes: number | null };
};

/** 같은 메뉴인지 볼 때 쓰는 이름: 공백을 모두 빼고 영문은 소문자로 */
const nameKey = (name: string) => name.replace(/\s+/g, '').toLowerCase();

/** 이름 앞뒤 공백을 빼고, 가운데 여러 칸 공백은 한 칸으로 */
const tidy = (text: string) => text.trim().replace(/\s+/g, ' ');

/** 사진의 소요 시간을 고를 수 있는 값으로. 30분 단위로 올리고 8시간을 넘으면 8시간 */
function toDurationOption(minutes: number): number {
  const rounded = Math.ceil(minutes / MENU_DURATION_STEP_MINUTES) * MENU_DURATION_STEP_MINUTES;
  return Math.min(MENU_DURATION.max, Math.max(MENU_DURATION_STEP_MINUTES, rounded));
}

/** 초안에서 비운 소요 시간. 고를 수 있는 값이 아니라서 원장님이 고를 때까지 저장되지 않는다(validateMenu) */
export const DRAFT_NO_DURATION = 0;

/**
 * 사진(여러 장이면 고른 순서대로 이어 붙인 것)에서 읽은 줄을 초안으로 바꾼다. 줄 순서는 읽은 순서(메뉴판 순서) 그대로다.
 * 제대로 읽지 못한 칸은 짐작해 채우지 않고 비워 원장님이 넣게 안내한다(12/13 읽는 규칙, MENU-07).
 * - 이름을 못 읽은 줄도 남기고 "이름을 입력해 주세요"로 안내한다. 사진끼리 겹쳐 같은 이름·가격이 또 나오면 처음 것만 둔다
 * - 이미 등록한 메뉴(existing)와 이름·가격이 같으면 "이미 있는 메뉴"로 표시하고 담기를 빼 둔다
 * - 범위 가격은 낮은 가격을 정가에, 사진의 글자는 상세 설명에 넣는다
 * - 소요 시간: 사진에 없어 AI가 짐작했으면 "짐작한 시간" 확인을 붙이고, 없으면 비운다. 고를 수 없는 값이면 30분 단위로 올린다
 * - 추가 요금은 추가 요금 칸 초안으로 넣고, 비어 있는 이름·금액은 그대로 비워 안내한다
 * - 서비스 종류는 AI 추천이 지금 업종 목록에 있을 때만 쓰고, 아니면 읽은 이름으로 정한다(12/22 nnoinn). 이름을 못 읽었으면 비워 둔다
 * - MENU_PHOTO_LIMITS.rows개까지만 담고, 넘은 수는 dropped로 돌려준다
 */
export function toMenuDraft(
  category: ShopCategory,
  items: readonly ReadMenuItem[],
  existing: readonly { name: string; listPrice: number }[],
): { rows: MenuDraftRow[]; dropped: number } {
  const sameMenu = (name: string, price: number | null) => `${nameKey(name)}|${price ?? ''}`;
  const registered = new Set(existing.map((menu) => sameMenu(menu.name, menu.listPrice)));
  const seen = new Set<string>();
  const rows: MenuDraftRow[] = [];
  let dropped = 0;

  for (const item of items) {
    const name = tidy(item.name);
    // 이름을 못 읽은 줄은 다른 줄과 같은 메뉴인지 알 수 없어서 겹침을 보지 않는다
    if (name) {
      const key = sameMenu(name, item.price);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (rows.length >= MENU_PHOTO_LIMITS.rows) {
      dropped += 1;
      continue;
    }
    const checks: MenuDraftCheck[] = [];
    if (item.unsure) checks.push('unsure');
    if (!name) checks.push('noName');
    const priceRange = item.price === null ? '' : tidy(item.priceRange);
    if (item.price === null) checks.push('noPrice');
    else if (priceRange) checks.push('priceRange');
    let durationMinutes = DRAFT_NO_DURATION;
    if (item.durationMinutes === null) checks.push('noDuration');
    else {
      const rounded = MENU_DURATION_OPTIONS.includes(item.durationMinutes)
        ? item.durationMinutes
        : toDurationOption(item.durationMinutes);
      durationMinutes = rounded;
      // 짐작한 시간은 어차피 확인을 받으니 30분 단위로 올린 것은 따로 알리지 않는다
      if (item.durationGuessed) checks.push('durationGuessed');
      else if (rounded !== item.durationMinutes) checks.push('durationRounded');
    }
    const extraOptions = item.options.slice(0, EXTRA_OPTIONS_PER_MENU).map((option) => ({
      ...emptyOptionInput(),
      name: tidy(option.name),
      amount: option.amount === null ? '' : option.amount.toLocaleString('ko-KR'),
      group: tidy(option.group),
    }));
    if (extraOptions.some((option) => !option.name || !option.amount)) checks.push('optionBlank');
    const readType =
      item.serviceType && isServiceTypeOf(category, item.serviceType) ? item.serviceType : null;
    const duplicate =
      name !== '' && item.price !== null && registered.has(sameMenu(name, item.price));
    if (duplicate) checks.push('duplicate');

    rows.push({
      key: String(rows.length),
      include: !duplicate,
      input: {
        serviceType: readType ?? serviceTypeFromName(category, name),
        name,
        listPrice: item.price === null ? '' : item.price.toLocaleString('ko-KR'),
        durationMinutes,
        description: [tidy(item.note), priceRange && `가격 ${priceRange}`]
          .filter(Boolean)
          .join(' · '),
        extraOptions,
        designer: NO_DESIGNER,
      },
      typeFollowsName: readType === null,
      checks,
      source: { priceRange, durationMinutes: item.durationMinutes },
    });
  }
  return { rows, dropped };
}

/** 초안 줄의 칸을 고친다. 이름으로 종류를 정한 줄은 이름을 고치면 종류도 다시 정하고, 원장님이 종류를 고르면 그때부터 그대로 둔다 */
export function changeDraftRow(
  category: ShopCategory,
  row: MenuDraftRow,
  patch: Partial<MenuDraftInput>,
): MenuDraftRow {
  const typeFollowsName = row.typeFollowsName && patch.serviceType === undefined;
  const input = { ...row.input, ...patch };
  return {
    ...row,
    typeFollowsName,
    input:
      patch.name === undefined ? input : renameMenu(category, input, patch.name, typeFollowsName),
  };
}

/** 초안 줄의 "확인 필요" 안내 문구 */
export function draftCheckText(check: MenuDraftCheck, row: MenuDraftRow): string {
  switch (check) {
    case 'unsure':
      return '사진이 흐려서 확실하지 않아요. 사진과 비교해 이름과 가격을 확인해 주세요';
    case 'noName':
      return '사진에서 메뉴 이름을 읽지 못했어요. 서비스 이름을 입력해 주세요';
    case 'priceRange':
      return `사진에 가격이 "${row.source.priceRange}"로 적혀 있어 낮은 가격을 넣었어요. 정가를 확인해 주세요`;
    case 'noPrice':
      return '사진에서 가격을 읽지 못했어요. 정가를 입력해 주세요';
    case 'durationGuessed':
      return `사진에 소요 시간이 없어 AI가 짐작한 시간(${formatDuration(toDurationOption(row.source.durationMinutes ?? 0))})을 넣었어요. 확인해 주세요`;
    case 'noDuration':
      return '사진에서 소요 시간을 읽지 못했어요. 소요 시간을 골라 주세요';
    case 'durationRounded':
      return `사진의 소요 시간(${formatDuration(row.source.durationMinutes ?? 0)})을 고를 수 있는 시간(${formatDuration(row.input.durationMinutes)})으로 바꿨어요. 확인해 주세요`;
    case 'optionBlank':
      return '추가 요금에서 읽지 못한 이름이나 금액이 있어요. 비어 있는 칸을 넣어 주세요';
    case 'duplicate':
      return '이미 등록한 메뉴와 이름·가격이 같아서 담기를 빼 두었어요';
  }
}

export type MenuRowErrors = (MenuFieldErrors | null)[];

/** 고칠 줄이 있을 때 표 아래 문구. 화면 검사와 서버(고른 디자이너를 그사이 숨김)가 같이 쓴다 */
export const menusToFixMessage = (count: number) =>
  `확인할 메뉴가 ${count}개 있어요. 빨간 칸을 고친 뒤 다시 저장해 주세요`;

/**
 * 한꺼번에 저장할 메뉴들을 검사한다. 줄마다 메뉴 추가와 같은 검사(validateMenu)를 하고,
 * 하나라도 틀리면 아무것도 저장하지 않도록 줄별 오류(틀리지 않은 줄은 null)를 돌려준다
 */
export function validateMenus(
  category: ShopCategory,
  inputs: unknown,
): { ok: true; data: MenuValues[] } | { ok: false; message: string; rowErrors: MenuRowErrors } {
  if (!Array.isArray(inputs) || inputs.length === 0)
    return { ok: false, message: '저장할 메뉴를 골라 주세요', rowErrors: [] };
  if (inputs.length > MENU_PHOTO_LIMITS.rows)
    return {
      ok: false,
      message: `한 번에 ${MENU_PHOTO_LIMITS.rows}개까지 저장할 수 있어요`,
      rowErrors: [],
    };

  const data: MenuValues[] = [];
  const rowErrors: MenuRowErrors = [];
  for (const input of inputs) {
    const checked = validateMenu(category, input);
    rowErrors.push(checked.ok ? null : checked.fieldErrors);
    if (checked.ok) data.push(checked.data);
  }
  const wrong = rowErrors.filter(Boolean).length;
  if (wrong > 0)
    return {
      ok: false,
      message: menusToFixMessage(wrong),
      rowErrors,
    };
  return { ok: true, data };
}

// 메뉴판 사진·가격표 캡처로 메뉴 등록 (S-109). 화면('use client')과 서버 함수가 같이 쓴다.
// AI가 사진에서 읽은 줄(ReadMenuItem)을 원장님이 고칠 초안 줄(MenuDraftRow)로 바꾼다.
// 읽은 결과를 바로 저장하지 않는다(명세). 원장님이 고르고 [저장]을 누르면 메뉴 추가와 같은 검사(validateMenu)를 줄마다 다시 한다.

import { z } from 'zod';

import { formatDuration } from '@/lib/format';
import { isServiceTypeOf, MENU_DURATION_STEP_MINUTES, type ShopCategory } from '@/server/policy';

import {
  MENU_DEFAULT_DURATION_MINUTES,
  MENU_DURATION,
  MENU_DURATION_OPTIONS,
  type MenuFieldErrors,
  type MenuInput,
  type MenuValues,
  validateMenu,
} from './menu';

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
} as const;

/** AI가 메뉴판에서 읽은 한 줄. 읽기 함수(menu-photo-reader.ts)가 이 모양으로 돌려주고, 서버 함수가 이 모양인지 다시 확인한다 */
export const readMenuItemSchema = z.object({
  /** 서비스 이름 */
  name: z.string().max(READ_MENU_TEXT_MAX.name),
  /** 정가(원). 범위로 적혀 있으면 낮은 값, 읽지 못했으면 null */
  price: z.number().int().nonnegative().nullable(),
  /** 가격이 범위로 적혀 있으면 사진에 적힌 글자 그대로(예: "15,000~20,000"). 아니면 빈 글자 */
  priceRange: z.string().max(READ_MENU_TEXT_MAX.priceRange),
  /** 사진에 적힌 소요 시간(분). 없으면 null */
  durationMinutes: z.number().int().positive().nullable(),
  /** 업종 서비스 종류 key 추천. 고르지 못했으면 null */
  serviceType: z.string().max(READ_MENU_TEXT_MAX.serviceType).nullable(),
  /** 이름 옆에 적힌 설명(예: "샴푸 포함"). 없으면 빈 글자 */
  note: z.string().max(READ_MENU_TEXT_MAX.note),
});

export type ReadMenuItem = z.infer<typeof readMenuItemSchema>;

/** 초안 줄의 "확인 필요" 이유 */
export type MenuDraftCheck =
  'priceRange' | 'noPrice' | 'durationDefault' | 'durationRounded' | 'duplicate';

export type MenuDraftRow = {
  /** 화면 줄 key */
  key: string;
  /** 담기(체크하면 저장한다) */
  include: boolean;
  /** 원장님이 고치는 칸. [메뉴 추가] 창과 같은 모양 */
  input: MenuInput;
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

/**
 * 사진(여러 장이면 고른 순서대로 이어 붙인 것)에서 읽은 줄을 초안으로 바꾼다.
 * - 이름이 빈 줄은 뺀다. 사진끼리 겹쳐 같은 이름·가격이 또 나오면 처음 것만 둔다
 * - 이미 등록한 메뉴(existing)와 이름·가격이 같으면 "이미 있는 메뉴"로 표시하고 담기를 빼 둔다
 * - 범위 가격은 낮은 가격을 정가에, 사진의 글자는 상세 설명에 넣는다
 * - 소요 시간이 없으면 기본값(60분), 고를 수 없는 값이면 30분 단위로 올린다
 * - 서비스 종류는 AI 추천이 지금 업종 목록에 있을 때만 골라 두고, 아니면 비워 둔다(원장님이 고른다)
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
    if (!name) continue;
    const key = sameMenu(name, item.price);
    if (seen.has(key)) continue;
    seen.add(key);
    if (rows.length >= MENU_PHOTO_LIMITS.rows) {
      dropped += 1;
      continue;
    }

    const checks: MenuDraftCheck[] = [];
    const priceRange = item.price === null ? '' : tidy(item.priceRange);
    if (item.price === null) checks.push('noPrice');
    else if (priceRange) checks.push('priceRange');

    let durationMinutes = MENU_DEFAULT_DURATION_MINUTES;
    if (item.durationMinutes === null) checks.push('durationDefault');
    else if (MENU_DURATION_OPTIONS.includes(item.durationMinutes))
      durationMinutes = item.durationMinutes;
    else {
      durationMinutes = toDurationOption(item.durationMinutes);
      checks.push('durationRounded');
    }

    const duplicate = item.price !== null && registered.has(key);
    if (duplicate) checks.push('duplicate');

    rows.push({
      key: String(rows.length),
      include: !duplicate,
      input: {
        serviceType:
          item.serviceType && isServiceTypeOf(category, item.serviceType) ? item.serviceType : '',
        name,
        listPrice: item.price === null ? '' : item.price.toLocaleString('ko-KR'),
        durationMinutes,
        description: [tidy(item.note), priceRange && `가격 ${priceRange}`]
          .filter(Boolean)
          .join(' · '),
      },
      checks,
      source: { priceRange, durationMinutes: item.durationMinutes },
    });
  }
  return { rows, dropped };
}

/** 초안 줄의 "확인 필요" 안내 문구 */
export function draftCheckText(check: MenuDraftCheck, row: MenuDraftRow): string {
  switch (check) {
    case 'priceRange':
      return `사진에 가격이 "${row.source.priceRange}"로 적혀 있어 낮은 가격을 넣었어요. 정가를 확인해 주세요`;
    case 'noPrice':
      return '사진에서 가격을 읽지 못했어요. 정가를 입력해 주세요';
    case 'durationDefault':
      return `사진에 소요 시간이 없어 ${formatDuration(MENU_DEFAULT_DURATION_MINUTES)}으로 채웠어요. 확인해 주세요`;
    case 'durationRounded':
      return `사진의 소요 시간(${formatDuration(row.source.durationMinutes ?? 0)})을 고를 수 있는 시간(${formatDuration(row.input.durationMinutes)})으로 바꿨어요. 확인해 주세요`;
    case 'duplicate':
      return '이미 등록한 메뉴와 이름·가격이 같아서 담기를 빼 두었어요';
  }
}

export type MenuRowErrors = (MenuFieldErrors | null)[];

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
      message: `확인할 메뉴가 ${wrong}개 있어요. 빨간 칸을 고친 뒤 다시 저장해 주세요`,
      rowErrors,
    };
  return { ok: true, data };
}

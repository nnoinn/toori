// 원장님 프로필(샵 정보) 입력값 검사와 영업시간 변환 (O2, S-103). 화면('use client')과 서버 함수가 같이 쓴다.
// 서버 함수(actions.ts)도 저장 전에 이 검사를 다시 한다. 화면 검사는 바로 알려 주려는 것이라 믿지 않는다.

import { z } from 'zod';

import type { BusinessHours } from '@/db/schema/shops';
import { normalizePhone } from '@/lib/phone';
import { SHOP_CATEGORY_KEYS, type ShopCategory } from '@/server/policy/catalog';

export const SHOP_PROFILE_LIMITS = {
  name: 40,
  roadAddress: 200,
  addressDetail: 100,
  description: 1000,
} as const;

/** 매니저의 업종 칸 아래와, 매니저가 업종을 바꿔 보냈을 때의 안내(MEMBER-22) */
export const CATEGORY_OWNER_ONLY = '업종은 원장님만 바꿀 수 있어요';

/** 업종 변경을 막는 매물이 있을 때 문구(10/29 결정, 확인 창과 서버 함수가 같이 쓴다) */
export const CATEGORY_CHANGE_BLOCKED_MESSAGE =
  '판매 중이거나 예약된 매물이 있어서 업종을 바꿀 수 없어요. 판매 전 매물은 마감하고, 예약된 매물은 이용이 끝난 뒤 다시 시도해 주세요';

/**
 * 영업시간 화면의 요일 순서: 일~토(캘린더처럼, 11/15 nnoinn). 요일별 칸과 표(hours-table.ts)가 같이 쓴다.
 * weekday 0=일 ~ 6=토라 자리 번호와 weekday가 같다(표 계산이 이것에 기댄다)
 */
export const HOURS_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 영업시간 입력 한 줄. 여는·닫는 시각을 둘 다 비우면 그 요일은 저장하지 않는다(고객 화면에 "정보 없음") */
export type HoursRow = { weekday: number; closed: boolean; open: string; close: string };

export type ShopProfileInput = {
  name: string;
  category: string;
  phone: string;
  roadAddress: string;
  addressDetail: string;
  description: string;
  hours: HoursRow[];
};

/** 검사를 통과한 값. DB shops에 그대로 넣는다 */
export type ShopProfileValues = {
  name: string;
  category: ShopCategory;
  phone: string;
  roadAddress: string;
  addressDetail: string | null;
  description: string | null;
  businessHours: BusinessHours;
};

export type ShopProfileField = Exclude<keyof ShopProfileInput, 'hours'> | `hours.${number}`;
export type ShopProfileFieldErrors = Partial<Record<ShopProfileField, string>>;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 영업시간 시각 모양("HH:MM", 00:00~23:59)인지. 요일별 칸 검사와 표(hours-table.ts)가 같이 쓴다 */
export function isHoursTime(value: string): boolean {
  return TIME.test(value);
}

/** 저장된 영업시간을 일~토 7줄 입력값으로(HOURS_WEEKDAYS). 저장 안 된 요일은 빈 줄 */
export function toHoursRows(stored: BusinessHours): HoursRow[] {
  return HOURS_WEEKDAYS.map((weekday) => {
    const saved = stored.find((item) => item.weekday === weekday);
    if (!saved) return { weekday, closed: false, open: '', close: '' };
    if ('closed' in saved) return { weekday, closed: true, open: '', close: '' };
    return { weekday, closed: false, open: saved.open, close: saved.close };
  });
}

/**
 * 영업시간 한 줄의 문제. 없으면 null. 둘 다 골랐는지만 본다(11/11 nnoinn, #332).
 * 여는·닫는 시각 순서로는 막지 않는다: 닫는 시각이 여는 시각보다 이르면 다음 날 새벽까지(18:00 ~ 02:00),
 * 같으면 24시간 영업, 닫는 시각 00:00은 자정 마감이다(매물 등록 계산은 slots/slot-time.ts openSpans)
 */
function checkHoursRow(row: HoursRow): string | null {
  if (row.closed) return null;
  if (!row.open && !row.close) return null;
  if (!isHoursTime(row.open) || !isHoursTime(row.close))
    return '여는 시각과 닫는 시각을 모두 골라 주세요';
  return null;
}

const textSchema = z.string().transform((value) => value.trim());

const inputSchema = z.object({
  name: textSchema,
  category: z.string(),
  phone: textSchema,
  roadAddress: textSchema,
  addressDetail: textSchema,
  description: textSchema,
  hours: z
    .array(
      z.object({
        weekday: z.number().int().min(0).max(6),
        closed: z.boolean(),
        open: z.string(),
        close: z.string(),
      }),
    )
    .max(7),
});

/** 모양만 맞는지 본 입력값(앞뒤 빈칸은 뺀다). 틀리면 null. 값이 저장할 수 있는지는 validateShopProfile이 본다 */
export function parseShopProfileInput(input: unknown): ShopProfileInput | null {
  const parsed = inputSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

/** 입력값을 검사해서 저장할 값으로 바꾼다. 틀린 칸마다 화면 문구를 돌려준다 */
export function validateShopProfile(
  input: unknown,
): { ok: true; data: ShopProfileValues } | { ok: false; fieldErrors: ShopProfileFieldErrors } {
  const value = parseShopProfileInput(input);
  if (!value) return { ok: false, fieldErrors: { name: '입력값을 다시 확인해 주세요' } };
  const errors: ShopProfileFieldErrors = {};

  if (!value.name) errors.name = '샵 이름을 입력해 주세요';
  else if (value.name.length > SHOP_PROFILE_LIMITS.name)
    errors.name = `샵 이름은 ${SHOP_PROFILE_LIMITS.name}자까지 쓸 수 있어요`;

  if (!(SHOP_CATEGORY_KEYS as readonly string[]).includes(value.category))
    errors.category = '업종을 골라 주세요';

  // 전화번호는 하이픈 넣은 모양으로 맞춰 저장한다(10/28 결정, normalizePhone)
  const phone = normalizePhone(value.phone);
  if (!phone) errors.phone = '전화번호를 확인해 주세요. 예: 031-123-4567';

  if (!value.roadAddress) errors.roadAddress = '주소 찾기로 도로명 주소를 골라 주세요';
  else if (value.roadAddress.length > SHOP_PROFILE_LIMITS.roadAddress)
    errors.roadAddress = '주소가 너무 길어요';

  if (value.addressDetail.length > SHOP_PROFILE_LIMITS.addressDetail)
    errors.addressDetail = `상세 주소는 ${SHOP_PROFILE_LIMITS.addressDetail}자까지 쓸 수 있어요`;

  if (value.description.length > SHOP_PROFILE_LIMITS.description)
    errors.description = `서비스 설명은 ${SHOP_PROFILE_LIMITS.description}자까지 쓸 수 있어요`;

  const weekdays = new Set<number>();
  value.hours.forEach((row, index) => {
    const problem = weekdays.has(row.weekday) ? '같은 요일이 두 번 있어요' : checkHoursRow(row);
    weekdays.add(row.weekday);
    if (problem) errors[`hours.${index}`] = problem;
  });

  if (!phone || Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };

  return {
    ok: true,
    data: {
      name: value.name,
      category: value.category as ShopCategory,
      phone,
      roadAddress: value.roadAddress,
      addressDetail: value.addressDetail || null,
      description: value.description || null,
      businessHours: toBusinessHours(value.hours),
    },
  };
}

/** 검사를 통과한 입력 줄을 DB 형식으로. 빈 줄은 빼고 일~토 순서로 저장한다. 손님 화면 미리보기(shop-preview.ts)도 쓴다 */
export function toBusinessHours(rows: HoursRow[]): BusinessHours {
  return rows
    .filter((row) => row.closed || (row.open && row.close))
    .sort((a, b) => a.weekday - b.weekday)
    .map((row) =>
      row.closed
        ? { weekday: row.weekday, closed: true as const }
        : { weekday: row.weekday, open: row.open, close: row.close },
    );
}

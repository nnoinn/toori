// 샵 정보를 원장님과 매니저가 같이 고칠 때 바꾼 칸만 저장하기 (S-103, S-415, #1034 원-30, 12/28 nnoinn, MEMBER-25).
// 화면을 연 때의 값(opened)을 저장할 때 같이 보내서, 내가 바꾼 칸만 적는다. 같은 칸을 다른 사람이 먼저 다르게 바꿨을 때만 막는다.
// 도로명 주소와 상세 주소는 한 칸, 영업시간(7줄)도 한 칸으로 본다. 화면('use client')과 서버 함수가 같이 쓴다.

import { normalizePhone } from '@/lib/phone';

import { parseShopProfileInput, type ShopProfileInput, toHoursRows } from './shop-profile';
import type { ShopProfile } from './shop-profile-store';

export type ShopInfoField = 'name' | 'category' | 'phone' | 'address' | 'hours' | 'description';

/** 칸 이름. 화면의 칸 순서와 같다 */
export const SHOP_INFO_LABELS: Record<ShopInfoField, string> = {
  name: '샵 이름',
  category: '업종',
  phone: '전화번호',
  address: '주소',
  hours: '영업시간',
  description: '샵 소개',
};
const FIELDS = Object.keys(SHOP_INFO_LABELS) as ShopInfoField[];

/** 저장된 샵 정보를 화면 입력값으로 */
export function toShopProfileInput(profile: ShopProfile): ShopProfileInput {
  return {
    name: profile.name,
    category: profile.category,
    phone: profile.phone,
    roadAddress: profile.roadAddress,
    addressDetail: profile.addressDetail ?? '',
    description: profile.description ?? '',
    hours: toHoursRows(profile.businessHours),
  };
}

/** 화면이 보낸 "연 때의 값". 모양이 틀리면 null */
export function readOpenedShopInfo(input: unknown): ShopProfileInput | null {
  return parseShopProfileInput(input);
}

/** 견줄 때 쓰는 한 칸의 값. 앞뒤 빈칸과 전화번호 하이픈은 같은 것으로 본다 */
function valueOf(info: ShopProfileInput, field: ShopInfoField): string {
  switch (field) {
    case 'phone':
      return normalizePhone(info.phone) ?? info.phone.trim();
    case 'address':
      return JSON.stringify([info.roadAddress.trim(), info.addressDetail.trim()]);
    case 'hours':
      return JSON.stringify(
        [...info.hours]
          .sort((a, b) => a.weekday - b.weekday)
          .map((row) =>
            row.closed ? [row.weekday, 'closed'] : [row.weekday, row.open, row.close],
          ),
      );
    default:
      return info[field].trim();
  }
}

/** 화면을 연 때(opened)와 달라진 칸 */
export function changedShopFields(
  opened: ShopProfileInput,
  mine: ShopProfileInput,
): ShopInfoField[] {
  return FIELDS.filter((field) => valueOf(opened, field) !== valueOf(mine, field));
}

/**
 * 내가 바꾼 칸 중 다른 사람이 먼저 다르게 바꾼 칸. latest는 지금 저장된 값이다.
 * 지금 값이 내가 보낸 값과 같으면(저장됐는데 답을 받지 못해 다시 누른 때 포함) 막지 않는다
 */
export function shopFieldsEditedByOther(
  opened: ShopProfileInput,
  latest: ShopProfileInput,
  mine: ShopProfileInput,
): ShopInfoField[] {
  return changedShopFields(opened, mine).filter((field) => {
    const now = valueOf(latest, field);
    return now !== valueOf(opened, field) && now !== valueOf(mine, field);
  });
}

/**
 * 화면(form)을 지금 저장된 값(latest)에 맞춘다. base와 달라진 칸, 곧 적던 것은 남기고 나머지는 지금 값으로 바꾼다.
 * replaced에 든 칸은 적던 것이 있어도 지금 값으로 바꾼다
 */
export function mergeShopInfo(
  base: ShopProfileInput,
  latest: ShopProfileInput,
  form: ShopProfileInput,
  replaced: readonly ShopInfoField[] = [],
): ShopProfileInput {
  const kept = changedShopFields(base, form).filter((field) => !replaced.includes(field));
  const merged = { ...latest };
  for (const field of kept) {
    if (field === 'address') {
      merged.roadAddress = form.roadAddress;
      merged.addressDetail = form.addressDetail;
    } else if (field === 'hours') merged.hours = form.hours;
    else merged[field] = form[field];
  }
  return merged;
}

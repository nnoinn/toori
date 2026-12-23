// 대상 지정 알림(A-109)의 순수 규칙: 입력 검사, 보내는 문구, 알림 키, 운영자 기록 문구. DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다.
// 대상은 고객 또는 원장님이다. 특정 계정들(고객 id·원장님 id)을 고르면 그 사람들에게만 보내고 지역·업종은 고르지 않는다.
// 지역은 고객이면 관심 동네, 원장님이면 샵 지역이다. 업종은 원장님(샵 업종)에게만 고른다(12/10 사용자 결정 (가)).
// 광고성은 고객에게만 보낸다(원장님은 광고성 정보 수신 동의를 받지 않는다, 12/10).

import { findRegion, regionFullName } from '@/features/map/regions';
import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy/catalog';
import {
  TARGET_NOTIFY_ACCOUNTS_MAX,
  TARGET_NOTIFY_BODY_MAX,
  TARGET_NOTIFY_TITLE_MAX,
  TARGET_NOTIFY_URL_MAX,
} from '@/server/policy/target-notify';

import type { TargetNotifyErrorCode } from './errors';

/** 알림 기록의 이벤트 이름 */
export const TARGET_NOTIFY_EVENT = 'admin.target_notify';

/** 운영자 처리 기록의 한 일(admin_actions.action) */
export const TARGET_NOTIFY_ACTION = 'notification.target_send';

/** 여러 사람에게 보낸 기록의 대상 종류(admin_actions.target_type). 특정 계정이면 customer·owner를 쓴다 */
export const TARGET_NOTIFY_TARGET_TYPE = 'target_notification';

export type TargetAudience = 'customer' | 'owner';
export type TargetKind = 'info' | 'ad';

/** 받을 계정 종류 이름표. 키가 곧 목록이다 */
export const TARGET_AUDIENCE_LABELS: Record<TargetAudience, string> = {
  customer: '고객',
  owner: '원장님',
};

/** 알림 종류 이름표. 키가 곧 목록이다 */
export const TARGET_KIND_LABELS: Record<TargetKind, string> = {
  info: '정보성',
  ad: '광고성',
};

/** 광고성 알림 본문 끝에 붙이는 알림 끄는 방법(관심 알림과 같은 곳) */
export const AD_OPT_OUT_TEXT = '알림 끄기: 내 정보 > 알림 설정';

/** 받을 사람을 고르는 조건 */
export type TargetFilter = {
  audience: TargetAudience;
  /**
   * 특정 계정들: 고객이면 customers.id, 원장님이면 owners.id. null이면 조건에 맞는 모두.
   * 빈 목록은 받지 않는다(아무도 고르지 않은 것이 '모두에게'가 되면 안 된다)
   */
  accountIds: string[] | null;
  kind: TargetKind;
  /** 시·군·구 코드. 비면 모든 지역 */
  regionCodes: string[];
  /** 업종(원장님만). 비면 모든 업종 */
  categories: ShopCategory[];
};

export type TargetNotifyInput = TargetFilter & {
  title: string;
  body: string;
  /** 누르면 열 주소. 비면 받는 사람의 알림함 */
  url: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_KEYS = new Set<string>(SHOP_CATEGORIES.map((c) => c.key));

function stringList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return null;
  return [...new Set(value as string[])];
}

/** 특정 계정들을 검사한다. 값이 없으면 null(조건에 맞는 모두), 빈 목록은 오류. 같은 계정은 한 번만 */
function checkAccountIds(
  value: unknown,
): { ok: true; data: string[] | null } | { ok: false; code: TargetNotifyErrorCode } {
  if (value === undefined || value === null) return { ok: true, data: null };
  const ids = stringList(value);
  if (!ids || ids.some((id) => !UUID.test(id))) return { ok: false, code: 'ACCOUNT_NOT_FOUND' };
  if (ids.length === 0) return { ok: false, code: 'ACCOUNTS_REQUIRED' };
  if (ids.length > TARGET_NOTIFY_ACCOUNTS_MAX) return { ok: false, code: 'TOO_MANY_ACCOUNTS' };
  return { ok: true, data: ids };
}

/** 받을 사람 조건만 검사한다(받을 사람 수 확인과 보내기가 같이 쓴다) */
export function checkTargetFilter(
  input: unknown,
): { ok: true; data: TargetFilter } | { ok: false; code: TargetNotifyErrorCode } {
  const raw = (input ?? {}) as Record<string, unknown>;
  const audience = raw.audience;
  if (typeof audience !== 'string' || !Object.hasOwn(TARGET_AUDIENCE_LABELS, audience)) {
    return { ok: false, code: 'AUDIENCE_INVALID' };
  }
  const kind = raw.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(TARGET_KIND_LABELS, kind)) {
    return { ok: false, code: 'KIND_INVALID' };
  }
  if (audience === 'owner' && kind === 'ad') return { ok: false, code: 'AD_OWNER_NOT_ALLOWED' };

  const regionCodes = stringList(raw.regionCodes);
  if (!regionCodes || regionCodes.some((code) => !findRegion(code))) {
    return { ok: false, code: 'REGION_INVALID' };
  }
  const categories = stringList(raw.categories);
  if (
    !categories ||
    categories.some((key) => !CATEGORY_KEYS.has(key)) ||
    (audience === 'customer' && categories.length > 0)
  ) {
    return { ok: false, code: 'CATEGORY_INVALID' };
  }

  const accounts = checkAccountIds(raw.accountIds);
  if (!accounts.ok) return accounts;
  const accountIds = accounts.data;
  if (accountIds !== null && (regionCodes.length > 0 || categories.length > 0)) {
    return { ok: false, code: 'ACCOUNT_WITH_FILTER' };
  }
  return {
    ok: true,
    data: {
      audience: audience as TargetAudience,
      accountIds,
      kind: kind as TargetKind,
      regionCodes: regionCodes.sort(),
      categories: categories as ShopCategory[],
    },
  };
}

/** 투리 안 주소인지: `/`로 시작하고 `//`(다른 사이트)·`/\`가 아니며 공백이 없다 */
function isInternalPath(url: string): boolean {
  return /^\/(?![/\\])\S*$/.test(url);
}

/** 운영자가 쓴 알림을 검사한다. 제목·본문·주소는 앞뒤 공백을 뺀 값으로 돌려준다(글자 수는 그 값으로 센다) */
export function checkTargetNotifyInput(
  input: unknown,
): { ok: true; data: TargetNotifyInput } | { ok: false; code: TargetNotifyErrorCode } {
  const filter = checkTargetFilter(input);
  if (!filter.ok) return filter;
  const raw = (input ?? {}) as Record<string, unknown>;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const body = typeof raw.body === 'string' ? raw.body.trim() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (title === '') return { ok: false, code: 'TITLE_REQUIRED' };
  if (Array.from(title).length > TARGET_NOTIFY_TITLE_MAX) {
    return { ok: false, code: 'TITLE_TOO_LONG' };
  }
  if (body === '') return { ok: false, code: 'BODY_REQUIRED' };
  if (Array.from(body).length > TARGET_NOTIFY_BODY_MAX) return { ok: false, code: 'BODY_TOO_LONG' };
  if (url !== '' && (url.length > TARGET_NOTIFY_URL_MAX || !isInternalPath(url))) {
    return { ok: false, code: 'URL_INVALID' };
  }
  return { ok: true, data: { ...filter.data, title, body, url: url === '' ? null : url } };
}

/** 받는 사람의 알림함 주소(주소를 비웠을 때 연다) */
export function targetInboxHref(audience: TargetAudience): string {
  return audience === 'owner' ? '/owner/notifications' : '/notifications';
}

/** 알림함·푸시에 보이는 제목·본문·주소. 광고성이면 제목 앞에 "(광고) ", 본문 끝에 알림 끄는 방법을 붙인다 */
export function targetNotifyMessage(input: TargetNotifyInput): {
  title: string;
  body: string;
  url: string;
} {
  const url = input.url ?? targetInboxHref(input.audience);
  if (input.kind === 'ad') {
    return { title: `(광고) ${input.title}`, body: `${input.body}\n${AD_OPT_OUT_TEXT}`, url };
  }
  return { title: input.title, body: input.body, url };
}

/** 같은 보내기에서는 계정마다 한 번만 */
export function targetNotifyDedupeKey(
  sendId: string,
  audience: TargetAudience,
  userId: string,
): string {
  return `${TARGET_NOTIFY_EVENT}:${sendId}:${audience}:${userId}`;
}

/** 지역 이름들. 비면 '모든 지역' */
export function targetRegionText(regionCodes: readonly string[]): string {
  if (regionCodes.length === 0) return '모든 지역';
  return regionCodes
    .map((code) => {
      const region = findRegion(code);
      return region ? regionFullName(region) : code;
    })
    .join('·');
}

/** 업종 이름들. 비면 '모든 업종' */
export function targetCategoryText(categories: readonly ShopCategory[]): string {
  if (categories.length === 0) return '모든 업종';
  return SHOP_CATEGORIES.filter((c) => categories.includes(c.key))
    .map((c) => c.label)
    .join('·');
}

/**
 * 운영자 처리 기록 memo: 대상 조건, 종류, 받은 수, 제목.
 * 예: "고객, 안산시 상록구·안산시 단원구, 광고성, 받은 12명: 주말 특가 모음"
 */
export function targetNotifyMemo(input: TargetNotifyInput, count: number): string {
  const who =
    input.accountIds !== null
      ? `${TARGET_AUDIENCE_LABELS[input.audience]} ${input.accountIds.length.toLocaleString('ko-KR')}명 지정`
      : [
          TARGET_AUDIENCE_LABELS[input.audience],
          targetRegionText(input.regionCodes),
          ...(input.audience === 'owner' ? [targetCategoryText(input.categories)] : []),
        ].join(', ');
  return `${who}, ${TARGET_KIND_LABELS[input.kind]}, 받은 ${count.toLocaleString('ko-KR')}명: ${input.title}`;
}

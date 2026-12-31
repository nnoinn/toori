// 샘플 계정 로그인 화면(/dev/login)에 보이는 계정 목록과 문구 (12/22 nnoinn). 계정과 설명은 시드(scripts/seed-data.mjs)에서 가져온다.
// 운영자 시드(admin-a)는 넣지 않는다. 운영자 화면에는 점검 모드·알림 보내기처럼 모두에게 바로 영향을 주는 버튼이 있다.

import { memberRoleLabel } from '@/app/owner/(console)/settings/designers/designer-accounts';
import { SHOP_STATUS_LABELS, type ShopStatus } from '@/server/shops/status';

import {
  SEED_CUSTOMERS,
  SEED_EMAIL_DOMAIN,
  SEED_SHOPS,
  SEED_STAFF,
} from '../../../../scripts/seed-data.mjs';
import { MORE_CUSTOMERS, MORE_SHOPS } from '../../../../scripts/seed-more-data.mjs';

export type SampleAccount = {
  /** 시드 계정 이름. 예: owner-a, designer-jisu. PR 스크린샷의 --as와 같다 */
  key: string;
  email: string;
  /** 로그인하면 들어가는 쪽. 디자이너·매니저도 원장님 쪽이다 */
  mode: 'customer' | 'owner';
  title: string;
  /** 어떤 화면을 볼 때 쓰는지 */
  note: string | null;
};

export type SampleAccountGroup = { title: string; accounts: SampleAccount[] };

const sample = (
  key: string,
  mode: SampleAccount['mode'],
  title: string,
  note?: string,
): SampleAccount => ({
  key,
  email: `${key}@${SEED_EMAIL_DOMAIN}`,
  mode,
  title,
  note: note ?? null,
});

type SeedShop = { key: string; name: string; note?: string };
type SeedStaff = { key: string; name: string; note: string; ended?: string };

// 설명이 있는(특징이 있는) 샵을 먼저, 그 안에서는 이름 순서로 보여 준다
const owners = ([...SEED_SHOPS, ...MORE_SHOPS] as readonly SeedShop[])
  .map(({ key, name, note }) => sample(`owner-${key}`, 'owner', name, note))
  .sort((a, b) => Number(a.note === null) - Number(b.note === null) || (a.key < b.key ? -1 : 1));
const staffAccounts = (ended: boolean) =>
  (SEED_STAFF as readonly SeedStaff[])
    .filter((staff) => (staff.ended !== undefined) === ended)
    .map(({ key, name, note }) => sample(key, 'owner', name, note));

export const SAMPLE_ACCOUNT_GROUPS: readonly SampleAccountGroup[] = [
  {
    title: '고객',
    accounts: [...SEED_CUSTOMERS, ...MORE_CUSTOMERS].map(({ key, nickname, note }) =>
      sample(`customer-${key}`, 'customer', nickname, note),
    ),
  },
  { title: '디자이너·매니저', accounts: staffAccounts(false) },
  { title: '샵이 없는 계정', accounts: staffAccounts(true) },
  { title: '원장님', accounts: owners },
];

/** 고를 수 있는 샘플 계정. 목록에 없는 이름이면 null(화면이 보낸 값이라 믿지 않는다) */
export function findSampleAccount(key: string): SampleAccount | null {
  return (
    SAMPLE_ACCOUNT_GROUPS.flatMap((group) => group.accounts).find((it) => it.key === key) ?? null
  );
}

/** 개발 DB에서 읽은 그 계정의 지금 상태. 팀원이 시험하면서 바뀐다(내보내기, 초대 받기, 탈퇴 등) */
export type SampleAccountState = {
  hasCustomer: boolean;
  hasOwner: boolean;
  /** 지금 연결된 샵 */
  shop: {
    name: string;
    status: ShopStatus;
    isShopOwner: boolean;
    isManager: boolean;
    designer: { id: string; name: string } | null;
  } | null;
};

/** 지금 상태를 보여 주는 말. 예: '샘플 헤어 본오 · 디자이너 · 지수', '지금 샵이 없어요'. 보여 줄 것이 없으면 null */
export function sampleStateLabel(
  mode: SampleAccount['mode'],
  state: SampleAccountState | undefined,
): string | null {
  if (!state) return '개발 DB에 아직 없는 계정이에요';
  if (!(mode === 'customer' ? state.hasCustomer : state.hasOwner)) return '탈퇴한 계정이에요';
  if (mode === 'customer') return null;
  const { shop } = state;
  if (!shop) return '지금 샵이 없어요';
  if (shop.isShopOwner) return shop.status === 'approved' ? null : SHOP_STATUS_LABELS[shop.status];
  const { designer, isManager } = shop;
  const role = isManager ? 'manager' : 'designer';
  return `${shop.name} · ${memberRoleLabel({ role, designer, isManager })}`;
}

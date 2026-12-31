import { describe, expect, it } from 'vitest';

import { SEED_ACCOUNTS } from '../../../../scripts/seed-data.mjs';
import { MORE_ACCOUNTS } from '../../../../scripts/seed-more-data.mjs';
import {
  findSampleAccount,
  SAMPLE_ACCOUNT_GROUPS,
  type SampleAccountState,
  sampleStateLabel,
} from './sample-accounts';

describe('샘플 계정 목록', () => {
  it('운영자를 뺀 시드 계정과 더 넣은 샘플 계정이 모두 한 번씩 있고, 이메일이 같다', () => {
    const listed = SAMPLE_ACCOUNT_GROUPS.flatMap((group) => group.accounts);
    const accounts = [...SEED_ACCOUNTS, ...MORE_ACCOUNTS];
    const seeds = (accounts as readonly { key: string; email: string; admin?: boolean }[])
      .filter((account) => !account.admin)
      .map(({ key, email }) => ({ key, email }));
    const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : 1);
    expect(listed.map(({ key, email }) => ({ key, email })).sort(byKey)).toEqual(seeds.sort(byKey));
    expect(findSampleAccount('admin-a')).toBeNull();
  });

  it('고객만 고객 쪽으로 들어가고, 디자이너·매니저와 샵이 없는 계정은 원장님 쪽으로 들어간다', () => {
    for (const { key, mode } of SAMPLE_ACCOUNT_GROUPS.flatMap((group) => group.accounts)) {
      expect(`${key} ${mode}`).toBe(`${key} ${key.startsWith('customer-') ? 'customer' : 'owner'}`);
    }
  });

  it('디자이너·매니저와 샵이 없는 계정은 언제 쓰는 계정인지 모두 적혀 있다', () => {
    const staff = SAMPLE_ACCOUNT_GROUPS.filter((group) =>
      ['디자이너·매니저', '샵이 없는 계정'].includes(group.title),
    );
    expect(staff.map((group) => group.accounts.length)).toEqual([5, 3]);
    for (const { note } of staff.flatMap((group) => group.accounts)) expect(note).toBeTruthy();
  });
});

describe('샘플 계정의 지금 상태', () => {
  const state = (
    shop: Partial<NonNullable<SampleAccountState['shop']>> | null,
  ): SampleAccountState => ({
    hasCustomer: false,
    hasOwner: true,
    shop: shop && {
      name: '샘플 헤어 본오',
      status: 'approved',
      isShopOwner: false,
      isManager: false,
      designer: null,
      ...shop,
    },
  });
  const jisu = { id: 'jisu', name: '지수' };

  it('디자이너·매니저는 샵과 역할을 보여 준다', () => {
    expect(sampleStateLabel('owner', state({ designer: jisu }))).toBe(
      '샘플 헤어 본오 · 디자이너 · 지수',
    );
    expect(sampleStateLabel('owner', state({ isManager: true }))).toBe('샘플 헤어 본오 · 매니저');
    expect(sampleStateLabel('owner', state({ designer: jisu, isManager: true }))).toBe(
      '샘플 헤어 본오 · 디자이너 · 지수 · 매니저',
    );
  });

  it('원장님은 승인된 샵이면 따로 적지 않고, 아니면 입점 상태를 보여 준다', () => {
    expect(sampleStateLabel('owner', state({ isShopOwner: true }))).toBeNull();
    expect(sampleStateLabel('owner', state({ isShopOwner: true, status: 'pending' }))).toBe(
      '승인 대기',
    );
  });

  it('샵이 없거나, 탈퇴했거나, 개발 DB에 없는 계정은 그대로 알려 준다', () => {
    expect(sampleStateLabel('owner', state(null))).toBe('지금 샵이 없어요');
    expect(sampleStateLabel('customer', state(null))).toBe('탈퇴한 계정이에요');
    expect(sampleStateLabel('customer', { ...state(null), hasCustomer: true })).toBeNull();
    expect(sampleStateLabel('owner', undefined)).toBe('개발 DB에 아직 없는 계정이에요');
  });
});

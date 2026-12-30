// 운영자 알림 목록의 받는 사람 표시. 기댓값의 근거: #1075 ⑥(매니저·디자이너도 이름으로 보이기), 문의의 '보낸 사람'(A-116)과 같은 규칙

import { describe, expect, it } from 'vitest';

import { recipientLabel } from './recipient';

describe('알림을 받는 사람', () => {
  it('받는 사람: 고객은 이름, 원장님은 샵 이름, 매니저·디자이너는 샵 이름과 사람 이름이다', () => {
    const owner = { kind: 'owner', ownerId: 'o', name: '민지' } as const;
    const shop = (role: 'owner' | 'manager' | 'designer') => ({ name: '샘플 헤어', role });
    expect(recipientLabel({ kind: 'customer', customerId: 'c', name: '하늘' })).toBe('하늘');
    expect(recipientLabel({ ...owner, shop: shop('owner') })).toBe('샘플 헤어');
    expect(recipientLabel({ ...owner, shop: shop('manager') })).toBe('샘플 헤어 · 민지');
    expect(recipientLabel({ ...owner, shop: shop('designer') })).toBe('샘플 헤어 · 민지');
    // 샵을 떠난 계정은 사람 이름만, 탈퇴한 뒤 이름을 지운 계정과 찾지 못한 계정도 알아볼 수 있게 적는다
    expect(recipientLabel({ ...owner, shop: null })).toBe('민지');
    for (const name of [null, ' ']) {
      expect(recipientLabel({ ...owner, name, shop: shop('designer') })).toBe('샘플 헤어');
    }
    expect(recipientLabel({ ...owner, name: '', shop: null })).toBe('(이름 없음)');
    expect(recipientLabel(null)).toBe('(계정 없음)');
  });
});

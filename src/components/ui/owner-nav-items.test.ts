import { describe, expect, it } from 'vitest';

import { OWNER_NAV_TITLES, ownerNavItems } from './owner-nav-items';

const labels = (role: Parameters<typeof ownerNavItems>[0]) =>
  ownerNavItems(role, true).map((item) => item.label);

describe('원장님 화면 왼쪽 메뉴 (S-415)', () => {
  it('원장님은 모든 메뉴를 본다', () => {
    expect(labels('owner')).toEqual([
      '대시보드',
      '예약 현황',
      '매물 등록',
      '매장 설정',
      '내 계정',
      '정산',
      '통계',
    ]);
  });

  it('디자이너·매니저에게는 열 수 없는 메뉴를 숨긴다. 매장 설정은 매니저까지, 정산·통계는 원장님만 본다', () => {
    expect(labels('designer')).toEqual(['대시보드', '예약 현황', '매물 등록', '내 계정']);
    expect(labels('manager')).toEqual([
      '대시보드',
      '예약 현황',
      '매물 등록',
      '매장 설정',
      '내 계정',
    ]);
  });

  it('입점 승인 전이면 매물 등록을 잠근다', () => {
    const locked = (canCreateSlot: boolean) =>
      ownerNavItems('owner', canCreateSlot).find((item) => item.href === '/owner/slots/new')
        ?.locked;
    expect(locked(false)).toBe(true);
    expect(locked(true)).toBe(false);
  });

  it('메뉴 제목이 역할을 알려 준다', () => {
    expect(OWNER_NAV_TITLES).toEqual({
      owner: '원장님',
      manager: '매니저',
      designer: '디자이너',
    });
  });
});

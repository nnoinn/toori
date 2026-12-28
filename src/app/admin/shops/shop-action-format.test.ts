// 운영자 샵 상세 '샵 작업 기록'의 이름표·대상·요약·주소(S-415, MEMBER-19). 실제 읽기는 shop-action-queries.db.test.ts가 본다

import { describe, expect, it } from 'vitest';

import { SHOP_ACTION_TARGETS } from '@/server/shop-actions/names';

import {
  labelShopAction,
  labelShopActorRole,
  readShopActionsPage,
  relistedFromHref,
  shopActionDetailText,
  shopActionsHref,
  type ShopActionTargetValues,
  shopActionTargetHref,
  shopActionTargetText,
  windowServiceText,
} from './shop-action-format';

const kst = (text: string) => new Date(`${text}+09:00`);

const SLOT_ID = '11111111-1111-4111-8111-111111111111';

const NONE: ShopActionTargetValues = {
  slotMenuName: null,
  slotStartAt: null,
  windowStartAt: null,
  windowEndAt: null,
  reservationCode: null,
  menuName: null,
  designerName: null,
  inviteId: null,
  inviteDesignerName: null,
  memberName: null,
};

describe('이름표', () => {
  it('목록에 있는 작업은 모두 우리말 이름이 서로 다르게 있고, 모르는 값은 그대로 보여 준다', () => {
    const labels = Object.keys(SHOP_ACTION_TARGETS).map(labelShopAction);
    for (const label of labels) expect(label).toMatch(/^[가-힣]/);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labelShopAction('slot.unknown')).toBe('slot.unknown');
  });

  it('역할은 원장님·매니저·디자이너다', () => {
    expect(['owner', 'manager', 'designer', 'x'].map(labelShopActorRole)).toEqual([
      '원장님',
      '매니저',
      '디자이너',
      'x',
    ]);
  });
});

describe('대상', () => {
  const start = kst('2026-11-13T10:00:00');

  it('종류에 맞는 값으로 알아볼 이름을 만든다', () => {
    const text = (type: string, values: Partial<ShopActionTargetValues>) =>
      shopActionTargetText(type, { ...NONE, ...values });
    expect(text('slot', { slotMenuName: '커트', slotStartAt: start })).toBe('커트 11/13(금) 10:00');
    expect(
      text('slot_window', { windowStartAt: start, windowEndAt: kst('2026-11-13T12:00:00') }),
    ).toBe('11/13(금) 10:00~12:00');
    expect(text('reservation', { reservationCode: '123456789012' })).toBe('1234-5678-9012');
    expect(text('menu', { menuName: '커트' })).toBe('커트');
    expect(text('designer', { designerName: '민지' })).toBe('민지');
    expect(text('shop_invite', { inviteId: 'i-1', inviteDesignerName: '민지' })).toBe(
      '디자이너 민지',
    );
    expect(text('shop_invite', { inviteId: 'i-1' })).toBe('매니저');
    expect(text('shop_member', { memberName: '김민지' })).toBe('김민지');
  });

  it('샵 전체가 대상이거나 읽을 수 없으면 null이다', () => {
    for (const type of [...Object.values(SHOP_ACTION_TARGETS), 'unknown']) {
      expect(shopActionTargetText(type, NONE)).toBeNull();
    }
  });

  it('매물·시간대·예약만 상세 주소가 있다', () => {
    expect(shopActionTargetHref('slot', 'a')).toBe('/admin/reservations/slots/a');
    expect(shopActionTargetHref('slot_window', 'b')).toBe('/admin/reservations/windows/b');
    expect(shopActionTargetHref('reservation', 'c')).toBe('/admin/reservations/c');
    for (const type of ['shop', 'menu', 'designer', 'shop_invite', 'shop_member', 'x']) {
      expect(shopActionTargetHref(type, 'd')).toBeNull();
    }
  });
});

describe('요약', () => {
  it.each([
    ['window.create', { menuCount: 2 }, '서비스 2개'],
    ['window.close', { reason: 'other_channel', keptSlotCount: 0 }, '사유: 다른 곳 예약'],
    [
      'window.close',
      { reason: 'mistake', keptSlotCount: 1 },
      '사유: 잘못 올림 · 결제 중이라 남긴 칸 1개',
    ],
    ['slot.close', { reason: 'other' }, '사유: 기타'],
    ['reservation.visit', { result: 'visited', skippedOptionIds: [] }, '방문 완료'],
    [
      'reservation.visit',
      { result: 'visited', skippedOptionIds: ['a'] },
      '방문 완료 · 뺀 옵션 1개',
    ],
    [
      'reservation.visit',
      { result: 'visited', skippedOptionIds: ['a'], rejectedOptionCount: 2, escalated: false },
      '방문 완료 · 뺀 옵션 1개 · 옵션 환불 거절 2개',
    ],
    [
      'reservation.visit',
      { result: 'no_show', skippedOptionIds: [], rejectedOptionCount: 0, escalated: true },
      '노쇼 · 옵션 환불 신청은 운영자 확인으로 넘어감',
    ],
    [
      'reservation.option_refund',
      { refundOptionIds: ['a'], rejectedOptionCount: 1, refundAmount: 10_000 },
      '환불 1개(10,000원) · 거절 1개',
    ],
    [
      'reservation.option_refund',
      { refundOptionIds: [], rejectedOptionCount: 1, refundAmount: 0 },
      '거절 1개',
    ],
    [
      'shop.category_change',
      { from: 'hair', to: 'nail_lash', wasApproved: true },
      '미용실 → 네일·속눈썹 · 승인된 샵이라 입점 심사를 다시 함',
    ],
    [
      'shop.category_change',
      { from: 'nail_lash', to: 'hair', wasApproved: false },
      '네일·속눈썹 → 미용실',
    ],
    ['shop.category_change', { from: 'hair' }, null],
    ['member.invite', { designerId: 'd', grantManager: true }, '매니저 권한 포함'],
    ['member.invite', { designerId: 'd', grantManager: false }, null],
    ['member.invite', { designerId: null, grantManager: true }, null],
    ['member.manager', { isManager: true }, '켬'],
    ['member.manager', { isManager: false }, '끔'],
    ['member.leave', {}, null],
    ['slot.unknown', { reason: 'x' }, null],
    ['slot.create', {}, null],
    ['slot.create', { relistedFromSlotId: SLOT_ID }, '취소된 매물을 다시 올림'],
    [
      'slot.update',
      { changed: ['menu', 'startAt', 'discountRate', 'newCustomerOnly'] },
      '바꾼 것: 메뉴 내용, 시작 시각, 할인율, 신규 고객 전용',
    ],
    ['slot.update', { changed: ['discountRate'] }, '바꾼 것: 할인율'],
    // 나중에 더한 칸 이름은 그대로 보인다
    ['slot.update', { changed: ['startAt', 'memo'] }, '바꾼 것: 시작 시각, memo'],
    ['slot.update', { changed: [] }, null],
    ['slot.update', {}, null],
    [
      'shop.partial_close',
      { closedSlotCount: 2, closedWindowCount: 1, blockedWindowCount: 3 },
      '한 시술 매물 마감 2개 · 시간대 매물 마감 1개 · 고른 시간만 막은 시간대 매물 3개',
    ],
    [
      'shop.partial_close',
      { closedSlotCount: 0, closedWindowCount: 0, blockedWindowCount: 1 },
      '고른 시간만 막은 시간대 매물 1개',
    ],
    [
      'reservation.reopen',
      { slotCount: 1, windowCount: 2 },
      '다시 연 매물 1개 · 막은 시간을 푼 시간대 매물 2개',
    ],
    ['reservation.reopen', { slotCount: 0, windowCount: 1 }, '막은 시간을 푼 시간대 매물 1개'],
    // 취소를 시작한 시각은 환불을 찾는 값이라 보여 주지 않는다. 기록한 시각이 옆에 있다
    ['reservation.owner_fault_cancel', { requestedAt: '2026-11-01T00:00:00.000Z' }, null],
    [
      'reservation.agreed_cancel_request',
      { reason: 'style_mismatch' },
      '사유: 원하는 시술이 예약한 서비스와 달라요',
    ],
  ])('%s %j → %s', (action, detail, text) => {
    expect(shopActionDetailText(action, detail)).toBe(text);
  });

  it('할인율을 바꾼 서비스는 기록한 순서대로 이름을 적고, 모르는 서비스가 섞이면 개수만 적는다', () => {
    const services = new Map([
      ['a', windowServiceText({ menuName: '여성 커트', designerName: '민지' })],
      ['b', windowServiceText({ menuName: '펌', designerName: null })],
      ['c', '바꾸지 않은 서비스'],
    ]);
    const text = (menuIds: unknown) => shopActionDetailText('window.update', { menuIds }, services);
    expect(text(['b', 'a'])).toBe('할인율을 바꾼 서비스: 펌, 여성 커트(민지)');
    expect(text(['a', 'x'])).toBe('할인율을 바꾼 서비스 2개');
    expect(shopActionDetailText('window.update', { menuIds: ['a'] })).toBe(
      '할인율을 바꾼 서비스 1개',
    );
    expect(text([])).toBeNull();
    expect(text(undefined)).toBeNull();
  });

  it('다시 올린 매물만 원래 매물 주소가 있고, 다른 작업이나 id 모양이 아닌 값은 없다', () => {
    expect(relistedFromHref('slot.create', { relistedFromSlotId: SLOT_ID })).toBe(
      `/admin/reservations/slots/${SLOT_ID}`,
    );
    expect(relistedFromHref('slot.create', {})).toBeNull();
    expect(relistedFromHref('slot.create', { relistedFromSlotId: '../shops' })).toBeNull();
    expect(relistedFromHref('slot.update', { relistedFromSlotId: SLOT_ID })).toBeNull();
  });
});

describe('쪽', () => {
  it('주소의 쪽을 읽고, 없거나 모양이 틀리면 1쪽이다', () => {
    const page = (actionsPage?: string) => readShopActionsPage({ actionsPage });
    expect([page('3'), page(), page('0'), page('-1'), page('1.5'), page('x'), page('')]).toEqual([
      3, 1, 1, 1, 1, 1, 1,
    ]);
  });

  it('쪽을 넘겨도 이 칸이 보이고, 취소 기록에서 고른 기간은 그대로다', () => {
    expect(shopActionsHref('s-1', 1, {})).toBe('/admin/shops/s-1#shop-actions');
    expect(shopActionsHref('s-1', 2, { from: '2026-11-01', to: '2026-11-18' })).toBe(
      '/admin/shops/s-1?cancelFrom=2026-11-01&cancelTo=2026-11-18&actionsPage=2#shop-actions',
    );
  });
});

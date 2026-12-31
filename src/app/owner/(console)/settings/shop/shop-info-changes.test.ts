// 샵 정보를 둘이 같이 고칠 때 어느 칸을 저장하고 언제 막는지(MEMBER-25). 기댓값은 docs/stage3-spec.md
// "매물과 메뉴를 같이 고치거나, 열어 둔 사이 바뀔 때"의 샵 정보(원-30, 12/28 nnoinn)에서 가져온다

import { describe, expect, it } from 'vitest';

import {
  changedShopFields,
  mergeShopInfo,
  readOpenedShopInfo,
  shopFieldsEditedByOther,
} from './shop-info-changes';
import { type ShopProfileInput, toHoursRows } from './shop-profile';

const MONDAY = { weekday: 1, open: '10:00', close: '20:00' };
const opened: ShopProfileInput = {
  name: '투리 헤어',
  category: 'hair',
  phone: '031-111-1111',
  roadAddress: '경기 안산시 단원구 테스트로 1',
  addressDetail: '',
  description: '',
  hours: toHoursRows([MONDAY]),
};
const with_ = (changes: Partial<ShopProfileInput>): ShopProfileInput => ({ ...opened, ...changes });

describe('changedShopFields', () => {
  it('화면을 연 때와 다른 칸만 바꾼 칸이다. 도로명과 상세 주소는 한 칸, 영업시간도 한 칸으로 본다', () => {
    expect(changedShopFields(opened, opened)).toEqual([]);
    expect(changedShopFields(opened, with_({ description: '커트 전문' }))).toEqual(['description']);
    expect(changedShopFields(opened, with_({ addressDetail: '2층' }))).toEqual(['address']);
    expect(changedShopFields(opened, with_({ roadAddress: '새주소로 2' }))).toEqual(['address']);
    expect(
      changedShopFields(opened, with_({ hours: toHoursRows([{ ...MONDAY, close: '21:00' }]) })),
    ).toEqual(['hours']);
  });

  it('앞뒤 빈칸이나 전화번호 하이픈만 다르면 바꾼 것이 아니다', () => {
    expect(changedShopFields(opened, with_({ name: ' 투리 헤어 ', phone: '0311111111' }))).toEqual(
      [],
    );
  });
});

describe('shopFieldsEditedByOther', () => {
  it('서로 다른 칸을 바꿨으면 겹치지 않는다', () => {
    const mine = with_({ description: '커트 전문' });
    expect(shopFieldsEditedByOther(opened, with_({ phone: '031-222-2222' }), mine)).toEqual([]);
  });

  it('같은 칸을 서로 다르게 바꿨을 때만 그 칸이 겹친다', () => {
    const mine = with_({ phone: '031-333-3333', description: '커트 전문' });
    expect(shopFieldsEditedByOther(opened, with_({ phone: '031-222-2222' }), mine)).toEqual([
      'phone',
    ]);
    // 한 사람은 도로명을, 다른 사람은 상세 주소를 바꾼 때도 주소 한 칸이 겹친 것이다
    expect(
      shopFieldsEditedByOther(
        opened,
        with_({ roadAddress: '새주소로 2' }),
        with_({ addressDetail: '2층' }),
      ),
    ).toEqual(['address']);
  });

  it('같은 값으로 바꿨으면 겹치지 않는다. 저장됐는데 답을 받지 못해 다시 누른 때도 같다', () => {
    const mine = with_({ phone: '0312222222' });
    expect(shopFieldsEditedByOther(opened, with_({ phone: '031-222-2222' }), mine)).toEqual([]);
  });
});

describe('mergeShopInfo', () => {
  const latest = with_({ phone: '031-222-2222', name: '투리 헤어 2호점' });

  it('겹친 칸과 건드리지 않은 칸은 지금 값으로 바꾸고, 다른 칸에 적던 것은 남긴다', () => {
    const form = with_({ phone: '031-333-3333', description: '커트 전문' });
    expect(mergeShopInfo(opened, latest, form, ['phone'])).toEqual({
      ...latest,
      description: '커트 전문',
    });
  });

  it('주소는 도로명과 상세 주소를 같이 바꾸거나 같이 남긴다', () => {
    const moved = with_({ roadAddress: '새주소로 2', addressDetail: '3층' });
    expect(mergeShopInfo(opened, moved, with_({ addressDetail: '2층' }), ['address'])).toEqual(
      moved,
    );
    const form = with_({ addressDetail: '2층' });
    expect(mergeShopInfo(opened, latest, form)).toEqual({ ...latest, addressDetail: '2층' });
  });
});

describe('readOpenedShopInfo', () => {
  it('화면을 연 때의 값이 없거나 모양이 틀리면 받지 않는다', () => {
    expect(readOpenedShopInfo(opened)).toEqual(opened);
    expect(readOpenedShopInfo(undefined)).toBeNull();
    expect(readOpenedShopInfo({ ...opened, phone: 1 })).toBeNull();
  });
});

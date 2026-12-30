// 활동이 줄어든 샵(A-112) 화면 문구. 마지막 매물 날짜(한국 날짜)와 며칠 전, 매물이 없을 때 승인 날수를 본다.
// 목록 줄(표에 넘기는 모양)은 마지막 알림·연락 문구와, 한꺼번에 보낼 때 세는 '최근 14일 안에 알림을 받음'을 본다(12/15 nnoinn).

import { describe, expect, it } from 'vitest';

import { INACTIVE_SHOP_NOTICE_MAX } from '@/server/policy/admin';

import { ADMIN_PAGE_SIZE } from '../../lookup';
import {
  daysAgoText,
  INACTIVE_SORT,
  inactiveShopRowView,
  inactiveShopsHref,
  lastSlotText,
  toInactiveShopParams,
} from './format';

const NOW = new Date('2026-12-14T05:00:00Z');

describe('활동이 줄어든 샵 문구 (A-112)', () => {
  it('쪽 주소는 2쪽부터 쪽을 적고, 한 쪽을 모두 골라도 한 번에 보낼 수 있다(#1010)', () => {
    expect(inactiveShopsHref({ page: 1 })).toBe('/admin/shops/inactive');
    expect(inactiveShopsHref({ page: 3 })).toBe('/admin/shops/inactive?page=3');
  });

  it('고른 업종·지역·정렬은 주소에 남고, 그 주소를 다시 읽으면 같은 조건이다. 처음에는 오래 멈춘 샵부터이고, 모르는 값은 거르지 않는다(#1075)', () => {
    const params = toInactiveShopParams({
      category: 'nail_lash',
      region: '41271',
      sort: 'shop_desc',
      page: '2',
    });
    const href = inactiveShopsHref(params);
    expect(href).toBe(
      '/admin/shops/inactive?category=nail_lash&region=41271&sort=shop_desc&page=2',
    );
    const search = Object.fromEntries(new URL(href, 'https://t.test').searchParams);
    expect(toInactiveShopParams(search)).toEqual(params);

    const initial = { category: null, region: null, sort: 'since_asc', page: 1 };
    expect(toInactiveShopParams({})).toEqual(initial);
    const wrong = { category: 'cafe', region: '1', sort: 'name', page: '0' };
    expect(toInactiveShopParams(wrong)).toEqual(initial);
    expect(inactiveShopsHref(initial)).toBe('/admin/shops/inactive');
    // 두 열 모두 처음 누르면 오름차순: 이름은 가나다부터, 마지막 매물은 오래된 것부터
    expect(INACTIVE_SORT.columns).toEqual({ shop: 'asc', since: 'asc' });
    expect(INACTIVE_SHOP_NOTICE_MAX).toBe(ADMIN_PAGE_SIZE);
  });

  it('며칠 전은 24시간 단위이고, 24시간 안이면 오늘이다', () => {
    expect(daysAgoText(NOW, new Date('2026-12-13T05:00:01Z'))).toBe('오늘');
    expect(daysAgoText(NOW, new Date('2026-12-13T05:00:00Z'))).toBe('1일 전');
  });

  it('마지막 매물은 한국 날짜와 며칠 전, 없으면 매물 없음과 승인된 지 며칠', () => {
    // 한국 시간 11/24 오전 1시(UTC로는 11/23)
    const lastSlotAt = new Date('2026-11-23T16:00:00Z');
    expect(lastSlotText(NOW, { lastSlotAt, since: lastSlotAt })).toBe('2026-11-24 · 20일 전');
    expect(lastSlotText(NOW, { lastSlotAt: null, since: new Date('2026-11-24T05:00:00Z') })).toBe(
      '매물 없음 · 승인 20일 전',
    );
  });

  it('목록 줄: 업종 이름, 마지막 알림·연락의 며칠 전과 한국 시각, 연락한 운영자와 메모를 넘긴다', () => {
    const lastSlotAt = new Date('2026-11-23T16:00:00Z');
    const row = inactiveShopRowView(NOW, {
      shopId: 'shop-1',
      name: '샘플 헤어',
      category: 'hair',
      sigungu: '안산시 상록구',
      lastSlotAt,
      since: lastSlotAt,
      lastNoticeAt: new Date('2026-12-10T05:00:00Z'),
      lastContact: {
        at: new Date('2026-12-13T05:00:00Z'),
        adminName: '운영자',
        memo: '전화로 안내',
      },
    });
    expect(row).toEqual({
      shopId: 'shop-1',
      name: '샘플 헤어',
      category: '미용실',
      sigungu: '안산시 상록구',
      lastSlot: '2026-11-24 · 20일 전',
      lastNotice: { text: '4일 전', title: '2026-12-10 14:00' },
      noticedRecently: true,
      lastContact: { text: '1일 전 · 운영자', title: '2026-12-13 14:00', memo: '전화로 안내' },
    });
    const empty = inactiveShopRowView(NOW, {
      ...row,
      category: 'nail_lash',
      lastSlotAt: null,
      since: lastSlotAt,
      lastNoticeAt: null,
      lastContact: { at: new Date('2026-12-13T05:00:00Z'), adminName: null, memo: null },
    });
    expect(empty.lastNotice).toBeNull();
    expect(empty.noticedRecently).toBe(false);
    expect(empty.lastContact).toEqual({ text: '1일 전', title: '2026-12-13 14:00', memo: null });
  });

  it("마지막 알림이 14일(INACTIVE_SHOP_DAYS) 안이면 '최근에 받음'이고, 딱 14일 전부터는 아니다", () => {
    const base = {
      shopId: 'shop-1',
      name: '샘플 네일',
      category: 'nail_lash' as const,
      sigungu: '안산시 단원구',
      lastSlotAt: null,
      since: new Date('2026-11-01T00:00:00Z'),
      lastContact: null,
    };
    const at = (iso: string) => inactiveShopRowView(NOW, { ...base, lastNoticeAt: new Date(iso) });
    expect(at('2026-11-30T05:00:01Z').noticedRecently).toBe(true);
    expect(at('2026-11-30T05:00:00Z').noticedRecently).toBe(false);
  });
});

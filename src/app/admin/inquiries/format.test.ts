// 운영자 문의 화면(A-116)의 주소·거르기·보낸 사람 이름표와 한 주의 유형별 수

import { describe, expect, it } from 'vitest';

import { INQUIRY_CATEGORY_LABELS } from '@/server/inquiries/rules';

import {
  clearedInquiriesHref,
  hasInquiryFilter,
  inquiriesHref,
  inquiryHref,
  inquiryTabHref,
  keptInquiryValues,
  missingPhotoText,
  senderHref,
  senderKindLabel,
  senderLabel,
  toInquiryParams,
  weeklyCountText,
} from './format';

describe('운영자 문의 화면 주소와 이름표', () => {
  it('상세 주소는 문의 번호다', () => {
    expect(inquiryHref('i-1')).toBe('/admin/inquiries/i-1');
  });

  it('보낸 사람은 고객 이름, 샵에 연결된 계정은 역할과 샵 이름, 샵이 없으면 사람 이름, 지운 이름은 (이름 없음), 누르면 회원 화면', () => {
    const customer = { kind: 'customer', customerId: 'c-1', name: '김고객' } as const;
    const owner = {
      kind: 'owner',
      ownerId: 'o-1',
      name: '박원장',
      shop: { name: '샘플 헤어', role: 'owner' },
    } as const;
    const said = (sender: Parameters<typeof senderLabel>[0]) =>
      `${senderKindLabel(sender)} · ${senderLabel(sender)}`;
    expect(said(customer)).toBe('고객 · 김고객');
    expect(said(owner)).toBe('원장님 · 샘플 헤어');
    expect(said({ ...owner, shop: { name: '샘플 헤어', role: 'manager' } })).toBe(
      '매니저 · 샘플 헤어',
    );
    expect(said({ ...owner, shop: { name: '샘플 헤어', role: 'designer' } })).toBe(
      '디자이너 · 샘플 헤어',
    );
    expect(said({ ...owner, shop: null })).toBe('샵 없는 계정 · 박원장');
    expect(said({ ...owner, name: null, shop: null })).toBe('샵 없는 계정 · (이름 없음)');
    expect(said({ ...customer, name: ' ' })).toBe('고객 · (이름 없음)');
    expect(senderHref(customer)).toBe('/admin/users/customers/c-1');
    expect(senderHref(owner)).toBe('/admin/users/owners/o-1');
  });

  it('붙은 사진 가운데 못 연 사진이 있으면 몇 장인지 알려 주고, 모두 열리거나 사진이 없으면 아무 말도 하지 않는다', () => {
    expect(missingPhotoText(3, 2)).toBe('사진 3장 중 1장을 불러오지 못했어요');
    expect(missingPhotoText(3, 1)).toBe('사진 3장 중 2장을 불러오지 못했어요');
    expect(missingPhotoText(3, 0)).toBe('사진을 불러오지 못했어요');
    expect(missingPhotoText(3, 3)).toBeNull();
    expect(missingPhotoText(0, 0)).toBeNull();
  });
});

describe('문의 목록의 주소와 거르기 (#1075)', () => {
  const read = (href: string) =>
    toInquiryParams(Object.fromEntries(new URL(href, 'https://x.test').searchParams));
  const chosen = {
    tab: 'all',
    q: '샘플 헤어',
    sort: 'received_asc',
    from: '2026-12-01',
    to: '2026-12-31',
    category: 'bug',
    sender: 'owner',
    page: '2',
  };

  it('처음 정렬: 답변 대기는 오래된 것부터, 모두는 최근 것부터. 기본값과 빈 값은 주소에 적지 않는다', () => {
    expect(toInquiryParams({}).sort).toBe('received_asc');
    expect(toInquiryParams({ tab: 'all' }).sort).toBe('received_desc');
    expect(inquiriesHref()).toBe('/admin/inquiries');
    expect(inquiriesHref({ tab: 'open', query: '', sort: 'received_asc', page: 1 })).toBe(
      '/admin/inquiries',
    );
    expect(inquiriesHref({ tab: 'all', query: 'a b', sort: 'received_desc', page: 3 })).toBe(
      '/admin/inquiries?tab=all&q=a+b&page=3',
    );
    expect(inquiriesHref({ sort: 'received_desc' })).toBe('/admin/inquiries?sort=received_desc');
  });

  it('고른 조건은 주소에 모두 남고, 그 주소를 다시 읽으면 같은 조건이다. 틀린 값은 기본값이다', () => {
    const params = toInquiryParams(chosen);
    expect(params).toEqual({
      tab: 'all',
      query: '샘플 헤어',
      sort: 'received_asc',
      from: '2026-12-01',
      to: '2026-12-31',
      category: 'bug',
      sender: 'owner',
      page: 2,
    });
    expect(read(inquiriesHref(params))).toEqual(params);
    for (const wrong of ['toString', 'nope', '']) {
      expect(
        toInquiryParams({
          tab: 'x',
          sort: 'x',
          from: 'x',
          to: 'x',
          category: wrong,
          sender: wrong,
          page: 'x',
        }),
      ).toEqual({
        tab: 'open',
        query: '',
        sort: 'received_asc',
        from: null,
        to: null,
        category: null,
        sender: null,
        page: 1,
      });
    }
  });

  it('탭을 바꾸면 검색어와 거르기는 남고 그 탭의 처음 정렬로 1쪽부터 본다. 거꾸로 고른 정렬은 옮겨 간 탭의 처음 정렬과 같다', () => {
    const params = toInquiryParams({ ...chosen, tab: 'open', sort: 'received_desc' });
    // 답변 대기에서 최근 것부터로 고른 정렬은 모두 탭에서도 최근 것부터다
    expect(read(inquiryTabHref(params, 'all'))).toEqual({ ...params, tab: 'all', page: 1 });
    const kept = toInquiryParams(chosen);
    expect(read(inquiryTabHref(kept, 'open'))).toEqual({ ...kept, tab: 'open', page: 1 });
    const first = toInquiryParams({ category: 'bug', page: '3' });
    expect(inquiryTabHref(first, 'all')).toBe('/admin/inquiries?tab=all&category=bug');
    expect(read(inquiryTabHref(first, 'all')).sort).toBe('received_desc');
  });

  it('[거르기 지우기]는 거르기 줄의 조건만 지우고, 검색하거나 거르기를 바꿀 때는 탭과 정렬을 같이 보낸다', () => {
    const params = toInquiryParams(chosen);
    const cleared = { ...params, from: null, to: null, category: null, sender: null, page: 1 };
    expect(read(clearedInquiriesHref(params))).toEqual(cleared);
    expect(keptInquiryValues(params)).toEqual({ tab: 'all', sort: 'received_asc' });
    expect(keptInquiryValues(toInquiryParams({}))).toEqual({});
    expect(hasInquiryFilter(cleared)).toBe(false);
    for (const name of ['from', 'to', 'category', 'sender'] as const) {
      expect(hasInquiryFilter(toInquiryParams({ [name]: chosen[name] })), name).toBe(true);
    }
  });
});

describe('한 주의 유형별 문의 수 (#703)', () => {
  it('많은 유형부터 적고, 수가 같으면 유형 목록의 순서다. 0건인 유형은 적지 않는다', () => {
    expect(
      weeklyCountText([
        { category: 'feedback', count: 1 },
        { category: 'bug', count: 1_200 },
        { category: 'listing', count: 0 },
        { category: 'booking_payment', count: 1 },
      ]),
    ).toBe(
      `1,202건 (${INQUIRY_CATEGORY_LABELS.bug} 1,200, ${INQUIRY_CATEGORY_LABELS.booking_payment} 1, ${INQUIRY_CATEGORY_LABELS.feedback} 1)`,
    );
  });

  it('받은 문의가 없으면 0건', () => {
    expect(weeklyCountText([])).toBe('0건');
    expect(weeklyCountText([{ category: 'bug', count: 0 }])).toBe('0건');
  });
});

// 운영자 문의 화면(A-116)의 탭·주소·보낸 사람 이름표

import { describe, expect, it } from 'vitest';

import {
  inquiriesHref,
  inquiryHref,
  senderHref,
  senderKindLabel,
  senderLabel,
  toInquiryTab,
} from './format';

describe('운영자 문의 화면 주소와 이름표', () => {
  it('탭은 답변 대기가 기본이고, 기본값(답변 대기·1쪽)은 주소에서 뺀다', () => {
    expect(toInquiryTab(undefined)).toBe('open');
    expect(toInquiryTab('x')).toBe('open');
    expect(toInquiryTab('all')).toBe('all');
    expect(inquiriesHref()).toBe('/admin/inquiries');
    expect(inquiriesHref({ tab: 'open', page: 1 })).toBe('/admin/inquiries');
    expect(inquiriesHref({ tab: 'all', page: 3 })).toBe('/admin/inquiries?tab=all&page=3');
    expect(inquiriesHref({ tab: 'all', query: 'a b', page: 3 })).toBe(
      '/admin/inquiries?tab=all&q=a+b&page=3',
    );
    expect(inquiriesHref({ query: '' })).toBe('/admin/inquiries');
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
});

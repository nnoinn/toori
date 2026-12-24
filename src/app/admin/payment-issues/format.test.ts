// 운영자 결제·환불 확인 화면(#373 ①)의 주소. 세 목록의 쪽을 따로 넘긴다(#1010).

import { describe, expect, it } from 'vitest';

import { PAYMENT_ISSUE_ANCHORS, PAYMENT_ISSUE_LISTS, paymentIssuesHref } from './format';

describe('paymentIssuesHref', () => {
  it('세 목록의 쪽을 따로 적고, 1쪽은 적지 않는다', () => {
    expect(paymentIssuesHref({ orders: 1, cancels: 1, reviews: 1 })).toBe('/admin/payment-issues');
    expect(paymentIssuesHref({ orders: 2, cancels: 1, reviews: 1 })).toBe(
      '/admin/payment-issues?ordersPage=2',
    );
    expect(paymentIssuesHref({ orders: 2, cancels: 3, reviews: 4 })).toBe(
      '/admin/payment-issues?ordersPage=2&cancelsPage=3&reviewsPage=4',
    );
  });

  it('목록마다 화면 안의 자리가 다르다', () => {
    const anchors = PAYMENT_ISSUE_LISTS.map((list) => PAYMENT_ISSUE_ANCHORS[list]);
    expect(new Set(anchors).size).toBe(PAYMENT_ISSUE_LISTS.length);
  });
});

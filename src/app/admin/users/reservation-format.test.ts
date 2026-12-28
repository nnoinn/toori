// 운영자 고객 상세의 '예약' 칸 주소(A-102, #1023 운-1). 예약을 쪽으로 읽는 것은 reservation-queries.db.test.ts가 본다.

import { expect, it } from 'vitest';

import { customerReservationsHref } from './reservation-format';

it('예약 쪽 번호는 고객 상세의 예약 칸을 열고, 1쪽은 주소에 적지 않는다', () => {
  expect(customerReservationsHref('c-1', 1)).toBe('/admin/users/customers/c-1#reservations');
  expect(customerReservationsHref('c-1', 3)).toBe('/admin/users/customers/c-1?page=3#reservations');
});

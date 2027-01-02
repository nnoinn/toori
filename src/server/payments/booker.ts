// 예약자 이름·연락처를 읽는 칸 (#1248, 0050). 서버에서만 쓴다.
// 손님이 결제를 시작할 때 적은 예약자는 주문(orders)에 있다. 비어 있으면 그 칸을 채우기 전에 만든 주문이라 계정의 값을 보여 준다.
// 예약자를 보여 주는 조회(원장님·고객·운영자 예약 화면)는 customers.name·phone 대신 이 둘을 쓴다.
// orders와 customers를 둘 다 join한 조회에서만 쓴다. 이의제기를 신청한 사람이나 결제한 사람처럼 계정을 보여 줄 때는 쓰지 않는다.

import 'server-only';

import { sql } from 'drizzle-orm';

import { customers, orders } from '@/db/schema';

/** 그 예약의 예약자 이름 */
export const orderBookerName = sql<string>`coalesce(${orders.bookerName}, ${customers.name})`;

/** 그 예약의 예약자 연락처. 예약자를 남긴 주문이면 계정의 번호를 섞지 않는다(이름과 번호가 다른 사람 것이 되지 않게) */
export const orderBookerPhone = sql<
  string | null
>`case when ${orders.bookerName} is null then ${customers.phone} else ${orders.bookerPhone} end`;

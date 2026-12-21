// 이미 준 쿠폰의 기한을 그날 끝(한국 시간 23:59:59)까지 늘리는 마이그레이션(12/19 회의, #931)을
// 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다. 바로 앞까지만 적용한 DB에 예전 쿠폰을 넣고, 적용한 뒤의 기한을 본다.
// 그때의 표에 넣어야 해서 Drizzle 스키마 대신 SQL을 쓴다

import { randomUUID } from 'node:crypto';

import type postgres from 'postgres';
import { expect, it } from 'vitest';

import { couponExpiresAt } from '@/server/policy/owner-fault';

import { withMigrationDb } from '../../tests/db/prepare-db';
import { describeDb } from '../../tests/db/test-db';

const MIGRATION = '0042_coupon_expiry_day_end';
const DAY_MS = 24 * 60 * 60 * 1000;

const kst = (text: string) => new Date(`${text}+09:00`);
/** 예전 방식의 기한: 받은 시각부터 딱 90일 */
const oldExpiry = (issuedAt: Date) => new Date(issuedAt.getTime() + 90 * DAY_MS);

async function addCustomer(sql: postgres.Sql) {
  const [userId, customerId] = [randomUUID(), randomUUID()];
  await sql`insert into auth.users (id) values (${userId})`;
  await sql`insert into profiles (id) values (${userId})`;
  await sql`
    insert into customers (id, user_id, name, nickname)
    values (${customerId}, ${userId}, '테스트 고객', '테스트 고객')`;
  return customerId;
}

async function addCoupon(
  sql: postgres.Sql,
  customerId: string,
  coupon: { issuedAt: Date; expiresAt: Date; usedAt?: Date; forfeitedAt?: Date },
) {
  const id = randomUUID();
  await sql.begin(async (tx) => {
    // 쓴 주문은 이 테스트에서 보지 않으므로 주문 줄 없이 번호만 넣는다(외래 키 확인을 이 저장에서만 끈다)
    if (coupon.usedAt) await tx`set local session_replication_role = replica`;
    await tx`
      insert into coupons (
        id, customer_id, amount, reason, issued_at, expires_at, used_order_id, used_at, forfeited_at
      ) values (
        ${id}, ${customerId}, 3000, 'owner_fault_compensation', ${coupon.issuedAt}, ${coupon.expiresAt},
        ${coupon.usedAt ? randomUUID() : null}, ${coupon.usedAt ?? null}, ${coupon.forfeitedAt ?? null}
      )`;
  });
  return id;
}

async function expiryOf(sql: postgres.Sql, id: string): Promise<Date> {
  const [row] = await sql`select expires_at from coupons where id = ${id}`;
  return row.expires_at;
}

describeDb('이미 준 쿠폰 기한을 그날 끝까지 늘리기 (#931, 실제 DB)', () => {
  it('날짜는 그대로 두고 한국 시간 23:59:59로 늘려서 새로 주는 쿠폰과 기한이 같아진다', async () => {
    await withMigrationDb(MIGRATION, async (sql, applyIt) => {
      const customerId = await addCustomer(sql);
      const issued = [
        kst('2026-12-01T14:30:15.123'),
        // 한국 날짜와 UTC 날짜가 다른 시각(오전 9시 전)과 날짜가 바뀌는 자정
        kst('2026-12-02T03:00:00'),
        kst('2026-12-03T00:00:00'),
      ];
      const ids = [];
      for (const issuedAt of issued) {
        ids.push(await addCoupon(sql, customerId, { issuedAt, expiresAt: oldExpiry(issuedAt) }));
      }

      await applyIt();

      for (const [index, id] of ids.entries()) {
        expect(await expiryOf(sql, id)).toEqual(couponExpiresAt(issued[index]));
      }
      expect(await expiryOf(sql, ids[0])).toEqual(kst('2027-03-01T23:59:59'));
    });
  });

  it('이미 그날 끝이거나 더 늦은 쿠폰은 그대로여서 기한이 줄어드는 쿠폰은 없다', async () => {
    await withMigrationDb(MIGRATION, async (sql, applyIt) => {
      const customerId = await addCustomer(sql);
      const issuedAt = kst('2026-12-20T10:00:00');
      const dayEnd = kst('2027-03-20T23:59:59');
      const later = kst('2027-03-20T23:59:59.500');
      const already = await addCoupon(sql, customerId, { issuedAt, expiresAt: dayEnd });
      const halfSecond = await addCoupon(sql, customerId, { issuedAt, expiresAt: later });

      await applyIt();

      expect(await expiryOf(sql, already)).toEqual(dayEnd);
      expect(await expiryOf(sql, halfSecond)).toEqual(later);
    });
  });

  it('쓴 쿠폰도 늘리고(원장님 사정 취소면 그 기한으로 돌려준다), 지난 날짜의 쿠폰은 되살아나지 않는다', async () => {
    await withMigrationDb(MIGRATION, async (sql, applyIt) => {
      const customerId = await addCustomer(sql);
      const issuedAt = kst('2026-12-01T10:00:00');
      const usedAt = kst('2026-12-05T10:00:00');
      const used = await addCoupon(sql, customerId, {
        issuedAt,
        expiresAt: oldExpiry(issuedAt),
        usedAt,
      });
      const past = await addCoupon(sql, customerId, {
        issuedAt: kst('2026-06-01T10:00:00'),
        expiresAt: kst('2026-08-30T10:00:00'),
      });
      const forfeitedAt = kst('2026-12-10T10:00:00');
      const forfeited = await addCoupon(sql, customerId, {
        issuedAt,
        expiresAt: oldExpiry(issuedAt),
        forfeitedAt,
      });

      await applyIt();

      expect(await expiryOf(sql, used)).toEqual(kst('2027-03-01T23:59:59'));
      expect(await expiryOf(sql, past)).toEqual(kst('2026-08-30T23:59:59'));
      const [row] = await sql`
        select used_order_id is not null as has_order, used_at from coupons where id = ${used}`;
      expect(row).toEqual({ has_order: true, used_at: usedAt });
      const [gone] = await sql`select forfeited_at from coupons where id = ${forfeited}`;
      expect(gone.forfeited_at).toEqual(forfeitedAt);
    });
  });
});

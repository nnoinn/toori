// 샵의 수수료 등급 기록과 예약에 남기는 등급·수수료율(X-210, 마이그레이션 0049, #1202)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 파트너는 끝나는 날이 없고, 우수는 끝나는 날과 준 운영자가 있다. 일반은 이 표에 적지 않는다
// - 한 샵에 같은 때 살아 있는 등급은 하나다. 이어지는 기간과, 거둔 뒤의 같은 기간은 된다
// - 준 기록은 지우거나 고칠 수 없고 한 번 거두기만 한다. 샵을 지울 때만 같이 지워진다
// - 예약의 등급과 비율은 같이 있거나 같이 비고, 비율은 0~100이다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { designers, menus, reservations, shopFeeGrades, shops } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

const at = (date: string) => new Date(`${date}T00:00:00+09:00`);
const OCT = at('2027-10-01');
const JAN = at('2028-01-01');
const APR = at('2028-04-01');

type NewGrade = Partial<typeof shopFeeGrades.$inferInsert>;

/** savepoint 안에서 돌려 막혔으면 오류 문구, 통과했으면 null. 바깥 트랜잭션은 계속 쓸 수 있다 */
async function blockedMessage(tx: TestTx, run: (t: TestTx) => Promise<unknown>) {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
    return null;
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return String((cause as { message?: string }).message ?? cause);
  }
}

/** 운영자가 준 우수(10월~12월). 막혔으면 제약 이름, 들어갔으면 undefined */
function giveExcellent(tx: TestTx, shopId: string, adminId: string, values: NewGrade = {}) {
  return violatedConstraint(tx, (t) =>
    t.insert(shopFeeGrades).values({
      shopId,
      grade: 'excellent',
      startsAt: OCT,
      endsAt: JAN,
      reason: '가을 이벤트',
      grantedBy: adminId,
      ...values,
    }),
  );
}

/** 저절로 준 파트너(끝나는 날·사유·운영자 없음) */
function givePartner(tx: TestTx, shopId: string, values: NewGrade = {}) {
  return violatedConstraint(tx, (t) =>
    t.insert(shopFeeGrades).values({ shopId, grade: 'partner', startsAt: OCT, ...values }),
  );
}

const newShop = async (tx: TestTx) => (await createTestShop(tx, { status: 'approved' })).shopId;

describeDb('수수료 등급 기록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('등급마다 있어야 하는 칸을 DB가 지킨다: 파트너는 끝나는 날이 없고, 우수는 끝나는 날과 준 운영자가 있다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const shopId = await newShop(tx);

      // 일반은 기록이 없는 것이라 적지 않는다
      expect(await givePartner(tx, shopId, { grade: 'standard' })).toBe(
        'shop_fee_grades_grade_check',
      );
      expect(await givePartner(tx, shopId, { endsAt: JAN })).toBe('shop_fee_grades_partner_check');
      expect(await giveExcellent(tx, shopId, adminId, { endsAt: null })).toBe(
        'shop_fee_grades_excellent_check',
      );
      expect(await giveExcellent(tx, shopId, adminId, { grantedBy: null, reason: null })).toBe(
        'shop_fee_grades_excellent_check',
      );
      // 끝나는 때는 시작보다 늦다
      for (const endsAt of [OCT, at('2027-09-30')]) {
        expect(await giveExcellent(tx, shopId, adminId, { endsAt })).toBe(
          'shop_fee_grades_ends_at_check',
        );
      }
      // 준 사유와 준 운영자는 같이 있거나 같이 빈다
      expect(await givePartner(tx, shopId, { reason: '입점 승인이 늦어짐' })).toBe(
        'shop_fee_grades_granted_check',
      );
      expect(await givePartner(tx, shopId, { grantedBy: adminId })).toBe(
        'shop_fee_grades_granted_check',
      );
      // 거둔 시각과 사유는 같이 있고, 거둔 운영자만 적을 수는 없다
      for (const revoked of [
        { revokedAt: JAN },
        { revokeReason: '허위 매물' },
        { revokedBy: adminId },
      ]) {
        expect(await givePartner(tx, shopId, revoked), JSON.stringify(revoked)).toBe(
          'shop_fee_grades_revoked_check',
        );
      }

      // 저절로 준 파트너, 운영자가 준 파트너, 우수는 모두 된다
      expect(await givePartner(tx, shopId)).toBeUndefined();
      expect(
        await givePartner(tx, await newShop(tx), {
          reason: '입점 승인이 늦어짐',
          grantedBy: adminId,
        }),
      ).toBeUndefined();
      expect(await giveExcellent(tx, await newShop(tx), adminId)).toBeUndefined();
    });
  });

  it('한 샵에 같은 때 살아 있는 등급은 하나다. 이어지는 기간, 다른 샵, 거둔 뒤의 같은 기간은 된다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const shopId = await newShop(tx);
      const overlap = 'shop_fee_grades_no_overlap';

      expect(await giveExcellent(tx, shopId, adminId)).toBeUndefined();
      // 같은 기간, 하루만 겹치는 기간, 다른 등급도 겹치면 막는다
      expect(await giveExcellent(tx, shopId, adminId)).toBe(overlap);
      expect(
        await giveExcellent(tx, shopId, adminId, { startsAt: at('2027-12-31'), endsAt: APR }),
      ).toBe(overlap);
      expect(await givePartner(tx, shopId, { startsAt: at('2027-12-31') })).toBe(overlap);
      expect(await givePartner(tx, shopId, { startsAt: at('2027-09-01') })).toBe(overlap);

      // 앞 기간이 끝나는 때부터 시작하면 미리 이어서 줄 수 있다
      expect(
        await giveExcellent(tx, shopId, adminId, { startsAt: JAN, endsAt: APR }),
      ).toBeUndefined();
      // 끝나는 날이 없는 파트너 뒤에는 아무것도 줄 수 없다
      expect(await givePartner(tx, shopId, { startsAt: APR })).toBeUndefined();
      expect(
        await giveExcellent(tx, shopId, adminId, {
          startsAt: at('2035-01-01'),
          endsAt: at('2035-04-01'),
        }),
      ).toBe(overlap);

      // 다른 샵과는 상관없다
      expect(await giveExcellent(tx, await newShop(tx), adminId)).toBeUndefined();

      // 거둔 기록은 겹쳐도 된다
      await tx
        .update(shopFeeGrades)
        .set({ revokedAt: new Date(), revokedBy: adminId, revokeReason: '허위 매물' })
        .where(eq(shopFeeGrades.shopId, shopId));
      expect(await giveExcellent(tx, shopId, adminId)).toBeUndefined();
      expect(await giveExcellent(tx, shopId, adminId)).toBe(overlap);
    });
  });

  it('준 기록은 지우거나 고칠 수 없고 한 번 거두기만 한다. 샵을 지울 때만 같이 지워진다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const shopId = await newShop(tx);
      const otherShopId = await newShop(tx);
      expect(await giveExcellent(tx, shopId, adminId)).toBeUndefined();
      const ofShop = eq(shopFeeGrades.shopId, shopId);
      const change = (values: NewGrade) =>
        blockedMessage(tx, (t) => t.update(shopFeeGrades).set(values).where(ofShop));
      const revoked = { revokedAt: new Date(), revokedBy: adminId, revokeReason: '허위 매물' };

      // 준 내용은 그것만 고쳐도, 거두면서 같이 고쳐도 막는다
      const changes: NewGrade[] = [
        { shopId: otherShopId },
        { startsAt: at('2027-09-01') },
        { endsAt: APR },
        { reason: '다른 사유' },
        { grantedBy: await createTestUser(tx) },
        { createdAt: OCT },
        { grade: 'partner', endsAt: null },
      ];
      const onlyRevoke = '수수료 등급 기록은 거두기만 할 수 있어요';
      for (const values of changes) {
        expect(await change(values), JSON.stringify(values)).toContain(onlyRevoke);
        expect(await change({ ...revoked, ...values }), JSON.stringify(values)).toContain(
          onlyRevoke,
        );
      }
      const remove = () => blockedMessage(tx, (t) => t.delete(shopFeeGrades).where(ofShop));
      expect(await remove()).toContain('수수료 등급 기록은 지울 수 없어요');

      // 거두는 것은 한 번만. 거둔 뒤에는 되돌리거나 사유를 바꾸거나 지울 수 없다
      expect(await change(revoked)).toBeNull();
      const closed = '거둔 수수료 등급 기록은 고칠 수 없어요';
      expect(await change({ revokeReason: '다른 사유' })).toContain(closed);
      expect(await change({ revokedAt: null, revokedBy: null, revokeReason: null })).toContain(
        closed,
      );
      expect(await remove()).toContain('수수료 등급 기록은 지울 수 없어요');
      expect(await tx.select().from(shopFeeGrades).where(ofShop)).toMatchObject([
        { grade: 'excellent', startsAt: OCT, endsAt: JAN, reason: '가을 이벤트', ...revoked },
      ]);

      // 저절로 거둔 것은 운영자가 비어 있다
      expect(await givePartner(tx, otherShopId)).toBeUndefined();
      await tx
        .update(shopFeeGrades)
        .set({ revokedAt: new Date(), revokeReason: '저절로 바뀜' })
        .where(eq(shopFeeGrades.shopId, otherShopId));

      // 시드·테스트 정리처럼 샵을 지우면 같이 지워진다
      await tx.delete(menus).where(eq(menus.shopId, shopId));
      await tx.delete(designers).where(eq(designers.shopId, shopId));
      await tx.delete(shops).where(eq(shops.id, shopId));
      expect(await tx.select().from(shopFeeGrades).where(ofShop)).toEqual([]);
    });
  });

  it('예약의 등급과 수수료율은 처음에 비어 있고, 같이 있거나 같이 빈다. 비율은 0~100이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const customer = await createTestCustomer(tx);
      await createTestReservation(tx, shop, customer.customerId, '10:00', '11:00', 'confirmed');
      const ofCustomer = eq(reservations.customerId, customer.customerId);
      const save = (feeGrade: string | null, platformFeeRate: number | null) =>
        violatedConstraint(tx, (t) =>
          t.update(reservations).set({ feeGrade, platformFeeRate }).where(ofCustomer),
        );
      expect(await tx.select().from(reservations).where(ofCustomer)).toMatchObject([
        { feeGrade: null, platformFeeRate: null },
      ]);

      expect(await save('partner', null)).toBe('reservations_fee_check');
      expect(await save(null, 0)).toBe('reservations_fee_check');
      expect(await save('gold', 0)).toBe('reservations_fee_grade_check');
      expect(await save('standard', -1)).toBe('reservations_platform_fee_rate_check');
      expect(await save('standard', 101)).toBe('reservations_platform_fee_rate_check');

      for (const [grade, rate] of [
        ['partner', 0],
        ['standard', 10],
        ['excellent', 0],
        ['standard', 100],
        [null, null],
      ] as const) {
        expect(await save(grade, rate), `${grade} ${rate}`).toBeUndefined();
        expect(await tx.select().from(reservations).where(ofCustomer)).toMatchObject([
          { feeGrade: grade, platformFeeRate: rate },
        ]);
      }
    });
  });
});

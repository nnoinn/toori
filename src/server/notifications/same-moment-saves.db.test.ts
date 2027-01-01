// 두 탭에서 같은 순간에 관심 동네나 선택 동의를 바꿀 때(#1127)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 화면이 부르는 서버 함수를 그대로 부르고 로그인만 가짜로 바꾼다. 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서,
// 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { customers, interestAreas, profiles, termsAgreements } from '@/db/schema';
import { REGIONS } from '@/features/map/regions';
import { fail, ok } from '@/lib/result';
import { AUTH_ERRORS } from '@/server/auth';
import { setOptionalConsent } from '@/server/auth/customer-account';
import { INTEREST_AREA_MAX } from '@/server/policy/notifications';

import { createTestCustomer } from '../../../tests/db/fixtures';
import {
  type CommittedDb,
  connectCommittedDb,
  describeDb,
  type TestTx,
} from '../../../tests/db/test-db';
import { NOTIFICATION_ERRORS } from './errors';
import { changeInterestArea, setInterestAreas } from './interest-areas';

const state = vi.hoisted(() => ({
  db: null as unknown,
  account: { userId: '', customerId: '' },
  /** 저장한 뒤 커밋하기 전에 한 번 기다리는 일 */
  beforeCommit: null as (() => Promise<void>) | null,
}));

/** 서버 함수가 쓰는 DB. 앞 탭의 트랜잭션을 잠깐 열어 두려고 커밋 앞에 끼어든다 */
function transaction<T>(run: (tx: TestTx) => Promise<T>): Promise<T> {
  return (state.db as CommittedDb).transaction(async (tx) => {
    const result = await run(tx);
    const wait = state.beforeCommit;
    state.beforeCommit = null;
    await wait?.();
    return result;
  });
}
vi.mock('@/db', () => ({ getDb: () => ({ transaction }) }));
vi.mock('@/server/auth/require', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/auth/require')>()),
  requireCustomer: async () => ({ ok: true, data: state.account }),
}));

const REPEAT = 5;
const SANGNOK = '41271';
const DANWON = '41273';
const CODES = REGIONS.map((region) => region.code);
const NO_ACCOUNT = fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);

describeDb('두 탭에서 같은 순간에 저장할 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    db = connectCommittedDb({ lock_timeout: 3000 });
    state.db = db;
    state.account = await db.transaction((tx) => createTestCustomer(tx));
  });

  beforeEach(async () => {
    const { userId, customerId } = state.account;
    state.beforeCommit = null;
    await db.delete(interestAreas).where(eq(interestAreas.customerId, customerId));
    await db.delete(termsAgreements).where(eq(termsAgreements.userId, userId));
    await db.update(customers).set({ withdrawnAt: null }).where(eq(customers.id, customerId));
  });

  afterAll(async () => {
    if (!db) return;
    const { userId, customerId } = state.account;
    if (userId) {
      await db.transaction(async (tx) => {
        await tx.delete(interestAreas).where(eq(interestAreas.customerId, customerId));
        await tx.delete(termsAgreements).where(eq(termsAgreements.userId, userId));
        await tx.delete(customers).where(eq(customers.id, customerId));
        await tx.delete(profiles).where(eq(profiles.id, userId));
        await tx.delete(authUsers).where(eq(authUsers.id, userId));
      });
    }
    await db.$client.end();
  });

  const areas = async () =>
    (
      await db
        .select({ code: interestAreas.sigunguCode })
        .from(interestAreas)
        .where(eq(interestAreas.customerId, state.account.customerId))
    )
      .map((row) => row.code)
      .sort();

  const consentRows = () =>
    db
      .select({ agreedAt: termsAgreements.agreedAt, withdrawnAt: termsAgreements.withdrawnAt })
      .from(termsAgreements)
      .where(eq(termsAgreements.userId, state.account.userId));

  /** 앞 탭이 저장하고 0.3초 동안 트랜잭션을 열어 둔 사이에 뒤 탭이 누른다(뒤 탭이 기다리는 경우를 꼭 만든다) */
  async function whileFirstIsOpen<A, B>(first: () => Promise<A>, second: () => Promise<B>) {
    let written!: () => void;
    const firstWritten = new Promise<void>((resolve) => (written = resolve));
    state.beforeCommit = async () => {
      written();
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    const slow = first();
    await Promise.race([firstWritten, slow]);
    return Promise.all([slow, second()]);
  }

  /** 다른 탭에서 탈퇴하는 중 */
  const withdraw = () =>
    transaction((tx) =>
      tx
        .update(customers)
        .set({ withdrawnAt: new Date('2026-12-28T03:00:00Z') })
        .where(eq(customers.id, state.account.customerId)),
    );

  it('서로 다른 동네를 같은 순간에 더하면 둘 다 남는다', async () => {
    for (let i = 0; i < REPEAT; i++) {
      await setInterestAreas([]);
      await Promise.all([changeInterestArea(SANGNOK, true), changeInterestArea(DANWON, true)]);
      expect(await areas()).toEqual([SANGNOK, DANWON]);
    }
  });

  it('한 탭이 빼는 중에 다른 탭이 더하면 뺀 동네가 다시 살아나지 않는다', async () => {
    await setInterestAreas([SANGNOK]);
    const [removed, added] = await whileFirstIsOpen(
      () => changeInterestArea(SANGNOK, false),
      () => changeInterestArea(DANWON, true),
    );
    expect(removed).toEqual(ok({ sigunguCodes: [] }));
    expect(added).toEqual(ok({ sigunguCodes: [DANWON] }));
    expect(await areas()).toEqual([DANWON]);
  });

  it('50곳까지 한 곳 남았을 때 두 탭이 같은 순간에 더하면 한 곳만 더해진다', async () => {
    const almostFull = CODES.slice(0, INTEREST_AREA_MAX - 1);
    await setInterestAreas(almostFull);
    const [first, second] = await whileFirstIsOpen(
      () => changeInterestArea(CODES[INTEREST_AREA_MAX - 1], true),
      () => changeInterestArea(CODES[INTEREST_AREA_MAX], true),
    );
    expect(first.ok).toBe(true);
    expect(second).toEqual(fail('TOO_MANY_AREAS', NOTIFICATION_ERRORS.TOO_MANY_AREAS));
    expect(await areas()).toHaveLength(INTEREST_AREA_MAX);
  });

  it('두 탭이 고른 목록을 같은 순간에 저장하면 섞이지 않고 뒤에 저장한 목록이 남는다', async () => {
    await whileFirstIsOpen(
      () => setInterestAreas(CODES.slice(0, INTEREST_AREA_MAX)),
      () => setInterestAreas([CODES[INTEREST_AREA_MAX]]),
    );
    expect(await areas()).toEqual([CODES[INTEREST_AREA_MAX]]);
  });

  it('같은 동의를 같은 순간에 켜면 동의 기록은 한 줄이고 두 탭이 같은 시각을 받는다', async () => {
    const [first, second] = await whileFirstIsOpen(
      () => setOptionalConsent('interest_alert', true),
      () => setOptionalConsent('interest_alert', true),
    );
    const rows = await consentRows();
    expect(rows).toHaveLength(1);
    expect(first).toEqual(ok({ agreed: true, agreedAt: rows[0].agreedAt, withdrawnAt: null }));
    expect(second).toEqual(first);
  });

  it('한 탭이 동의를 켜는 중에 다른 탭이 끄면 켠 기록에 철회 시각이 남는다', async () => {
    const [, off] = await whileFirstIsOpen(
      () => setOptionalConsent('interest_alert', true),
      () => setOptionalConsent('interest_alert', false),
    );
    expect(off).toMatchObject({ ok: true, data: { agreed: false, agreedAt: null } });
    const rows = await consentRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].withdrawnAt).toBeInstanceOf(Date);
  });

  it('다른 탭에서 탈퇴하는 중에 누르면 기다렸다가 아무것도 저장하지 않는다', async () => {
    const saves: (() => Promise<unknown>)[] = [
      () => changeInterestArea(SANGNOK, true),
      () => setInterestAreas([SANGNOK]),
      () => setOptionalConsent('interest_alert', true),
    ];
    for (const save of saves) {
      await db
        .update(customers)
        .set({ withdrawnAt: null })
        .where(eq(customers.id, state.account.customerId));
      const [, saved] = await whileFirstIsOpen(withdraw, save);
      expect(saved).toEqual(NO_ACCOUNT);
    }
    expect(await areas()).toEqual([]);
    expect(await consentRows()).toEqual([]);
  });
});

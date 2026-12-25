// 지금 들어온 사람 확인. 로그인 세션이 없으면 DB를 보지 않고 null인지, 프로필 이름을 맞게 읽는지(DB 없이),
// loadAccount·ensureProfile이 DB에서 계정·샵을 맞게 읽고 쓰는지(실제 DB, TEST_DATABASE_URL이 있을 때만) 확인한다.

import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { eq, inArray } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { customers, designers, owners, profiles, shopMembers, shops } from '@/db/schema';

import { createTestCustomer, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  checkCurrentAccount,
  ensureProfile,
  getCheckedAccount,
  getCurrentAccount,
  getSessionUser,
  loadAccount,
} from './current-account';

const db = vi.hoisted(() => ({ getDb: vi.fn() }));
const session = vi.hoisted(() => ({
  claims: null as Record<string, unknown> | null,
  /** 로그인 서버가 답하지 않는다 */
  down: false,
  /** proxy가 이미 확인하지 못했다고 알렸다 */
  hinted: false,
  checks: 0,
}));
vi.mock('@/db', () => db);
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(session.hinted ? { 'x-login-unchecked': '1' } : {}),
}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/server/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getClaims: async () => {
        session.checks += 1;
        return session.down
          ? { data: null, error: new AuthRetryableFetchError('down', 503) }
          : { data: session.claims ? { claims: session.claims } : null, error: null };
      },
    },
  }),
}));

beforeEach(() => {
  session.claims = null;
  session.down = false;
  session.hinted = false;
  session.checks = 0;
});

describe('getCurrentAccount', () => {
  it('로그인 세션이 없으면 null이고 DB는 보지 않는다', async () => {
    expect(await getCurrentAccount()).toBeNull();
    expect(db.getDb).not.toHaveBeenCalled();
  });
});

describe('로그인 서버가 답하지 않을 때 (AUTH-26)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('누구나 보는 화면은 로그인하지 않은 것처럼(null), 로그인이 필요한 화면은 오류로 끝난다', async () => {
    session.down = true;
    expect(await checkCurrentAccount()).toEqual({ account: null, unchecked: true });
    expect(await getCurrentAccount()).toBeNull();
    await expect(getCheckedAccount()).rejects.toThrow('로그인 확인을 끝내지 못했어요');
    expect(db.getDb).not.toHaveBeenCalled();
  });

  it('proxy가 확인하지 못했다고 알렸으면 로그인 서버를 다시 기다리지 않는다', async () => {
    session.claims = { sub: 'user-1' };
    session.hinted = true;
    expect(await checkCurrentAccount()).toEqual({ account: null, unchecked: true });
    expect(session.checks).toBe(0);
  });

  it('로그인하지 않은 것은 확인 못 함이 아니다', async () => {
    expect(await checkCurrentAccount()).toEqual({ account: null, unchecked: false });
    expect(await getCheckedAccount()).toBeNull();
  });
});

describe('getSessionUser', () => {
  it('카카오·구글 프로필 이름(full_name, 없으면 name)을 앞뒤 공백 없이 읽는다', async () => {
    session.claims = { sub: 'user-1', user_metadata: { full_name: ' 김투리 ', name: '다른 이름' } };
    expect(await getSessionUser()).toEqual({ userId: 'user-1', name: '김투리' });

    session.claims = { sub: 'user-1', user_metadata: { full_name: '  ', name: '투리' } };
    expect(await getSessionUser()).toEqual({ userId: 'user-1', name: '투리' });
  });

  it('프로필 이름이 없으면 name은 null', async () => {
    session.claims = { sub: 'user-1' };
    expect(await getSessionUser()).toEqual({ userId: 'user-1', name: null });
  });
});

describeDb('loadAccount·ensureProfile (실제 DB)', () => {
  afterAll(closeTestDb);

  it('로그인 정보가 없으면 null', async () => {
    await withRollback(async (tx) => {
      expect(await loadAccount(tx, crypto.randomUUID(), 'customer')).toBeNull();
    });
  });

  it('고객 계정만 있으면 customerId만 채우고 고른 모드를 그대로 돌려준다', async () => {
    await withRollback(async (tx) => {
      const { userId, customerId } = await createTestCustomer(tx);
      expect(await loadAccount(tx, userId, 'owner')).toEqual({
        userId,
        email: `${userId}@test.invalid`,
        mode: 'owner',
        customerId,
        ownerId: null,
        shopId: null,
        shopRole: null,
        designer: null,
        isAdmin: false,
      });
    });
  });

  it('원장님이면 ownerId와 샵을 채우고, 같은 로그인 정보의 고객 계정도 같이 읽는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [customer] = await tx
        .insert(customers)
        .values({ userId: shop.createdBy, name: '같은 사람', nickname: '같은 사람' })
        .returning();
      const [owner] = await tx.select().from(owners).where(eq(owners.userId, shop.createdBy));

      const account = await loadAccount(tx, shop.createdBy, 'owner');
      expect(account).toMatchObject({
        customerId: customer.id,
        ownerId: owner.id,
        shopId: shop.shopId,
        shopRole: 'owner',
        designer: null,
      });
    });
  });

  it('탈퇴한 원장님 계정은 없는 것으로 본다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx
        .update(owners)
        .set({ withdrawnAt: new Date() })
        .where(eq(owners.userId, shop.createdBy));
      expect(await loadAccount(tx, shop.createdBy, 'owner')).toMatchObject({
        ownerId: null,
        shopId: null,
        shopRole: null,
      });
    });
  });

  describe('서브관리자(S-415, 연결 32)', () => {
    /** 샵 하나와, 그 샵에 초대로 들어온 계정. designer를 넘기면 그 이름의 디자이너에 연결한다 */
    async function addStaff(tx: TestTx, staff: { designer?: string; isManager?: boolean }) {
      const { shopId } = await createTestShop(tx);
      const [shop] = await tx.select().from(shops).where(eq(shops.id, shopId));
      const userId = await createTestUser(tx);
      const [owner] = await tx
        .insert(owners)
        .values({ userId, name: '테스트 서브관리자', phone: '000-0000-0000' })
        .returning();
      const [designer] = staff.designer
        ? await tx
            .insert(designers)
            .values({ shopId, name: staff.designer, sortOrder: 0 })
            .returning()
        : [];
      const [member] = await tx
        .insert(shopMembers)
        .values({
          shopId,
          ownerId: owner.id,
          role: 'staff',
          isManager: staff.isManager ?? false,
          designerId: designer?.id ?? null,
          invitedBy: shop.ownerId,
        })
        .returning();
      return { shopId, userId, ownerId: owner.id, memberId: member.id, designerId: designer?.id };
    }

    it('디자이너로 연결되면 그 샵과 디자이너를, 매니저만이면 디자이너 없이 읽는다', async () => {
      await withRollback(async (tx) => {
        const minji = await addStaff(tx, { designer: '민지' });
        expect(await loadAccount(tx, minji.userId, 'owner')).toMatchObject({
          ownerId: minji.ownerId,
          shopId: minji.shopId,
          shopRole: 'designer',
          designer: { id: minji.designerId, name: '민지' },
        });

        const desk = await addStaff(tx, { isManager: true });
        expect(await loadAccount(tx, desk.userId, 'owner')).toMatchObject({
          shopId: desk.shopId,
          shopRole: 'manager',
          designer: null,
        });
      });
    });

    it('원장님이 매니저를 켜고 끄면 다음에 읽을 때 바로 바뀐다(MEMBER-09)', async () => {
      await withRollback(async (tx) => {
        const minji = await addStaff(tx, { designer: '민지' });
        for (const [isManager, shopRole] of [
          [true, 'manager'],
          [false, 'designer'],
        ] as const) {
          await tx.update(shopMembers).set({ isManager }).where(eq(shopMembers.id, minji.memberId));
          expect(await loadAccount(tx, minji.userId, 'owner')).toMatchObject({
            shopRole,
            designer: { name: '민지' },
          });
        }
      });
    });

    it('연결이 끝나면 다음에 읽을 때 샵이 없는 원장님 쪽 계정이고, 다시 연결되면 새 연결만 읽는다(MEMBER-10·14)', async () => {
      await withRollback(async (tx) => {
        const minji = await addStaff(tx, { designer: '민지' });
        const [shop] = await tx.select().from(shops).where(eq(shops.id, minji.shopId));
        await tx
          .update(shopMembers)
          .set({
            // 들어온 시각(트랜잭션 시작)보다 늦게
            endedAt: new Date(Date.now() + 60_000),
            endReason: 'removed',
            endedBy: shop.ownerId,
          })
          .where(eq(shopMembers.id, minji.memberId));
        expect(await loadAccount(tx, minji.userId, 'owner')).toMatchObject({
          ownerId: minji.ownerId,
          shopId: null,
          shopRole: null,
          designer: null,
        });

        await tx.insert(shopMembers).values({
          shopId: minji.shopId,
          ownerId: minji.ownerId,
          role: 'staff',
          isManager: true,
          invitedBy: shop.ownerId,
        });
        expect(await loadAccount(tx, minji.userId, 'owner')).toMatchObject({
          shopId: minji.shopId,
          shopRole: 'manager',
          designer: null,
        });
      });
    });
  });

  it('관리자 표시를 읽는다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, userId));
      expect(await loadAccount(tx, userId, 'customer')).toMatchObject({ isAdmin: true });
    });
  });

  it('ensureProfile은 첫 로그인에만 profiles를 만들고, 다시 불러도 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      // createTestUser가 이미 profiles를 만들었다. 다른 이메일로 다시 불러도 바뀌지 않는다
      await ensureProfile(tx, userId, 'changed@test.invalid');
      const [row] = await tx.select().from(profiles).where(eq(profiles.id, userId));
      expect(row.email).toBe(`${userId}@test.invalid`);
    });
  });

  it('ensureProfile은 처음 만들 때 같은 사람 표시(이메일 HMAC)를 채운다. 같은 이메일이면 같은 값이다(#154)', async () => {
    await withRollback(async (tx) => {
      const first = crypto.randomUUID();
      const second = crypto.randomUUID();
      await tx.insert(authUsers).values([{ id: first }, { id: second }]);
      await ensureProfile(tx, first, 'Again@Test.invalid');
      await ensureProfile(tx, second, 'again@test.invalid');
      const rows = await tx
        .select({ id: profiles.id, identityHash: profiles.identityHash })
        .from(profiles)
        .where(inArray(profiles.id, [first, second]));
      expect(rows).toHaveLength(2);
      expect(rows[0].identityHash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].identityHash).toBe(rows[1].identityHash);
    });
  });
});

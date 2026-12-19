// 초대 링크를 동시에 받을 때(두 사람이 같은 링크, 한 사람이 두 번 누름)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(MEMBER-05, S-415).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, visit-concurrency.db.test.ts처럼 연결을 따로 열고 만든 데이터를 끝에 지운다.
// 다른 테스트와 섞이지 않게 샵을 다른 테스트(안산)에서 멀리(부산) 둔다.

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { authUsers } from 'drizzle-orm/supabase';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '@/db/schema';
import {
  designers,
  menus,
  owners,
  profiles,
  shopInvites,
  shopMembers,
  shops,
  termsAgreements,
} from '@/db/schema';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { assertLocalTestDb, describeDb } from '../../../tests/db/test-db';
import { acceptInviteInDb } from './accept-store';
import { insertShopInvite } from './invite-store';
import { newInviteToken } from './invite-token';

const NOW = new Date('2026-12-19T03:00:00Z');
const PERSON = { name: '동시 디자이너', phone: '010-0000-0000' };
const REPEAT = 5;

function connect() {
  const url = process.env.TEST_DATABASE_URL!;
  assertLocalTestDb(url);
  return drizzle(postgres(url, { max: 4, onnotice: () => {} }), { schema, casing: 'snake_case' });
}

describe.each(['none', 'no-link-locks', 'no-account-lock'])('변이 %s', (mutant) => {
  beforeEach(() => {
    (globalThis as { __mutant?: string }).__mutant = mutant;
  });
  afterEach(() => {
    (globalThis as { __mutant?: string }).__mutant = undefined;
  });
  describeDb('초대 링크 동시에 받기 (실제 DB, 연결 여러 개)', () => {
    let db: ReturnType<typeof connect>;
    let designerCount = 0;
    const made = { userIds: [] as string[], shops: [] as { shopId: string; ownerId: string }[] };

    beforeAll(async () => {
      db = connect();
      await db.transaction(async (tx) => {
        for (const name of ['[동시 테스트] 초대 샵 1', '[동시 테스트] 초대 샵 2']) {
          const shop = await createTestShop(tx, {
            status: 'approved',
            name,
            location: { lng: 129.0403, lat: 35.1151 },
            sido: '부산',
            sigungu: '동시테스트구',
          });
          const [row] = await tx
            .select({ ownerId: shops.ownerId })
            .from(shops)
            .where(eq(shops.id, shop.shopId));
          made.shops.push({ shopId: shop.shopId, ownerId: row.ownerId });
          made.userIds.push(shop.createdBy);
        }
      });
    });

    afterAll(async () => {
      if (!db) return;
      const shopIds = made.shops.map((shop) => shop.shopId);
      await db.transaction(async (tx) => {
        await tx.delete(menus).where(inArray(menus.shopId, shopIds));
        await tx.delete(designers).where(inArray(designers.shopId, shopIds));
        // 샵을 지우면 연결·초대 링크도 같이 지워진다
        await tx.delete(shops).where(inArray(shops.id, shopIds));
        await tx.delete(owners).where(inArray(owners.userId, made.userIds));
        await tx.delete(termsAgreements).where(inArray(termsAgreements.userId, made.userIds));
        await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
        await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
      });
      await db.$client.end();
    });

    /** 그 샵에 새 디자이너를 만들고 초대 링크를 만든다 */
    const inviteTo = (shop: { shopId: string; ownerId: string }) =>
      db.transaction(async (tx) => {
        // 한 샵에서 디자이너 이름은 겹칠 수 없다
        const designerId = await createTestDesigner(tx, shop.shopId, `동시 ${++designerCount}`);
        const { tokenHash } = newInviteToken();
        const saved = await insertShopInvite(tx, {
          shopId: shop.shopId,
          designerId,
          grantManager: false,
          createdBy: shop.ownerId,
          tokenHash,
          now: NOW,
        });
        if (!saved.ok) throw new Error(saved.error.code);
        return { tokenHash, designerId, inviteId: saved.data.inviteId };
      });

    /** 로그인만 한 사람(원장님 쪽 계정 없음) */
    const newUser = async () => {
      const userId = await db.transaction((tx) => createTestUser(tx));
      made.userIds.push(userId);
      return userId;
    };

    const accept = async (tokenHash: string, userId: string) => {
      const result = await db.transaction((tx) =>
        acceptInviteInDb(tx, { tokenHash, userId, newAccount: PERSON, now: NOW }),
      );
      return result.ok ? 'ok' : result.error.code;
    };

    const ownersOf = (userId: string) =>
      db.select({ id: owners.id }).from(owners).where(eq(owners.userId, userId));

    it('두 사람이 같은 링크를 동시에 받으면 한 명만 들어가고, 다른 한 명은 INVITE_CLOSED이고 계정도 생기지 않는다', async () => {
      for (let round = 0; round < REPEAT; round++) {
        const { tokenHash, designerId, inviteId } = await inviteTo(made.shops[0]);
        const users = [await newUser(), await newUser()];
        const results = await Promise.all(users.map((userId) => accept(tokenHash, userId)));
        expect([...results].sort()).toEqual(['INVITE_CLOSED', 'ok']);

        const winner = await ownersOf(users[results.indexOf('ok')]);
        expect(winner).toHaveLength(1);
        expect(await ownersOf(users[results.indexOf('INVITE_CLOSED')])).toEqual([]);
        expect(
          await db
            .select({ ownerId: shopMembers.ownerId })
            .from(shopMembers)
            .where(eq(shopMembers.designerId, designerId)),
        ).toEqual([{ ownerId: winner[0].id }]);
        const [used] = await db
          .select({ usedBy: shopInvites.usedBy })
          .from(shopInvites)
          .where(eq(shopInvites.id, inviteId));
        expect(used.usedBy).toBe(winner[0].id);
      }
    });

    it('한 사람이 버튼을 두 번 누르면 한 번만 들어가고, 다른 하나는 ALREADY_MEMBER다', async () => {
      for (let round = 0; round < REPEAT; round++) {
        const { tokenHash, designerId } = await inviteTo(made.shops[0]);
        const userId = await newUser();
        const results = await Promise.all([accept(tokenHash, userId), accept(tokenHash, userId)]);
        expect(results.sort()).toEqual(['ALREADY_MEMBER', 'ok']);
        expect(await ownersOf(userId)).toHaveLength(1);
        expect(
          await db
            .select({ id: shopMembers.id })
            .from(shopMembers)
            .where(eq(shopMembers.designerId, designerId)),
        ).toHaveLength(1);
        // 동의도 한 번만 남는다
        expect(
          await db.select().from(termsAgreements).where(eq(termsAgreements.userId, userId)),
        ).toHaveLength(2);
      }
    });

    it('한 사람이 두 샵의 링크를 동시에 받으면 한 샵에만 들어가고, 다른 링크는 그대로 남는다', async () => {
      // 처음 들어오는 사람과, 샵 없는 원장님 쪽 계정이 이미 있는 사람을 번갈아 본다(계정을 잠그는 자리가 다르다)
      for (let round = 0; round < REPEAT * 2; round++) {
        const invites = [await inviteTo(made.shops[0]), await inviteTo(made.shops[1])];
        const userId = await newUser();
        if (round % 2 === 1) await db.insert(owners).values({ userId, ...PERSON });
        const results = await Promise.all(invites.map((link) => accept(link.tokenHash, userId)));
        expect([...results].sort()).toEqual(['OTHER_SHOP_STAFF', 'ok']);

        const [owner, ...more] = await ownersOf(userId);
        expect(more).toEqual([]);
        const members = await db
          .select({ shopId: shopMembers.shopId })
          .from(shopMembers)
          .where(and(eq(shopMembers.ownerId, owner.id), isNull(shopMembers.endedAt)));
        expect(members).toEqual([{ shopId: made.shops[results.indexOf('ok')].shopId }]);
        const [left] = await db
          .select({ usedAt: shopInvites.usedAt })
          .from(shopInvites)
          .where(eq(shopInvites.id, invites[results.indexOf('OTHER_SHOP_STAFF')].inviteId));
        expect(left.usedAt).toBeNull();
      }
    });
  });
});

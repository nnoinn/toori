// 연결 끝내기가 다른 일과 겹칠 때(내보내기와 나가기, 디자이너 숨기기와 초대 받기)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(S-415).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, accept-concurrency.db.test.ts처럼 연결을 따로 열고 만든 데이터를 끝에 지운다.
// 다른 테스트와 섞이지 않게 샵을 다른 테스트(안산)에서 멀리(부산) 둔다.

import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { authUsers } from 'drizzle-orm/supabase';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it } from 'vitest';

import * as schema from '@/db/schema';
import { designers, menus, owners, profiles, shopMembers, shops } from '@/db/schema';
import { hideDesignerInDb } from '@/server/designers/hide-store';
import { lockShopRow } from '@/server/slots/same-time';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { assertLocalTestDb, describeDb } from '../../../tests/db/test-db';
import { acceptInviteInDb } from './accept-store';
import {
  checkManagerCanHide,
  endDesignerMemberInDb,
  leaveShopInDb,
  removeMemberInDb,
} from './end-store';
import { insertShopInvite } from './invite-store';
import { newInviteToken } from './invite-token';

const NOW = new Date('2026-12-20T03:00:00Z');
const REPEAT = 5;

function connect() {
  const url = process.env.TEST_DATABASE_URL!;
  assertLocalTestDb(url);
  return drizzle(postgres(url, { max: 4, onnotice: () => {} }), { schema, casing: 'snake_case' });
}

describeDb('연결 끝내기가 겹칠 때 (실제 DB, 연결 여러 개)', () => {
  let db: ReturnType<typeof connect>;
  let shop: { shopId: string; ownerId: string; userId: string };
  let designerCount = 0;
  const userIds: string[] = [];

  beforeAll(async () => {
    db = connect();
    shop = await db.transaction(async (tx) => {
      const made = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 내보내기 샵',
        location: { lng: 129.0403, lat: 35.1151 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const [row] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, made.shopId));
      userIds.push(made.createdBy);
      return { shopId: made.shopId, ownerId: row.ownerId, userId: made.createdBy };
    });
  });

  afterAll(async () => {
    if (!db) return;
    if (shop) {
      await db.transaction(async (tx) => {
        await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
        await tx.delete(designers).where(eq(designers.shopId, shop.shopId));
        // 샵을 지우면 연결·초대 링크도 같이 지워진다
        await tx.delete(shops).where(eq(shops.id, shop.shopId));
        await tx.delete(owners).where(inArray(owners.userId, userIds));
        await tx.delete(profiles).where(inArray(profiles.id, userIds));
        await tx.delete(authUsers).where(inArray(authUsers.id, userIds));
      });
    }
    await db.$client.end();
  });

  /** 그 샵의 새 디자이너, 그 디자이너의 초대 링크, 샵 없는 원장님 쪽 계정 */
  const inviteOne = () =>
    db.transaction(async (tx) => {
      const userId = await createTestUser(tx);
      userIds.push(userId);
      const [account] = await tx
        .insert(owners)
        .values({ userId, name: '동시 디자이너', phone: '000-0000-0000' })
        .returning({ id: owners.id });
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
      return { userId, ownerId: account.id, designerId, tokenHash };
    });
  type Invited = Awaited<ReturnType<typeof inviteOne>>;

  const accept = ({ tokenHash, userId }: Invited) =>
    db.transaction((tx) => acceptInviteInDb(tx, { tokenHash, userId, newAccount: null, now: NOW }));
  const membersOf = (designerId: string) =>
    db
      .select({ endReason: shopMembers.endReason, endedBy: shopMembers.endedBy })
      .from(shopMembers)
      .where(eq(shopMembers.designerId, designerId));
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;

  it('내보내기와 나가기를 동시에 하면 하나만 되고, 먼저 된 쪽의 이유가 남는다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const person = await inviteOne();
      const joined = await accept(person);
      if (!joined.ok) throw new Error(joined.error.code);
      const [removed, left] = await Promise.all([
        db.transaction((tx) =>
          removeMemberInDb(tx, {
            shopId: shop.shopId,
            memberId: joined.data.memberId,
            hideDesigner: false,
            listings: undefined,
            removedBy: { userId: shop.userId, ownerId: shop.ownerId },
            now: NOW,
          }),
        ),
        db.transaction((tx) =>
          leaveShopInDb(tx, { shopId: shop.shopId, ownerId: person.ownerId, now: NOW }),
        ),
      ]);
      const codes = [codeOf(removed), codeOf(left)];
      expect([
        ['ok', 'NO_SHOP'],
        ['MEMBER_NOT_FOUND', 'ok'],
      ]).toContainEqual(codes);
      expect(await membersOf(person.designerId)).toEqual([
        removed.ok
          ? { endReason: 'removed', endedBy: shop.ownerId }
          : { endReason: 'left', endedBy: person.ownerId },
      ]);
    }
  });

  it('디자이너 숨기기와 초대 받기가 겹쳐도 숨긴 디자이너에 끝나지 않은 연결이 남지 않는다', async () => {
    for (let round = 0; round < REPEAT * 2; round++) {
      const person = await inviteOne();
      const target = { shopId: shop.shopId, designerId: person.designerId };
      const hide = () =>
        db.transaction(async (tx) => {
          const hidden = await hideDesignerInDb(tx, {
            ...target,
            listings: 'close',
            hiddenBy: shop.userId,
            now: NOW,
          });
          if (!hidden.ok) throw new Error(hidden.error.code);
          return endDesignerMemberInDb(tx, { ...target, endedBy: shop.ownerId, now: NOW });
        });
      // 어느 쪽이 먼저여도 같아야 해서 번갈아 먼저 부른다
      const hideFirst = round % 2 === 1 ? hide() : null;
      const accepting = accept(person);
      const [result, endedMemberId] = await Promise.all([accepting, hideFirst ?? hide()]);

      if (result.ok) {
        // 먼저 들어왔으면 숨기면서 그 연결을 끝냈다
        expect(endedMemberId).toBe(result.data.memberId);
        expect(await membersOf(person.designerId)).toEqual([
          { endReason: 'removed', endedBy: shop.ownerId },
        ]);
      } else {
        expect(result.error.code).toBe('INVITE_CLOSED');
        expect(endedMemberId).toBeNull();
        expect(await membersOf(person.designerId)).toEqual([]);
      }
    }
  });

  it('매니저가 숨기는 사이 초대를 받아도 매니저가 연결을 끝내지 않는다. 먼저 들어왔으면 숨기기가 막히고, 먼저 숨겼으면 들어오지 못한다', async () => {
    for (let round = 0; round < REPEAT * 2; round++) {
      const person = await inviteOne();
      const target = { shopId: shop.shopId, designerId: person.designerId };
      // 서버 함수 hideDesigner가 매니저일 때 하는 순서 그대로: 샵 잠그기 → 확인 → 숨기기 → 연결 끝내기
      const hide = () =>
        db.transaction(async (tx) => {
          await lockShopRow(tx, shop.shopId);
          const allowed = await checkManagerCanHide(tx, target);
          if (!allowed.ok) return { code: allowed.error.code, endedMemberId: null };
          const hidden = await hideDesignerInDb(tx, {
            ...target,
            listings: 'close',
            hiddenBy: shop.userId,
            now: NOW,
          });
          const end = { ...target, endedBy: shop.ownerId, now: NOW };
          return { code: codeOf(hidden), endedMemberId: await endDesignerMemberInDb(tx, end) };
        });
      const hideFirst = round % 2 === 1 ? hide() : null;
      const accepting = accept(person);
      const [result, hidden] = await Promise.all([accepting, hideFirst ?? hide()]);

      expect([
        ['ok', 'OWNER_ONLY'],
        ['INVITE_CLOSED', 'ok'],
      ]).toContainEqual([codeOf(result), hidden.code]);
      expect(hidden.endedMemberId).toBeNull();
      expect(await membersOf(person.designerId)).toEqual(
        result.ok ? [{ endReason: null, endedBy: null }] : [],
      );
    }
  });
});

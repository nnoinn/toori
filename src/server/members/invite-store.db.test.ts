// 초대 링크 저장·읽기 (실제 DB, S-415 연결 34 #898). MEMBER-01: 승인된 샵·숨기지 않은 디자이너·연결 안 된 디자이너만,
// 한 디자이너(매니저만 초대면 한 샵)에 열린 링크 하나, 7일, 토큰은 해시만. 초대 화면은 쓸 수 없는 링크를 모두 null로 본다.

import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { designers, owners, shopInvites, shopMembers, shops } from '@/db/schema';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  cancelShopInviteInDb,
  insertShopInvite,
  selectOwnerName,
  selectShopInvite,
  selectShopMembersView,
} from './invite-store';
import { hashInviteToken, newInviteToken } from './invite-token';

const NOW = new Date('2026-12-18T03:00:00Z');
const LATER = new Date('2026-12-18T04:00:00Z');
const EXPIRES = new Date('2026-12-25T03:00:00Z');

async function ownerIdOf(tx: TestTx, shopId: string) {
  const [row] = await tx.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, shopId));
  return row.ownerId;
}

/** 샵 없는 원장님 쪽 계정 */
async function addOwnerAccount(tx: TestTx, name = '테스트 디자이너') {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name, phone: '000-0000-0000' })
    .returning({ id: owners.id });
  return owner.id;
}

/** 승인된 샵, 원장님, 디자이너 민지·서연 */
async function setup(tx: TestTx, status: 'approved' | 'pending' = 'approved') {
  const shop = await createTestShop(tx, { status });
  const ownerId = await ownerIdOf(tx, shop.shopId);
  const minji = await createTestDesigner(tx, shop.shopId, '민지');
  const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
  return { shopId: shop.shopId, ownerId, minji, seoyeon };
}

function invite(
  tx: TestTx,
  base: { shopId: string; ownerId: string },
  designerId: string | null,
  now = NOW,
  tokenHash = newInviteToken().tokenHash,
) {
  return insertShopInvite(tx, {
    shopId: base.shopId,
    designerId,
    grantManager: designerId === null,
    createdBy: base.ownerId,
    tokenHash,
    now,
  });
}

function invitesOf(tx: TestTx, shopId: string) {
  return tx
    .select()
    .from(shopInvites)
    .where(eq(shopInvites.shopId, shopId))
    .orderBy(shopInvites.createdAt, shopInvites.id);
}

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

describeDb('초대 링크 저장·읽기 (실제 DB)', () => {
  afterAll(closeTestDb);
  describe.each([
    'none',
    'shop-any-status',
    'designer-any-shop',
    'designer-hidden-ok',
    'connected-ignore-ended',
    'cancel-old-any-shop',
    'cancel-old-any-designer',
    'cancel-no-shop',
    'cancel-closed',
    'view-include-ended',
    'view-include-expired',
    'read-closed-ok',
    'read-no-expiry',
    'read-withdrawn-ok',
    'read-hidden-ok',
  ])('mutant %s', (mutant) => {
    beforeEach(() => {
      (globalThis as { __mutant?: string }).__mutant = mutant;
    });
    afterEach(() => {
      (globalThis as { __mutant?: string }).__mutant = undefined;
    });

    it('만들기: 토큰 해시·디자이너·매니저 여부·만든 원장님·7일 기한을 남긴다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { token, tokenHash } = newInviteToken();
        const made = await invite(tx, base, base.minji, NOW, tokenHash);
        expect(made).toEqual({
          ok: true,
          data: { inviteId: expect.any(String), expiresAt: EXPIRES },
        });
        expect(await invitesOf(tx, base.shopId)).toEqual([
          expect.objectContaining({
            id: made.ok && made.data.inviteId,
            tokenHash,
            designerId: base.minji,
            grantManager: false,
            createdBy: base.ownerId,
            expiresAt: EXPIRES,
            createdAt: NOW,
            usedAt: null,
            canceledAt: null,
          }),
        ]);
        // 토큰 자체는 어디에도 남지 않는다
        expect(JSON.stringify(await invitesOf(tx, base.shopId))).not.toContain(token);
      });
    });

    it('승인 전 샵, 다른 샵·숨긴 디자이너, 계정이 연결된 디자이너에는 만들지 않고 아무것도 남기지 않는다', async () => {
      await withRollback(async (tx) => {
        const pending = await setup(tx, 'pending');
        expect(codeOf(await invite(tx, pending, pending.minji))).toBe('SHOP_NOT_APPROVED');
        expect(codeOf(await invite(tx, pending, null))).toBe('SHOP_NOT_APPROVED');

        const base = await setup(tx);
        expect(codeOf(await invite(tx, base, pending.minji))).toBe('DESIGNER_NOT_FOUND');
        await tx.update(designers).set({ hiddenAt: NOW }).where(eq(designers.id, base.seoyeon));
        expect(codeOf(await invite(tx, base, base.seoyeon))).toBe('DESIGNER_NOT_FOUND');
        const staffId = await addOwnerAccount(tx);
        await tx.insert(shopMembers).values({
          shopId: base.shopId,
          ownerId: staffId,
          role: 'staff',
          designerId: base.minji,
          invitedBy: base.ownerId,
          joinedAt: new Date('2026-12-01T00:00:00Z'),
        });
        expect(codeOf(await invite(tx, base, base.minji))).toBe('DESIGNER_CONNECTED');
        expect(await invitesOf(tx, pending.shopId)).toEqual([]);
        expect(await invitesOf(tx, base.shopId)).toEqual([]);

        // 연결이 끝나면 다시 초대할 수 있다
        await tx
          .update(shopMembers)
          .set({ endedAt: NOW, endReason: 'left', endedBy: staffId })
          .where(eq(shopMembers.ownerId, staffId));
        expect(codeOf(await invite(tx, base, base.minji))).toBe('ok');
      });
    });

    it('새로 만들면 같은 디자이너의 예전 열린 링크만 취소한다. 매니저만 초대도 샵마다 하나다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const other = await setup(tx);
        const first = await invite(tx, base, base.minji);
        const seoyeon = await invite(tx, base, base.seoyeon);
        const manager = await invite(tx, base, null);
        const otherManager = await invite(tx, other, null);
        const second = await invite(tx, base, base.minji, LATER);
        const secondManager = await invite(tx, base, null, LATER);

        const canceledAt = Object.fromEntries(
          [...(await invitesOf(tx, base.shopId)), ...(await invitesOf(tx, other.shopId))].map(
            (row) => [row.id, row.canceledAt],
          ),
        );
        const id = (made: Awaited<ReturnType<typeof invite>>) =>
          made.ok ? made.data.inviteId : '';
        expect(canceledAt).toEqual({
          [id(first)]: LATER,
          [id(seoyeon)]: null,
          [id(manager)]: LATER,
          [id(otherManager)]: null,
          [id(second)]: null,
          [id(secondManager)]: null,
        });
      });
    });

    it('취소: 그 샵의 열린 링크만 취소하고, 이미 쓴·취소한·다른 샵·없는 링크는 INVITE_CLOSED로 바꾸지 않는다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const other = await setup(tx);
        const open = await invite(tx, base, base.minji);
        const used = await invite(tx, base, base.seoyeon);
        const elsewhere = await invite(tx, other, other.minji);
        const staffId = await addOwnerAccount(tx);
        const usedId = used.ok ? used.data.inviteId : '';
        await tx
          .update(shopInvites)
          .set({ usedAt: NOW, usedBy: staffId })
          .where(eq(shopInvites.id, usedId));
        const cancel = (shopId: string, inviteId: string) =>
          cancelShopInviteInDb(tx, { shopId, inviteId, now: LATER });
        const openId = open.ok ? open.data.inviteId : '';
        const elsewhereId = elsewhere.ok ? elsewhere.data.inviteId : '';

        expect(codeOf(await cancel(base.shopId, openId))).toBe('ok');
        expect(codeOf(await cancel(base.shopId, openId))).toBe('INVITE_CLOSED');
        expect(codeOf(await cancel(base.shopId, usedId))).toBe('INVITE_CLOSED');
        expect(codeOf(await cancel(base.shopId, elsewhereId))).toBe('INVITE_CLOSED');
        expect(codeOf(await cancel(base.shopId, crypto.randomUUID()))).toBe('INVITE_CLOSED');
        const state = async (inviteId: string) => {
          const [row] = await tx
            .select({ usedAt: shopInvites.usedAt, canceledAt: shopInvites.canceledAt })
            .from(shopInvites)
            .where(eq(shopInvites.id, inviteId));
          return row;
        };
        expect(await state(openId)).toEqual({ usedAt: null, canceledAt: LATER });
        expect(await state(usedId)).toEqual({ usedAt: NOW, canceledAt: null });
        expect(await state(elsewhereId)).toEqual({ usedAt: null, canceledAt: null });
      });
    });

    it('연결된 계정은 원장님 먼저·들어온 순서, 끝난 연결·다른 샵은 빼고, 열린 링크는 기한 안에 쓰지도 취소하지도 않은 것만', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const other = await setup(tx);
        const manager = await addOwnerAccount(tx, '데스크 실장');
        const designer = await addOwnerAccount(tx, '민지 계정');
        const left = await addOwnerAccount(tx, '나간 계정');
        const staff = (ownerId: string, extra: Partial<typeof shopMembers.$inferInsert>) =>
          tx.insert(shopMembers).values({
            shopId: base.shopId,
            ownerId,
            role: 'staff',
            invitedBy: base.ownerId,
            ...extra,
          });
        await staff(designer, {
          designerId: base.minji,
          joinedAt: new Date('2026-12-02T00:00:00Z'),
        });
        await staff(manager, { isManager: true, joinedAt: new Date('2026-12-01T00:00:00Z') });
        await staff(left, {
          designerId: base.seoyeon,
          isManager: true,
          joinedAt: new Date('2026-12-01T00:00:00Z'),
          endedAt: new Date('2026-12-03T00:00:00Z'),
          endReason: 'left',
          endedBy: left,
        });
        // 디자이너이면서 매니저는 manager
        await tx
          .update(shopMembers)
          .set({ isManager: true })
          .where(and(eq(shopMembers.ownerId, designer), eq(shopMembers.shopId, base.shopId)));

        const open = await invite(tx, base, base.seoyeon);
        const expired = await invite(tx, base, null, new Date('2026-12-10T00:00:00Z'));
        await invite(tx, other, other.minji);
        const view = await selectShopMembersView(tx, base.shopId, NOW);
        expect(view.members).toEqual([
          {
            memberId: expect.any(String),
            name: '테스트 원장',
            role: 'owner',
            designer: null,
            isManager: false,
            joinedAt: expect.any(Date),
          },
          {
            memberId: expect.any(String),
            name: '데스크 실장',
            role: 'manager',
            designer: null,
            isManager: true,
            joinedAt: new Date('2026-12-01T00:00:00Z'),
          },
          {
            memberId: expect.any(String),
            name: '민지 계정',
            role: 'manager',
            designer: { id: base.minji, name: '민지' },
            isManager: true,
            joinedAt: new Date('2026-12-02T00:00:00Z'),
          },
        ]);
        expect(view.openInvites).toEqual([
          {
            inviteId: open.ok && open.data.inviteId,
            designerId: base.seoyeon,
            grantManager: false,
            expiresAt: EXPIRES,
            createdAt: NOW,
          },
        ]);
        expect(expired.ok).toBe(true);
        // 매니저를 끄면 디자이너로 보인다
        await tx
          .update(shopMembers)
          .set({ isManager: false })
          .where(eq(shopMembers.ownerId, designer));
        const after = await selectShopMembersView(tx, base.shopId, NOW);
        expect(after.members.map((member) => member.role)).toEqual([
          'owner',
          'manager',
          'designer',
        ]);
      });
    });

    it('초대 화면: 토큰 해시로 샵 이름·디자이너를 읽고, 쓸 수 없는 링크(기한·씀·취소·숨긴 디자이너·탈퇴한 샵·없음)는 null', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { token, tokenHash } = newInviteToken();
        const made = await invite(tx, base, base.minji, NOW, tokenHash);
        const managerToken = newInviteToken();
        await invite(tx, base, null, NOW, managerToken.tokenHash);
        const read = (hash: string, now = NOW) => selectShopInvite(tx, hash, now);

        expect(await read(hashInviteToken(token))).toEqual({
          inviteId: made.ok && made.data.inviteId,
          shopId: base.shopId,
          shopName: '테스트 미용실',
          designerId: base.minji,
          designerName: '민지',
          grantManager: false,
          expiresAt: EXPIRES,
        });
        expect(await read(managerToken.tokenHash)).toMatchObject({
          designerId: null,
          designerName: null,
          grantManager: true,
        });
        expect(await read(newInviteToken().tokenHash)).toBeNull();
        // 기한: 마지막 시각부터 쓸 수 없다
        expect(await read(tokenHash, new Date(EXPIRES.getTime() - 1))).not.toBeNull();
        expect(await read(tokenHash, EXPIRES)).toBeNull();

        // 숨긴 디자이너
        await tx.update(designers).set({ hiddenAt: NOW }).where(eq(designers.id, base.minji));
        expect(await read(tokenHash)).toBeNull();
        expect(await read(managerToken.tokenHash)).not.toBeNull();
        await tx.update(designers).set({ hiddenAt: null }).where(eq(designers.id, base.minji));
        expect(await read(tokenHash)).not.toBeNull();

        // 쓴 링크·취소한 링크
        const staffId = await addOwnerAccount(tx);
        await tx
          .update(shopInvites)
          .set({ usedAt: NOW, usedBy: staffId })
          .where(eq(shopInvites.tokenHash, tokenHash));
        expect(await read(tokenHash)).toBeNull();
        await tx
          .update(shopInvites)
          .set({ canceledAt: NOW })
          .where(eq(shopInvites.tokenHash, managerToken.tokenHash));
        expect(await read(managerToken.tokenHash)).toBeNull();
      });
    });

    it('초대 화면: 탈퇴한 샵의 링크는 null이고, 원장님 쪽 계정 이름을 읽는다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { tokenHash } = newInviteToken();
        await invite(tx, base, null, NOW, tokenHash);
        expect(await selectShopInvite(tx, tokenHash, NOW)).not.toBeNull();
        await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, base.shopId));
        expect(await selectShopInvite(tx, tokenHash, NOW)).toBeNull();

        expect(await selectOwnerName(tx, await addOwnerAccount(tx, '민지 계정'))).toBe('민지 계정');
        expect(await selectOwnerName(tx, crypto.randomUUID())).toBeNull();
      });
    });
  });
});

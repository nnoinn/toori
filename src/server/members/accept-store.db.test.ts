// 초대 받기 저장 (실제 DB, S-415 연결 34 #898 ②). MEMBER-03: 이름·번호·동의만으로 계정과 연결이 함께 생기고 샵·계좌는 생기지 않는다.
// MEMBER-04: 들어갈 수 없으면 코드가 맞고 아무것도 바뀌지 않는다. 동시에 받기(MEMBER-05)는 accept-concurrency.db.test.ts가 본다.

import { eq, inArray, or } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  accountWithdrawals,
  designers,
  owners,
  payoutAccounts,
  shopInvites,
  shopMembers,
  shops,
  termsAgreements,
} from '@/db/schema';
import { loadAccount } from '@/server/auth/current-account';
import { readMemberJoinedAlert } from '@/server/notifications/alerts';
import { PUBLISH_PAUSE_CODES } from '@/server/policy';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { acceptInviteInDb } from './accept-store';
import { cancelShopInviteInDb, insertShopInvite } from './invite-store';
import { newInviteToken } from './invite-token';

const DAY_MS = 24 * 60 * 60 * 1000;
const MADE = new Date('2026-12-18T03:00:00Z');
const NOW = new Date('2026-12-19T03:00:00Z');
const PERSON = { name: '김민지', phone: '010-0000-0000' };

/** 승인된 샵, 원장님, 디자이너 민지 */
async function setup(tx: TestTx) {
  const { shopId, createdBy } = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const minji = await createTestDesigner(tx, shopId, '민지');
  return { shopId, ownerId, ownerUserId: createdBy, minji };
}
type Base = Awaited<ReturnType<typeof setup>>;

async function invite(tx: TestTx, base: Base, designerId: string | null, grantManager = false) {
  const { tokenHash } = newInviteToken();
  const made = await insertShopInvite(tx, {
    shopId: base.shopId,
    designerId,
    grantManager,
    createdBy: base.ownerId,
    tokenHash,
    now: MADE,
  });
  if (!made.ok) throw new Error(made.error.code);
  return { tokenHash, inviteId: made.data.inviteId };
}

/** 샵 없는 원장님 쪽 계정(나왔거나 내보내진 사람) */
async function shoplessAccount(tx: TestTx) {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name: '박서연', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  return { userId, ownerId: owner.id };
}

const accept = (
  tx: TestTx,
  tokenHash: string,
  userId: string,
  newAccount: typeof PERSON | null = null,
  now = NOW,
) => acceptInviteInDb(tx, { tokenHash, userId, newAccount, now });

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

/**
 * 링크를 연 사람과 그 링크의 샵에 있는 것: 계정·동의·연결·초대 링크·본인 샵과 정산 계좌.
 * 다른 테스트 파일이 같은 DB에 저장(커밋)하기도 해서 표 전체가 아니라 이 사람과 이 샵 것만 본다
 */
async function snapshot(tx: TestTx, tokenHash: string, userId: string) {
  const accounts = await tx.select().from(owners).where(eq(owners.userId, userId));
  const ownerIds = accounts.map((row) => row.id);
  const [link] = await tx.select().from(shopInvites).where(eq(shopInvites.tokenHash, tokenHash));
  const shopIds = link ? [link.shopId] : [];
  return {
    accounts,
    terms: await tx.select().from(termsAgreements).where(eq(termsAgreements.userId, userId)),
    members: await tx
      .select()
      .from(shopMembers)
      .where(or(inArray(shopMembers.ownerId, ownerIds), inArray(shopMembers.shopId, shopIds)))
      .orderBy(shopMembers.id),
    invites: await tx
      .select()
      .from(shopInvites)
      .where(inArray(shopInvites.shopId, shopIds))
      .orderBy(shopInvites.id),
    ownShops: await tx
      .select({ shopId: shops.id, payoutId: payoutAccounts.id })
      .from(shops)
      .leftJoin(payoutAccounts, eq(payoutAccounts.shopId, shops.id))
      .where(inArray(shops.ownerId, ownerIds)),
  };
}

describe.each([
  'none',
  'no-connected-check',
  'connected-include-ended',
  'no-restorable',
  'no-used-mark',
  'manager-false',
  'manager-true',
  'entered-ignore-shop',
  'entered-ignore-usedby',
  'terms-supplier',
])('변이 %s', (mutant) => {
  beforeEach(() => {
    (globalThis as { __mutant?: string }).__mutant = mutant;
  });
  afterEach(() => {
    (globalThis as { __mutant?: string }).__mutant = undefined;
  });
  describeDb('초대 받기 저장 (실제 DB)', () => {
    afterAll(closeTestDb);

    it('계정이 없으면 이름·번호·동의 2개로 계정을 만들고 디자이너로 연결한다. 샵·정산 계좌는 만들지 않는다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { tokenHash, inviteId } = await invite(tx, base, base.minji);
        const userId = await createTestUser(tx);

        const accepted = await accept(tx, tokenHash, userId, PERSON);
        expect(accepted).toEqual({
          ok: true,
          data: { shopId: base.shopId, memberId: expect.any(String) },
        });

        const [owner] = await tx.select().from(owners).where(eq(owners.userId, userId));
        expect(owner).toMatchObject({ ...PERSON, withdrawnAt: null });
        const terms = await tx
          .select({
            accountType: termsAgreements.accountType,
            termsType: termsAgreements.termsType,
            version: termsAgreements.version,
          })
          .from(termsAgreements)
          .where(eq(termsAgreements.userId, userId))
          .orderBy(termsAgreements.termsType);
        expect(terms).toEqual([
          { accountType: 'owner', termsType: 'privacy', version: expect.any(String) },
          { accountType: 'owner', termsType: 'staff', version: expect.any(String) },
        ]);
        const [member] = await tx
          .select()
          .from(shopMembers)
          .where(eq(shopMembers.ownerId, owner.id));
        expect(member).toMatchObject({
          shopId: base.shopId,
          role: 'staff',
          isManager: false,
          designerId: base.minji,
          invitedBy: base.ownerId,
          joinedAt: NOW,
          endedAt: null,
        });
        const [used] = await tx.select().from(shopInvites).where(eq(shopInvites.id, inviteId));
        expect(used).toMatchObject({ usedAt: NOW, usedBy: owner.id, canceledAt: null });
        // 입점 신청이 아니라서 샵·정산 계좌가 없다
        expect((await snapshot(tx, tokenHash, userId)).ownShops).toEqual([]);

        // 다음 요청부터 그 샵의 디자이너로 읽히고, 원장님 알림에는 그 사람의 이름과 역할이 담긴다
        expect(await loadAccount(tx, userId, 'owner')).toMatchObject({
          ownerId: owner.id,
          shopId: base.shopId,
          shopRole: 'designer',
          designer: { id: base.minji, name: '민지' },
        });
        expect(await readMemberJoinedAlert(tx, member.id)).toEqual({
          ownerUserId: base.ownerUserId,
          name: '김민지',
          designerName: '민지',
          isManager: false,
        });
      });
    });

    it('샵 없는 원장님 쪽 계정은 이름·번호·동의를 다시 받지 않고 그 계정으로 들어간다. 매니저 초대면 매니저다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const both = await invite(tx, base, base.minji, true);
        const managerOnly = await invite(tx, base, null, true);
        const first = await shoplessAccount(tx);
        const second = await shoplessAccount(tx);

        // 이름·번호를 넘겨도 이미 있는 계정은 그대로다
        expect(codeOf(await accept(tx, both.tokenHash, first.userId, PERSON))).toBe('ok');
        expect(codeOf(await accept(tx, managerOnly.tokenHash, second.userId))).toBe('ok');

        const [owner] = await tx.select().from(owners).where(eq(owners.id, first.ownerId));
        expect(owner.name).toBe('박서연');
        expect(
          await tx.select().from(termsAgreements).where(eq(termsAgreements.userId, first.userId)),
        ).toEqual([]);
        expect(await loadAccount(tx, first.userId, 'owner')).toMatchObject({
          ownerId: first.ownerId,
          shopRole: 'manager',
          designer: { id: base.minji, name: '민지' },
        });
        expect(await loadAccount(tx, second.userId, 'owner')).toMatchObject({
          shopRole: 'manager',
          designer: null,
        });
      });
    });

    it('링크를 만든 뒤 승인이 취소되거나 게시가 중지된 샵에도 들어갈 수 있다(🟡 #898)', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { tokenHash } = await invite(tx, base, base.minji);
        await tx
          .update(shops)
          .set({
            status: 'pending',
            publishPausedAt: MADE,
            publishPausedReason: '테스트',
            publishPausedCode: PUBLISH_PAUSE_CODES[0],
          })
          .where(eq(shops.id, base.shopId));
        expect(codeOf(await accept(tx, tokenHash, (await shoplessAccount(tx)).userId))).toBe('ok');
      });
    });

    describe('들어갈 수 없으면 아무것도 바뀌지 않는다', () => {
      /** 실패 코드가 맞고 그 사람의 계정·동의·연결과 그 샵의 연결·초대 링크가 그대로인지 본다 */
      async function expectDenied(
        tx: TestTx,
        code: string,
        tokenHash: string,
        userId: string,
        newAccount: typeof PERSON | null = null,
        now = NOW,
      ) {
        const before = await snapshot(tx, tokenHash, userId);
        expect(codeOf(await accept(tx, tokenHash, userId, newAccount, now))).toBe(code);
        expect(await snapshot(tx, tokenHash, userId)).toEqual(before);
      }

      it('없는·지난·취소된·쓴 링크, 숨긴 디자이너, 탈퇴한 샵은 INVITE_CLOSED', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const userId = await createTestUser(tx);
          const closed = (tokenHash: string, now = NOW) =>
            expectDenied(tx, 'INVITE_CLOSED', tokenHash, userId, PERSON, now);

          await closed(newInviteToken().tokenHash);

          const expiring = await invite(tx, base, base.minji);
          await closed(expiring.tokenHash, new Date(MADE.getTime() + 7 * DAY_MS));

          const canceled = await invite(tx, base, base.minji);
          await cancelShopInviteInDb(tx, {
            shopId: base.shopId,
            inviteId: canceled.inviteId,
            now: NOW,
          });
          await closed(canceled.tokenHash);

          const used = await invite(tx, base, base.minji);
          expect(codeOf(await accept(tx, used.tokenHash, (await shoplessAccount(tx)).userId))).toBe(
            'ok',
          );
          await closed(used.tokenHash);

          const seoyeon = await createTestDesigner(tx, base.shopId, '서연', { sortOrder: 1 });
          const hidden = await invite(tx, base, seoyeon);
          await tx.update(designers).set({ hiddenAt: NOW }).where(eq(designers.id, seoyeon));
          await closed(hidden.tokenHash);

          const managerOnly = await invite(tx, base, null, true);
          await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, base.shopId));
          await closed(managerOnly.tokenHash);
        });
      });

      it('링크를 만든 뒤 그 디자이너에 다른 계정이 연결됐으면 INVITE_CLOSED', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const { tokenHash } = await invite(tx, base, base.minji);
          const other = await shoplessAccount(tx);
          await tx.insert(shopMembers).values({
            shopId: base.shopId,
            ownerId: other.ownerId,
            role: 'staff',
            designerId: base.minji,
            invitedBy: base.ownerId,
            joinedAt: MADE,
          });
          const { userId } = await shoplessAccount(tx);
          await expectDenied(tx, 'INVITE_CLOSED', tokenHash, userId);
        });
      });

      it('연결된 샵이 있는 계정은 이유를 나눈다: 본인 샵, 다른 샵의 원장님·서브관리자, 이미 들어온 샵', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const other = await setup(tx);
          // 입점 신청 중인 샵의 원장님도 다른 샵의 원장님이다
          await tx.update(shops).set({ status: 'pending' }).where(eq(shops.id, other.shopId));
          const { tokenHash } = await invite(tx, base, base.minji);
          const managerOnly = await invite(tx, base, null, true);
          const staff = await shoplessAccount(tx);
          expect(codeOf(await accept(tx, managerOnly.tokenHash, staff.userId))).toBe('ok');

          await expectDenied(tx, 'OWN_SHOP', tokenHash, base.ownerUserId);
          await expectDenied(tx, 'OTHER_SHOP_OWNER', tokenHash, other.ownerUserId);
          await expectDenied(tx, 'ALREADY_MEMBER', tokenHash, staff.userId);
          // 자기가 쓴 링크를 다시 눌러도 이미 들어왔다고 알린다
          await expectDenied(tx, 'ALREADY_MEMBER', managerOnly.tokenHash, staff.userId);

          await tx.update(shops).set({ status: 'approved' }).where(eq(shops.id, other.shopId));
          const elsewhere = await invite(tx, other, other.minji);
          await expectDenied(tx, 'OTHER_SHOP_STAFF', elsewhere.tokenHash, staff.userId);

          // 같은 샵 사람이라도 다른 사람이 쓴 링크는 쓸 수 없는 링크다
          expect(codeOf(await accept(tx, tokenHash, (await shoplessAccount(tx)).userId))).toBe(
            'ok',
          );
          await expectDenied(tx, 'INVITE_CLOSED', tokenHash, staff.userId);
        });
      });

      it('나온 사람이 예전에 쓴 링크를 다시 누르면 INVITE_CLOSED, 새 링크로는 다시 들어온다', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const staff = await shoplessAccount(tx);
          const first = await invite(tx, base, base.minji);
          expect(codeOf(await accept(tx, first.tokenHash, staff.userId))).toBe('ok');
          await tx
            .update(shopMembers)
            .set({ endedAt: NOW, endReason: 'left', endedBy: staff.ownerId })
            .where(eq(shopMembers.ownerId, staff.ownerId));

          await expectDenied(tx, 'INVITE_CLOSED', first.tokenHash, staff.userId);
          const again = await invite(tx, base, base.minji);
          expect(codeOf(await accept(tx, again.tokenHash, staff.userId))).toBe('ok');
        });
      });

      it('탈퇴한 지 30일이 안 된 원장님 쪽 계정이 있으면 되살리기가 먼저이고, 지났으면 새 계정으로 들어간다', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const { tokenHash } = await invite(tx, base, base.minji);
          const { userId, ownerId } = await shoplessAccount(tx);
          const withdrawnAt = new Date(NOW.getTime() - 29 * DAY_MS);
          await tx.update(owners).set({ withdrawnAt }).where(eq(owners.id, ownerId));
          await tx.insert(accountWithdrawals).values({
            userId,
            accountType: 'owner',
            ownerId,
            withdrawnAt,
            shopStatusBefore: 'approved',
          });

          await expectDenied(tx, 'WITHDRAWN_RESTORABLE', tokenHash, userId, PERSON);
          const later = new Date(NOW.getTime() + 2 * DAY_MS);
          expect(codeOf(await accept(tx, tokenHash, userId, PERSON, later))).toBe('ok');
          const account = await loadAccount(tx, userId, 'owner');
          expect(account?.ownerId).not.toBe(ownerId);
          expect(account?.shopId).toBe(base.shopId);
        });
      });

      it('계정이 없는데 이름·번호를 넘기지 않으면 INVALID_INPUT', async () => {
        await withRollback(async (tx) => {
          const base = await setup(tx);
          const { tokenHash } = await invite(tx, base, base.minji);
          const userId = await createTestUser(tx);
          await expectDenied(tx, 'INVALID_INPUT', tokenHash, userId);
        });
      });
    });
  });
});

// 같은 문의가 동시에 여러 번 와도(앞의 저장이 끝나기 전에 [보내기]를 다시 누름) 한 건만 남는지
// 실제 DB(TEST_DATABASE_URL이 있을 때만)와 연결 여러 개로 확인한다 (INQUIRY-13, #1127).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, inArray } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { customers, inquiries, menus, owners, profiles, shops } from '@/db/schema';

import { createTestCustomer, createTestShop } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import type { InquirySender } from './sender';

const state = vi.hoisted(() => ({ db: null as unknown, sender: null as unknown }));
vi.mock('@/db', () => ({ getDb: () => state.db }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('./sender', () => ({
  requireInquirySender: async () => ({ ok: true, data: state.sender }),
}));

const { submitInquiry } = await import('./actions');

/** 연결 수(connectCommittedDb의 최대)만큼 동시에 보내기를 몇 번 되풀이할지 */
const REPEAT = 5;

describeDb('같은 문의를 동시에 여러 번 보낼 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  const made = { userIds: [] as string[], customerId: '', ownerId: '', shopId: '' };
  const senders = {} as Record<InquirySender['kind'], InquirySender>;

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    db = connectCommittedDb({ lock_timeout: 3000 });
    state.db = db;
    await db.transaction(async (tx) => {
      const customer = await createTestCustomer(tx);
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 문의 샵',
        location: { lng: 129.0403, lat: 35.1151 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const [owner] = await tx
        .select({ id: owners.id })
        .from(owners)
        .where(eq(owners.userId, shop.createdBy));
      made.userIds = [customer.userId, shop.createdBy];
      made.customerId = customer.customerId;
      made.ownerId = owner.id;
      made.shopId = shop.shopId;
      senders.customer = { kind: 'customer', ...customer };
      senders.owner = {
        kind: 'owner',
        userId: shop.createdBy,
        ownerId: owner.id,
        shopId: shop.shopId,
        role: 'owner',
        designerId: null,
      };
    });
  });

  afterAll(async () => {
    if (!db) return;
    if (made.userIds.length > 0) {
      await db.transaction(async (tx) => {
        await tx.delete(inquiries).where(eq(inquiries.customerId, made.customerId));
        await tx.delete(inquiries).where(eq(inquiries.ownerId, made.ownerId));
        await tx.delete(menus).where(eq(menus.shopId, made.shopId));
        await tx.delete(shops).where(eq(shops.id, made.shopId));
        await tx.delete(owners).where(eq(owners.id, made.ownerId));
        await tx.delete(customers).where(eq(customers.id, made.customerId));
        await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
        await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
      });
    }
    await db.$client.end();
  });

  it.each(['customer', 'owner'] as const)(
    '%s 계정: 한 건만 남고, 모두 그 문의를 성공으로 받는다',
    async (kind) => {
      state.sender = senders[kind];
      for (let round = 1; round <= REPEAT; round += 1) {
        const body = `동시에 보낸 문의 ${kind} ${round}`;
        const results = await Promise.all(
          Array.from({ length: 4 }, () => submitInquiry({ account: kind, category: 'bug', body })),
        );
        const rows = await db
          .select({ id: inquiries.id })
          .from(inquiries)
          .where(eq(inquiries.body, body));
        expect(rows, body).toHaveLength(1);
        for (const result of results) {
          expect(result).toMatchObject({ ok: true, data: { inquiryId: rows[0].id } });
        }
      }
    },
  );
});

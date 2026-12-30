// 입점 심사 조회(A-101)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 목록 상태별·정렬, 상세 필드(계좌는 뒷자리만), 심사 기록을 본다. 다른 테스트의 샵이 같은 DB에 있을 수 있어서 내가 만든 샵만 골라 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminActions, payoutAccounts, shopMembers, shops } from '@/db/schema';
import { reviewAgainForCategory } from '@/server/shops/category-review';

import { createTestShop, createTestUser } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import type { SortDirection } from '../list-sort';
import { ADMIN_PAGE_SIZE } from '../lookup';
import type { ReviewFilter, ReviewSortColumn } from './list-params';
import {
  countPendingShops,
  selectPublishPausedShops,
  selectShopForReview,
  selectShopsForReview,
} from './queries';

const at = (iso: string) => new Date(iso);

describeDb('입점 심사 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('승인 대기는 오래 기다린 순, 반려·승인은 최근 심사 순, 전체는 최근 신청 순', async () => {
    await withRollback(async (tx) => {
      const older = await createTestShop(tx, { appliedAt: at('2026-10-01T00:00:00Z') });
      const newer = await createTestShop(tx, { appliedAt: at('2026-10-05T00:00:00Z') });
      const rejected = await createTestShop(tx, {
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        appliedAt: at('2026-09-01T00:00:00Z'),
        reviewedAt: at('2026-10-10T00:00:00Z'),
      });
      const mine = new Set([older.shopId, newer.shopId, rejected.shopId]);
      const ids = async (filter: ReviewFilter) =>
        (await selectShopsForReview(tx, { filter })).rows
          .map((row) => row.shopId)
          .filter((id) => mine.has(id));

      expect(await ids('pending')).toEqual([older.shopId, newer.shopId]);
      expect(await ids('rejected')).toEqual([rejected.shopId]);
      expect(await ids('approved')).toEqual([]);
      expect(await ids('all')).toEqual([newer.shopId, older.shopId, rejected.shopId]);

      const [row] = (await selectShopsForReview(tx, { filter: 'pending' })).rows.filter(
        (r) => r.shopId === older.shopId,
      );
      expect(row).toMatchObject({
        name: '테스트 미용실',
        category: 'hair',
        businessName: '테스트 미용실',
        sigungu: '안산시 단원구',
        status: 'pending',
      });
      expect((await countPendingShops(tx)).total).toBeGreaterThanOrEqual(2);
    });
  });

  it('승인된 뒤 업종을 바꿔 다시 심사받는 샵만 바꾸기 전 업종을 주고 첫 화면에서 따로 센다(AIREVIEW-13)', async () => {
    await withRollback(async (tx) => {
      const before = await countPendingShops(tx);
      const name = `업종 ${crypto.randomUUID()}`;
      const first = await createTestShop(tx, { name, appliedAt: at('2026-10-01T00:00:00Z') });
      const changed = await createTestShop(tx, {
        name,
        status: 'approved',
        appliedAt: at('2026-10-02T00:00:00Z'),
        reviewedAt: at('2026-10-03T00:00:00Z'),
      });
      // 승인된 샵은 승인 대기 수에 들어가지 않는다
      await createTestShop(tx, {
        name,
        status: 'approved',
        reviewedAt: at('2026-10-03T00:00:00Z'),
      });
      const [owner] = await tx
        .update(shops)
        .set({ category: 'nail_lash' })
        .where(eq(shops.id, changed.shopId))
        .returning({ ownerId: shops.ownerId });
      const actor = { shopId: changed.shopId, ownerId: owner.ownerId, role: 'owner' } as const;
      await reviewAgainForCategory(tx, actor, { from: 'hair', to: 'nail_lash' });

      const { rows } = await selectShopsForReview(tx, { filter: 'pending', query: name });
      const categoryOf = (shopId: string) => {
        const row = rows.find((item) => item.shopId === shopId);
        return row && { status: row.status, now: row.category, before: row.categoryBefore };
      };
      expect(categoryOf(first.shopId)).toEqual({ status: 'pending', now: 'hair', before: null });
      expect(categoryOf(changed.shopId)).toEqual({
        status: 'pending',
        now: 'nail_lash',
        before: 'hair',
      });
      expect((await selectShopForReview(tx, first.shopId))?.categoryBefore).toBeNull();
      expect((await selectShopForReview(tx, changed.shopId))?.categoryBefore).toBe('hair');
      expect(await countPendingShops(tx)).toEqual({
        total: before.total + 2,
        categoryChanged: before.categoryChanged + 1,
      });
    });
  });

  it('표 제목마다 오름차순과 내림차순으로 준다. 심사 시각은 어느 순서로 봐도 아직 심사하지 않은 샵이 뒤다(#360 1번, #1075)', async () => {
    await withRollback(async (tx) => {
      const key = crypto.randomUUID().slice(0, 8);
      const make = async (name: string, applied: string, reviewed?: string) => {
        const { shopId } = await createTestShop(tx, {
          name: `${key} ${name}`,
          appliedAt: at(`${applied}T00:00:00Z`),
          ...(reviewed
            ? { status: 'approved' as const, reviewedAt: at(`${reviewed}T00:00:00Z`) }
            : {}),
        });
        return shopId;
      };
      const pendingOld = await make('다', '2026-10-01');
      const pendingNew = await make('가', '2026-10-05');
      const reviewedOld = await make('라', '2026-09-01', '2026-10-10');
      const reviewedNew = await make('나', '2026-09-15', '2026-10-12');
      const order = async (column: ReviewSortColumn, direction: SortDirection) =>
        (
          await selectShopsForReview(tx, {
            filter: 'all',
            query: key,
            sort: { column, direction },
          })
        ).rows.map((row) => row.shopId);

      const applied = [reviewedOld, reviewedNew, pendingOld, pendingNew];
      expect(await order('applied', 'asc')).toEqual(applied);
      expect(await order('applied', 'desc')).toEqual(applied.toReversed());
      const byName = [pendingNew, reviewedNew, pendingOld, reviewedOld];
      expect(await order('shop', 'asc')).toEqual(byName);
      expect(await order('shop', 'desc')).toEqual(byName.toReversed());
      // 심사하지 않은 샵끼리는 최근에 신청한 것부터
      expect(await order('reviewed', 'asc')).toEqual([
        reviewedOld,
        reviewedNew,
        pendingNew,
        pendingOld,
      ]);
      expect(await order('reviewed', 'desc')).toEqual([
        reviewedNew,
        reviewedOld,
        pendingNew,
        pendingOld,
      ]);
    });
  });

  it('신청한 날 기간·업종·지역을 탭·검색어와 섞어 거르면 모두 맞는 샵만 주고, 수도 그만큼만 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const key = crypto.randomUUID().slice(0, 8);
      const make = async (shop: Parameters<typeof createTestShop>[1]) =>
        (await createTestShop(tx, { name: `거르기 ${key}`, ...shop })).shopId;
      // 한국 날짜로 11월 1일의 첫 순간과 11월 2일의 마지막 순간, 그 바로 앞과 뒤
      const before = await make({ appliedAt: at('2026-10-31T14:59:59Z') });
      const first = await make({ appliedAt: at('2026-10-31T15:00:00Z') });
      const last = await make({
        appliedAt: at('2026-11-02T14:59:59Z'),
        category: 'nail_lash',
        sigungu: '안산시 상록구',
        sigunguCode: '41271',
      });
      const after = await make({ appliedAt: at('2026-11-02T15:00:00Z'), category: 'nail_lash' });
      const approved = await make({
        appliedAt: at('2026-11-01T00:00:00Z'),
        status: 'approved',
        reviewedAt: at('2026-11-03T00:00:00Z'),
        category: 'nail_lash',
      });
      const found = async (input: Partial<Parameters<typeof selectShopsForReview>[1]>) => {
        const { rows, total } = await selectShopsForReview(tx, {
          filter: 'pending',
          query: key,
          ...input,
        });
        expect(total).toBe(rows.length);
        return rows.map((row) => row.shopId);
      };

      expect(await found({})).toEqual([before, first, last, after]);
      // 시작일과 끝일을 모두 넣는다. 한쪽만 골라도 된다
      expect(await found({ from: '2026-11-01', to: '2026-11-02' })).toEqual([first, last]);
      expect(await found({ from: '2026-11-01' })).toEqual([first, last, after]);
      expect(await found({ to: '2026-11-02' })).toEqual([before, first, last]);
      expect(await found({ category: 'nail_lash' })).toEqual([last, after]);
      expect(await found({ category: 'hair' })).toEqual([before, first]);
      expect(await found({ region: '41271' })).toEqual([last]);
      expect(await found({ region: '41273' })).toEqual([before, first, after]);
      // 섞어 고르면 모두 맞아야 하고, 탭 안에서만 찾는다
      expect(await found({ category: 'nail_lash', region: '41273' })).toEqual([after]);
      expect(await found({ category: 'nail_lash', region: '41273', to: '2026-11-02' })).toEqual([]);
      expect(await found({ filter: 'approved', category: 'nail_lash' })).toEqual([approved]);
      expect(
        await found({ filter: 'all', category: 'nail_lash', region: '41273', to: '2026-11-02' }),
      ).toEqual([approved]);
    });
  });

  it('샵 이름·상호·대표자 일부와 사업자등록번호 전체로 찾고, 고른 상태 안에서만 찾는다(#1075)', async () => {
    await withRollback(async (tx) => {
      const key = crypto.randomUUID().slice(0, 8);
      const digits = `99${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
      const mine = await createTestShop(tx, {
        name: `찾는 헤어 ${key}`,
        businessName: `상호 ${key}`,
        representativeName: `대표 ${key}`,
        businessRegistrationNumber: digits,
      });
      const approved = await createTestShop(tx, { status: 'approved', name: `찾는 네일 ${key}` });
      const found = async (query: string, filter: 'pending' | 'approved' | 'all' = 'pending') =>
        (await selectShopsForReview(tx, { filter, query })).rows.map((row) => row.shopId);

      for (const query of [
        `찾는헤어${key}`,
        `상호${key}`,
        `대표${key}`,
        `헤어 ${key}`,
        // 화면에 보이는 모양(123-45-67890) 그대로 붙여 넣어도 된다
        `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`,
        digits,
      ]) {
        expect(await found(query), query).toEqual([mine.shopId]);
      }
      // 사업자등록번호는 일부만 맞으면 찾지 않는다
      expect(await found(digits.slice(0, 9))).toEqual([]);
      expect(await found(`찾는네일${key}`)).toEqual([]);
      expect(await found(`찾는네일${key}`, 'approved')).toEqual([approved.shopId]);
      const both = await selectShopsForReview(tx, { filter: 'all', query: key });
      expect(both).toMatchObject({ total: 2, pageCount: 1 });
      expect(both.rows.map((row) => row.shopId).toSorted()).toEqual(
        [mine.shopId, approved.shopId].toSorted(),
      );
    });
  });

  it('샵이 많으면 20곳씩 쪽으로 나눠 겹치거나 빠지지 않고 끝까지 보여 준다(#1010)', async () => {
    await withRollback(async (tx) => {
      const before = await selectShopsForReview(tx, { filter: 'pending' });
      // 신청 시각이 모두 같아도 쪽을 넘길 때 순서가 바뀌지 않는다. 다른 샵보다 훨씬 이르게 넣어 맨 앞에 오게 한다
      const appliedAt = at('2001-01-01T00:00:00Z');
      const total = 2 * ADMIN_PAGE_SIZE + 1;
      const ids: string[] = [];
      for (let i = 0; i < total; i += 1) {
        ids.push((await createTestShop(tx, { appliedAt })).shopId);
      }
      // 다른 상태의 샵은 승인 대기의 수에도 목록에도 들어가지 않는다
      await createTestShop(tx, { status: 'approved', appliedAt });

      const read = (page: number) => selectShopsForReview(tx, { filter: 'pending', page });
      const pages = [await read(1), await read(2), await read(3)];
      expect(pages.map((page) => page.page)).toEqual([1, 2, 3]);
      expect(pages.map((page) => page.total)).toEqual(Array(3).fill(before.total + total));
      expect(pages[0].pageCount).toBe(Math.ceil((before.total + total) / ADMIN_PAGE_SIZE));
      expect(pages[0].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(pages[1].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(
        pages
          .flatMap((page) => page.rows)
          .slice(0, total)
          .map((row) => row.shopId),
      ).toEqual(ids.toSorted());

      // 다른 정렬도 시각이 모두 같으면 샵 id 순이라 끝까지 겹치거나 빠지지 않는다
      for (const column of ['applied', 'reviewed'] as const) {
        const sort = { column, direction: 'desc' as const };
        const order: string[] = [];
        for (let page = 1; page <= pages[0].pageCount; page += 1) {
          const { rows } = await selectShopsForReview(tx, { filter: 'pending', sort, page });
          order.push(...rows.map((row) => row.shopId));
        }
        expect(order.filter((id) => ids.includes(id))).toEqual(ids.toSorted());
      }

      // 없는 쪽을 달라고 하면 마지막 쪽이다(승인해서 줄이 줄어도 빈 화면이 나오지 않는다)
      const last = await read(999);
      expect(last.page).toBe(last.pageCount);
      expect(last.rows.length).toBeGreaterThan(0);
    });
  });

  it('상세: 사업자·원장님·샵 정보와 계좌 뒷자리만, 심사 기록은 최근 것부터', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        reviewedAt: at('2026-10-10T00:00:00Z'),
        naverPlaceUrl: 'https://naver.me/test1234',
      });
      await tx.insert(payoutAccounts).values({
        shopId: shop.shopId,
        bankCode: '088',
        accountNumberEncrypted: 'v1:iv:tag:cipher',
        accountLast4: '6789',
        accountHolder: '테스트 원장',
      });
      const admin = await createTestUser(tx);
      await tx.insert(adminActions).values([
        {
          adminId: admin,
          action: 'shop.reject',
          targetType: 'shop',
          targetId: shop.shopId,
          memo: '등록증이 흐려요',
          createdAt: at('2026-10-10T00:00:00Z'),
        },
        {
          adminId: admin,
          action: 'shop.approve',
          targetType: 'shop',
          targetId: shop.shopId,
          createdAt: at('2026-10-12T00:00:00Z'),
        },
      ]);

      const detail = await selectShopForReview(tx, shop.shopId);
      expect(detail).toMatchObject({
        shopId: shop.shopId,
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        business: {
          businessName: '테스트 미용실',
          representativeName: '테스트 원장',
          businessRegistrationNumber: '000-00-00000',
          openedOn: '2026-01-01',
          businessDocPath: 'test/business-doc.pdf',
        },
        owner: { id: expect.any(String), name: '테스트 원장', phone: '000-0000-0000' },
        shop: {
          name: '테스트 미용실',
          category: 'hair',
          sido: '경기',
          sigungu: '안산시 단원구',
          naverPlaceUrl: 'https://naver.me/test1234',
        },
        payout: {
          bankCode: '088',
          accountLast4: '6789',
          accountHolder: '테스트 원장',
          pgSellerStatus: 'not_registered',
        },
      });
      expect(JSON.stringify(detail)).not.toContain('cipher');
      expect(detail?.history.map((h) => h.action)).toEqual(['shop.approve', 'shop.reject']);
      expect(detail?.history[1].memo).toBe('등록증이 흐려요');
    });
  });

  it('심사 기록에는 그 샵의 연결을 끊은 기록도 나오고, 다른 샵 연결의 기록은 나오지 않는다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      for (const { shopId } of [shop, other]) {
        const [member] = await tx
          .select({ id: shopMembers.id })
          .from(shopMembers)
          .where(eq(shopMembers.shopId, shopId));
        await tx.insert(adminActions).values({
          adminId: admin,
          action: 'shop_member.disconnect',
          targetType: 'shop_member',
          targetId: member.id,
          memo: shopId,
        });
      }
      const detail = await selectShopForReview(tx, shop.shopId);
      expect(detail?.history.map(({ action, memo }) => [action, memo])).toEqual([
        ['shop_member.disconnect', shop.shopId],
      ]);
    });
  });

  it('정산 계좌가 없는 샵은 payout null, 없는 샵은 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      expect((await selectShopForReview(tx, shop.shopId))?.payout).toBeNull();
      expect(await selectShopForReview(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('운영자 첫 화면: 게시를 멈춘 샵만 오래 멈춘 샵부터 limit곳 읽고, 전체 수도 준다', async () => {
    await withRollback(async (tx) => {
      // 다른 테스트의 샵이 같은 DB에 있을 수 있어서 전체 수는 넣기 전과의 차이로 보고,
      // 멈춘 시각은 다른 테스트보다 훨씬 이르게 넣어 내 샵이 앞에 오게 한다
      const before = await selectPublishPausedShops(tx, 3);
      const paused = (iso: string, name: string) =>
        createTestShop(tx, {
          status: 'approved',
          name,
          publishPausedAt: at(iso),
          publishPausedReason: '운영자 확인',
          publishPausedCode: 'shop_info_check',
        });
      const third = await paused('2001-01-03T00:00:00Z', '셋째로 멈춘 샵');
      const first = await paused('2001-01-01T00:00:00Z', '처음 멈춘 샵');
      await paused('2001-01-04T00:00:00Z', '넷째로 멈춘 샵');
      const second = await paused('2001-01-02T00:00:00Z', '둘째로 멈춘 샵');
      // 멈추지 않은 샵은 읽지 않는다
      await createTestShop(tx, { status: 'approved', name: '열린 샵' });

      expect(await selectPublishPausedShops(tx, 3)).toEqual({
        total: before.total + 4,
        shops: [
          { shopId: first.shopId, name: '처음 멈춘 샵', pausedAt: at('2001-01-01T00:00:00Z') },
          { shopId: second.shopId, name: '둘째로 멈춘 샵', pausedAt: at('2001-01-02T00:00:00Z') },
          { shopId: third.shopId, name: '셋째로 멈춘 샵', pausedAt: at('2001-01-03T00:00:00Z') },
        ],
      });
    });
  });
});

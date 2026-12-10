// 디자이너 목록 ①(S-414, 마이그레이션 0035, #793)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 디자이너 이름·직급·소개는 앞뒤 공백 없이 1자 이상, 정책 값(DESIGNER_NAME_MAX·TITLE_MAX·INTRO_MAX)까지다(DESIGNER-01의 DB 몫)
// - 한 샵에서 숨기지 않은 디자이너끼리 이름이 겹치지 않는다. 숨긴 디자이너·다른 샵과는 겹쳐도 된다
// - 메뉴·매물은 같은 샵 디자이너만 가리킨다. 시간대 서비스·부분 마감은 있는 디자이너만 가리킨다(같은 샵인지는 저장 함수가 본다)
// - 지금 데이터 옮기기(DESIGNER-05 ① 몫): 샵마다 같은 이름이 디자이너 한 명이 되고, 옮긴 뒤에도 "같은 묶음"이 그대로다.
//   다시 불러도 이미 있는 디자이너를 쓰고 빈 칸만 채운다(②가 바꾸기 직전에 한 번 더 부른다)
// 같은 시간 묶음 판단은 아직 이름으로 해서(②에서 바꾼다) 트리거 동작은 여기서 보지 않는다

import { randomUUID } from 'node:crypto';

import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  designers,
  menus,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { DESIGNER_INTRO_MAX, DESIGNER_NAME_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';

import { createTestShop, type TestShop, testSlot } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** 디자이너 한 명 넣기. 바꿀 값은 extra로 넘긴다 */
function addDesigner(
  t: TestTx,
  shopId: string,
  name: string,
  extra: Partial<typeof designers.$inferInsert> = {},
) {
  return t
    .insert(designers)
    .values({ shopId, name, sortOrder: 0, ...extra })
    .returning({ id: designers.id });
}

/** 이름이 든 메뉴 하나 더 넣기 */
async function addMenu(
  tx: TestTx,
  shopId: string,
  designerName: string | null,
  sortOrder: number,
  hiddenAt: Date | null = null,
) {
  const [menu] = await tx
    .insert(menus)
    .values({
      shopId,
      serviceType: 'cut',
      name: `커트 ${sortOrder}`,
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder,
      designerName,
      hiddenAt,
    })
    .returning({ id: menus.id });
  return menu.id;
}

/** 14~17시 게시중 시간대 하나 */
async function addWindow(tx: TestTx, shop: TestShop) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at('14:00'),
      endAt: at('17:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  return window.id;
}

function addWindowMenu(tx: TestTx, windowId: string, menuId: string, designerName: string | null) {
  return tx.insert(slotWindowMenus).values({
    windowId,
    menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20_000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14_000,
    designerName,
  });
}

function addBlock(
  tx: TestTx,
  shop: TestShop,
  windowId: string,
  designerName: string | null,
  start: string,
) {
  const [h, m] = start.split(':').map(Number);
  const end = `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return tx.insert(slotWindowBlocks).values({
    windowId,
    designerName,
    startAt: at(start),
    endAt: at(end),
    createdBy: shop.createdBy,
  });
}

const backfill = (tx: TestTx) => tx.execute(sql`select "designers_backfill_from_names"()`);

/** 네 표에서 그 샵들의 줄마다 (샵, 이름, 디자이너)를 모은다 */
async function namedRows(tx: TestTx, shopIds: string[]) {
  const fromMenus = await tx
    .select({ shopId: menus.shopId, name: menus.designerName, designerId: menus.designerId })
    .from(menus)
    .where(inArray(menus.shopId, shopIds));
  const fromSlots = await tx
    .select({ shopId: slots.shopId, name: slots.designerName, designerId: slots.designerId })
    .from(slots)
    .where(inArray(slots.shopId, shopIds));
  const fromWindowMenus = await tx
    .select({
      shopId: slotWindows.shopId,
      name: slotWindowMenus.designerName,
      designerId: slotWindowMenus.designerId,
    })
    .from(slotWindowMenus)
    .innerJoin(slotWindows, eq(slotWindows.id, slotWindowMenus.windowId))
    .where(inArray(slotWindows.shopId, shopIds));
  const fromBlocks = await tx
    .select({
      shopId: slotWindows.shopId,
      name: slotWindowBlocks.designerName,
      designerId: slotWindowBlocks.designerId,
    })
    .from(slotWindowBlocks)
    .innerJoin(slotWindows, eq(slotWindows.id, slotWindowBlocks.windowId))
    .where(inArray(slotWindows.shopId, shopIds));
  return [...fromMenus, ...fromSlots, ...fromWindowMenus, ...fromBlocks];
}

/** 그 샵들의 디자이너 (이름, 순서, 숨김) 목록. 순서대로 */
async function designerList(tx: TestTx, shopId: string) {
  const rows = await tx
    .select({
      id: designers.id,
      name: designers.name,
      sortOrder: designers.sortOrder,
      hiddenAt: designers.hiddenAt,
    })
    .from(designers)
    .where(eq(designers.shopId, shopId))
    .orderBy(designers.sortOrder);
  return rows.map((r) => ({ name: r.name, sortOrder: r.sortOrder, hidden: r.hiddenAt !== null }));
}

describeDb('디자이너 목록 ① (실제 DB)', () => {
  afterAll(closeTestDb);

  it('디자이너 이름·직급·소개는 앞뒤 공백 없이 1자 이상, 정책 값 길이까지다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const name = (value: string) => (t: TestTx) => addDesigner(t, shopId, value);
      const title = (value: string) => (t: TestTx) =>
        addDesigner(t, shopId, `직급${value.length}`, { title: value });
      const intro = (value: string) => (t: TestTx) =>
        addDesigner(t, shopId, `소개${value.length}`, { intro: value });

      for (const bad of ['', ' 지수', '지수 ', '가'.repeat(DESIGNER_NAME_MAX + 1)]) {
        expect(await violatedConstraint(tx, name(bad)), bad).toBe('designers_name_check');
      }
      for (const bad of ['', ' 실장', '실장 ', '가'.repeat(DESIGNER_TITLE_MAX + 1)]) {
        expect(await violatedConstraint(tx, title(bad)), bad).toBe('designers_title_check');
      }
      for (const bad of ['', ' 소개', '소개 ', '가'.repeat(DESIGNER_INTRO_MAX + 1)]) {
        expect(await violatedConstraint(tx, intro(bad)), bad.slice(0, 5)).toBe(
          'designers_intro_check',
        );
      }

      // 한도 그대로는 된다(한글도 한 글자로 센다). 직급·소개는 비워도 된다
      expect(await violatedConstraint(tx, name('가'.repeat(DESIGNER_NAME_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, title('가'.repeat(DESIGNER_TITLE_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, intro('가'.repeat(DESIGNER_INTRO_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, name('지수 실장'))).toBeUndefined();
    });
  });

  it('한 샵에서 숨기지 않은 디자이너끼리 이름이 겹치지 않고, 숨긴 디자이너·다른 샵과는 겹쳐도 된다', async () => {
    await withRollback(async (tx) => {
      const shopA = await createTestShop(tx);
      const shopB = await createTestShop(tx);
      await addDesigner(tx, shopA.shopId, '지수');

      expect(await violatedConstraint(tx, (t) => addDesigner(t, shopA.shopId, '지수'))).toBe(
        'designers_shop_id_name_visible_unique',
      );
      expect(
        await violatedConstraint(tx, (t) =>
          addDesigner(t, shopA.shopId, '지수', { hiddenAt: new Date() }),
        ),
      ).toBeUndefined();
      expect(
        await violatedConstraint(tx, (t) => addDesigner(t, shopB.shopId, '지수')),
      ).toBeUndefined();

      // 숨긴 디자이너를 다시 보이게 하면 같은 이름의 보이는 디자이너와 겹쳐서 막힌다
      expect(
        await violatedConstraint(tx, (t) =>
          t
            .update(designers)
            .set({ hiddenAt: null })
            .where(and(eq(designers.shopId, shopA.shopId), isNotNull(designers.hiddenAt))),
        ),
      ).toBe('designers_shop_id_name_visible_unique');
    });
  });

  it('메뉴·매물은 같은 샵 디자이너만, 시간대 서비스·부분 마감은 있는 디자이너만 가리킨다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const [mine] = await addDesigner(tx, shop.shopId, '지수');
      const [theirs] = await addDesigner(tx, other.shopId, '지수');
      const windowId = await addWindow(tx, shop);
      const missing = randomUUID();

      const setMenu = (designerId: string) => (t: TestTx) =>
        t.update(menus).set({ designerId }).where(eq(menus.id, shop.menuId));
      const addSlot = (designerId: string, start: string, end: string) => (t: TestTx) =>
        t.insert(slots).values(testSlot(shop, start, end, { designerId }));

      expect(await violatedConstraint(tx, setMenu(theirs.id))).toBe('menus_shop_designer_fk');
      expect(await violatedConstraint(tx, addSlot(theirs.id, '10:00', '11:00'))).toBe(
        'slots_shop_designer_fk',
      );
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(slotWindowMenus).values({
            windowId,
            menuId: shop.menuId,
            serviceType: 'cut',
            menuName: '커트',
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
            designerId: missing,
          }),
        ),
      ).toBe('slot_window_menus_designer_id_designers_id_fk');
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(slotWindowBlocks).values({
            windowId,
            designerId: missing,
            startAt: at('14:00'),
            endAt: at('15:00'),
            createdBy: shop.createdBy,
          }),
        ),
      ).toBe('slot_window_blocks_designer_id_designers_id_fk');

      // 같은 샵 디자이너는 된다
      expect(await violatedConstraint(tx, setMenu(mine.id))).toBeUndefined();
      expect(await violatedConstraint(tx, addSlot(mine.id, '10:00', '11:00'))).toBeUndefined();
    });
  });

  it('옮기기: 샵마다 같은 이름이 디자이너 한 명이 되고, 옮긴 뒤에도 같은 묶음이 그대로다(DESIGNER-05 ①)', async () => {
    await withRollback(async (tx) => {
      // 샵 A: 보이는 메뉴에 민호(순서 1)·지수(순서 2), 숨긴 메뉴에만 서연, 지난 매물에만 하늘, 부분 마감에만 도윤
      const shopA = await createTestShop(tx, { status: 'approved' });
      const jisuMenu = await addMenu(tx, shopA.shopId, '지수', 2);
      await addMenu(tx, shopA.shopId, '민호', 1);
      await addMenu(tx, shopA.shopId, '지수', 3);
      await addMenu(tx, shopA.shopId, '서연', 4, new Date('2026-10-01T00:00:00+09:00'));
      await tx
        .insert(slots)
        .values([
          testSlot(shopA, '09:00', '10:00', { designerName: '지수' }),
          testSlot(shopA, '10:00', '11:00', { designerName: '민호' }),
          testSlot(shopA, '11:00', '12:00'),
          testSlot(shopA, '12:00', '13:00', { designerName: '하늘' }),
        ]);
      const windowA = await addWindow(tx, shopA);
      await addWindowMenu(tx, windowA, shopA.menuId, null);
      await addWindowMenu(tx, windowA, jisuMenu, '지수');
      await addBlock(tx, shopA, windowA, '지수', '14:00');
      await addBlock(tx, shopA, windowA, '도윤', '15:00');
      await addBlock(tx, shopA, windowA, null, '16:00');
      // 샵 B(반려된 샵도 옮긴다): 같은 이름 지수는 샵 A와 다른 사람이다
      const shopB = await createTestShop(tx, { status: 'rejected' });
      await addMenu(tx, shopB.shopId, '지수', 1);
      await tx.insert(slots).values(testSlot(shopB, '09:00', '10:00', { designerName: '지수' }));
      const shopIds = [shopA.shopId, shopB.shopId];

      await backfill(tx);

      // 보이는 디자이너는 메뉴 순서대로, 숨긴 디자이너(숨긴 메뉴·지난 매물·부분 마감에만 있는 이름)는 그 뒤에 이름 순
      expect(await designerList(tx, shopA.shopId)).toEqual([
        { name: '민호', sortOrder: 0, hidden: false },
        { name: '지수', sortOrder: 1, hidden: false },
        { name: '도윤', sortOrder: 2, hidden: true },
        { name: '서연', sortOrder: 3, hidden: true },
        { name: '하늘', sortOrder: 4, hidden: true },
      ]);
      expect(await designerList(tx, shopB.shopId)).toEqual([
        { name: '지수', sortOrder: 0, hidden: false },
      ]);

      const allDesigners = await tx
        .select({ id: designers.id, shopId: designers.shopId, name: designers.name })
        .from(designers)
        .where(inArray(designers.shopId, shopIds));
      const byId = new Map(allDesigners.map((d) => [d.id, d]));
      const rows = await namedRows(tx, shopIds);
      // 메뉴 7(샵마다 기본 메뉴 하나 포함) + 매물 5 + 시간대 서비스 2 + 부분 마감 3
      expect(rows).toHaveLength(17);
      for (const row of rows) {
        // 이름이 비면 '정하지 않음', 이름이 있으면 같은 샵·같은 이름의 디자이너
        if (row.name === null) {
          expect(row.designerId, JSON.stringify(row)).toBeNull();
        } else {
          expect(byId.get(row.designerId ?? ''), JSON.stringify(row)).toMatchObject({
            shopId: row.shopId,
            name: row.name,
          });
        }
      }
      // 같은 묶음(같은 샵에서 이름이 같거나 한쪽이 빔)이 옮긴 뒤(디자이너가 같거나 한쪽이 빔)와 모든 짝에서 같다
      for (const a of rows) {
        for (const b of rows) {
          if (a.shopId !== b.shopId) continue;
          const byName = a.name === null || b.name === null || a.name === b.name;
          const byDesigner =
            a.designerId === null || b.designerId === null || a.designerId === b.designerId;
          expect(byDesigner, `${JSON.stringify(a)} ↔ ${JSON.stringify(b)}`).toBe(byName);
        }
      }
    });
  });

  it('옮기기를 다시 부르면 이미 있는 디자이너(보이는 쪽 먼저)를 쓰고 빈 칸만 채운다(① 뒤 이름만 저장된 줄)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      await addMenu(tx, shop.shopId, '지수', 1);
      await addMenu(tx, shop.shopId, '하늘', 2, new Date('2026-10-01T00:00:00+09:00'));
      await tx.insert(slots).values(testSlot(shop, '09:00', '10:00', { designerName: '지수' }));
      await backfill(tx);
      const before = await tx
        .select({ id: designers.id, name: designers.name, sortOrder: designers.sortOrder })
        .from(designers)
        .where(eq(designers.shopId, shop.shopId))
        .orderBy(designers.sortOrder);
      const jisu = before.find((d) => d.name === '지수');
      const haneul = before.find((d) => d.name === '하늘');

      // 같은 이름의 숨긴 디자이너가 하나 더 있어도 보이는 디자이너에 잇는다
      await addDesigner(tx, shop.shopId, '지수', { sortOrder: 9, hiddenAt: new Date() });
      // ① 뒤 ② 전에 이름만 저장된 줄들: 있는 이름(지수·하늘), 새 이름(유나, 보이는 메뉴)
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00', { designerName: '지수' }),
          testSlot(shop, '11:00', '12:00', { designerName: '하늘' }),
        ]);
      await addMenu(tx, shop.shopId, '유나', 3);

      await backfill(tx);
      await backfill(tx);

      const after = await tx
        .select({
          id: designers.id,
          name: designers.name,
          sortOrder: designers.sortOrder,
          hidden: sql<boolean>`${designers.hiddenAt} is not null`,
        })
        .from(designers)
        .where(eq(designers.shopId, shop.shopId))
        .orderBy(designers.sortOrder);
      // 있던 디자이너는 그대로, 새 이름만 맨 뒤에 하나 생긴다
      expect(after.map(({ name, sortOrder, hidden }) => ({ name, sortOrder, hidden }))).toEqual([
        { name: '지수', sortOrder: 0, hidden: false },
        { name: '하늘', sortOrder: 1, hidden: true },
        { name: '지수', sortOrder: 9, hidden: true },
        { name: '유나', sortOrder: 10, hidden: false },
      ]);
      expect(after.slice(0, 2).map((d) => d.id)).toEqual([jisu?.id, haneul?.id]);

      const slotRows = await tx
        .select({ name: slots.designerName, designerId: slots.designerId })
        .from(slots)
        .where(eq(slots.shopId, shop.shopId));
      for (const row of slotRows) {
        expect(row.designerId, row.name ?? '').toBe(row.name === '지수' ? jisu?.id : haneul?.id);
      }
    });
  });

  it('옮기기 함수는 Supabase API로 부르지 못한다(PUBLIC 실행 권한 없음)', async () => {
    await withRollback(async (tx) => {
      const [row] = await tx.execute<{ acl: string[] | null }>(
        sql`select proacl::text[] as acl from pg_proc where proname = 'designers_backfill_from_names'`,
      );
      // PUBLIC 권한은 '=X/소유자'처럼 '='로 시작한다. 권한을 한 번도 바꾸지 않았으면 null(= PUBLIC 실행 가능)이다
      expect(row.acl).not.toBeNull();
      expect(row.acl?.filter((entry) => entry.startsWith('='))).toEqual([]);
    });
  });
});

// 디자이너 더하기·고치기·순서가 그 샵 디자이너만 약속대로 바꾸는지 실제 DB로 본다(S-414, DESIGNER-01·02).
// 이름을 바꾸면 메뉴와 판매 전 매물의 이름만 같이 바뀌는 것도 본다(DESIGNER-04).
// 디자이너 본인은 자기 디자이너의 직급·소개만 고친다(S-415, DESIGNER-08).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  designers,
  menus,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestShop,
  designerNamed,
  type TestShop,
  testSlot,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import {
  designerNameFailure,
  insertDesigner,
  saveDesignerOrder,
  selectDesignerProfile,
  selectDesigners,
  updateDesigner,
  updateDesignerProfile,
} from './designer-store';
import type { DesignerValues } from './designers';

afterAll(closeTestDb);

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('12:00');

const values = (name: string, extra: Partial<DesignerValues> = {}): DesignerValues => ({
  name,
  title: null,
  intro: null,
  ...extra,
});

/** 디자이너를 더하고 id를 돌려준다 */
async function add(tx: TestTx, shopId: string, name: string, photoPath: string | null = null) {
  return insertDesigner(tx, shopId, values(name), photoPath);
}

const listOf = async (tx: TestTx, shopId: string) =>
  (await selectDesigners(tx, shopId)).map(
    (designer) => `${designer.name}${designer.hidden ? '(숨김)' : ''}`,
  );

/** 그 디자이너의 서비스 한 줄(menuName)이 든 시간대. 기본은 게시중. 시간대 id를 돌려준다 */
async function addWindow(
  tx: TestTx,
  shop: TestShop,
  menuName: string,
  start: string,
  end: string,
  designer: { designerName: string | null; designerId: string | null },
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at(start),
      endAt: at(end),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values({
    windowId: window.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName,
    listPrice: 20_000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14_000,
    ...designer,
  });
  return window.id;
}

describeDb('매장 설정 > 디자이너 (실제 DB)', () => {
  it('새 디자이너는 보이는 목록 맨 뒤에 붙고, 숨긴 디자이너는 목록 뒤에 따로 온다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await add(tx, shop.shopId, '민지');
      await tx.insert(designers).values({
        shopId: shop.shopId,
        name: '예전 디자이너',
        sortOrder: 5,
        hiddenAt: new Date('2026-11-01T00:00:00+09:00'),
      });
      await add(tx, shop.shopId, '수진', 'shop-images-path.jpg');

      expect(await listOf(tx, shop.shopId)).toEqual(['민지', '수진', '예전 디자이너(숨김)']);
      const [, sujin] = await selectDesigners(tx, shop.shopId);
      expect(sujin).toMatchObject({ title: null, intro: null, photoPath: 'shop-images-path.jpg' });
      // 다른 샵 목록에는 나오지 않는다
      const other = await createTestShop(tx);
      expect(await listOf(tx, other.shopId)).toEqual([]);
    });
  });

  it('보이는 디자이너와 이름이 겹치면 NAME_TAKEN이고, 숨긴 디자이너·다른 샵과는 겹쳐도 된다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await add(tx, shop.shopId, '민지');
      await tx.insert(designers).values({
        shopId: shop.shopId,
        name: '수진',
        sortOrder: 1,
        hiddenAt: new Date('2026-11-01T00:00:00+09:00'),
      });

      // 겹친 저장은 오류가 나고(저장 함수가 트랜잭션 밖에서 잡는다), 잡으면 NAME_TAKEN이다
      const error = await tx
        .transaction((inner) => insertDesigner(inner, shop.shopId, values('민지'), null))
        .catch((caught: unknown) => caught);
      expect(designerNameFailure(error)).toMatchObject({ code: 'NAME_TAKEN' });
      await add(tx, shop.shopId, '수진');
      const other = await createTestShop(tx);
      await add(tx, other.shopId, '민지');
      expect(await listOf(tx, shop.shopId)).toEqual(['민지', '수진', '수진(숨김)']);
      expect(await listOf(tx, other.shopId)).toEqual(['민지']);
    });
  });

  it('직급·소개와 사진을 고치고, 사진을 바꾸거나 빼면 예전 사진 경로를 돌려준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const id = await add(tx, shop.shopId, '민지', 'old.jpg');

      const kept = await updateDesigner(
        tx,
        shop.shopId,
        id,
        values('민지', { title: '실장', intro: '펌 10년' }),
        { kind: 'keep' },
        NOW,
      );
      expect(kept).toEqual({ ok: true, data: { replacedPhotoPath: null } });
      expect(await selectDesigners(tx, shop.shopId)).toMatchObject([
        { name: '민지', title: '실장', intro: '펌 10년', photoPath: 'old.jpg' },
      ]);

      const set = await updateDesigner(
        tx,
        shop.shopId,
        id,
        values('민지'),
        { kind: 'set', path: 'new.jpg', consent: true },
        NOW,
      );
      expect(set).toEqual({ ok: true, data: { replacedPhotoPath: 'old.jpg' } });

      const removed = await updateDesigner(
        tx,
        shop.shopId,
        id,
        values('민지'),
        { kind: 'remove' },
        NOW,
      );
      expect(removed).toEqual({ ok: true, data: { replacedPhotoPath: 'new.jpg' } });
      expect(await selectDesigners(tx, shop.shopId)).toMatchObject([
        { title: null, intro: null, photoPath: null },
      ]);
    });
  });

  it('이름을 바꾸면 메뉴와 시작 전 판매 전 매물·끝나지 않은 시간대의 이름이 같이 바뀌고, 예약·지난·마감·취소 매물과 부분 마감은 그때 이름 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const id = await add(tx, shop.shopId, '민지');
      const minji = { designerName: '민지', designerId: id };
      const sujin = await designerNamed(tx, shop.shopId, '수진');
      await tx.update(menus).set(minji).where(eq(menus.id, shop.menuId));
      await tx.insert(menus).values({
        shopId: shop.shopId,
        serviceType: 'cut',
        name: '숨긴 커트',
        listPrice: 20_000,
        durationMinutes: 60,
        sortOrder: 1,
        hiddenAt: at('08:00'),
        ...minji,
      });

      // 기준 시각은 12시다. 메뉴 이름에 무엇인지 적어 바뀐 뒤 이름과 같이 본다
      const listing = (
        menuName: string,
        start: string,
        end: string,
        extra: Partial<typeof slots.$inferInsert> = {},
      ) => testSlot(shop, start, end, { menuName, ...minji, ...extra });
      await tx.insert(slots).values([
        listing('시작 지남', '09:00', '10:00'),
        listing('예약됨', '13:00', '14:00', { status: 'reserved' }),
        listing('게시중', '14:00', '15:00'),
        listing('게시예정', '15:00', '16:00', { status: 'scheduled' }),
        listing('결제 중', '16:00', '17:00', {
          holdCustomerId: customerId,
          holdExpiresAt: at('12:10'),
        }),
        listing('마감', '17:00', '18:00', {
          status: 'closed',
          closeReason: 'other_channel',
          closedAt: at('08:00'),
        }),
        listing('취소', '18:00', '19:00', { status: 'cancelled' }),
        listing('수진 매물', '19:00', '20:00', sujin),
        listing('정하지 않음', '20:00', '21:00', { designerName: null, designerId: null }),
      ]);
      await addWindow(tx, shop, '끝난 시간대', '08:00', '11:00', minji);
      await addWindow(tx, shop, '진행 중 시간대', '11:00', '13:00', minji);
      const open = await addWindow(tx, shop, '게시예정 시간대', '14:00', '17:00', minji, {
        status: 'scheduled',
      });
      await addWindow(tx, shop, '마감한 시간대', '14:00', '17:00', minji, {
        status: 'closed',
        closeReason: 'other',
        closedAt: at('08:00'),
      });
      await addWindow(tx, shop, '수진 시간대', '14:00', '17:00', sujin);
      await tx.insert(slotWindowBlocks).values({
        windowId: open,
        startAt: at('14:00'),
        endAt: at('15:00'),
        createdBy: shop.createdBy,
        ...minji,
      });

      const renamed = await updateDesigner(
        tx,
        shop.shopId,
        id,
        values('민지 원장'),
        { kind: 'keep' },
        NOW,
      );
      expect(renamed).toEqual({ ok: true, data: { replacedPhotoPath: null } });

      expect(
        await tx
          .select({ name: menus.name, designer: menus.designerName, id: menus.designerId })
          .from(menus)
          .where(eq(menus.shopId, shop.shopId))
          .orderBy(menus.sortOrder),
      ).toEqual([
        { name: '커트', designer: '민지 원장', id },
        { name: '숨긴 커트', designer: '민지 원장', id },
      ]);
      const slotRows = await tx
        .select({ name: slots.menuName, designer: slots.designerName, id: slots.designerId })
        .from(slots)
        .where(eq(slots.shopId, shop.shopId))
        .orderBy(slots.startAt);
      expect(slotRows.map((row) => [row.name, row.designer])).toEqual([
        ['시작 지남', '민지'],
        ['예약됨', '민지'],
        ['게시중', '민지 원장'],
        ['게시예정', '민지 원장'],
        ['결제 중', '민지 원장'],
        ['마감', '민지'],
        ['취소', '민지'],
        ['수진 매물', '수진'],
        ['정하지 않음', null],
      ]);
      // 이름만 바뀌고 디자이너는 그대로다(같은 시간 묶음이 바뀌지 않는다)
      expect(slotRows.slice(0, 7).every((row) => row.id === id)).toBe(true);
      const windowRows = await tx
        .select({ name: slotWindowMenus.menuName, designer: slotWindowMenus.designerName })
        .from(slotWindowMenus)
        .innerJoin(slotWindows, eq(slotWindows.id, slotWindowMenus.windowId))
        .where(eq(slotWindows.shopId, shop.shopId));
      expect(new Map(windowRows.map((row) => [row.name, row.designer]))).toEqual(
        new Map([
          ['끝난 시간대', '민지'],
          ['진행 중 시간대', '민지 원장'],
          ['게시예정 시간대', '민지 원장'],
          ['마감한 시간대', '민지'],
          ['수진 시간대', '수진'],
        ]),
      );
      expect(
        await tx
          .select({ designer: slotWindowBlocks.designerName })
          .from(slotWindowBlocks)
          .where(eq(slotWindowBlocks.windowId, open)),
      ).toEqual([{ designer: '민지' }]);
    });
  });

  it('이름을 바꿔도 이름이 같은 다른 샵 디자이너의 메뉴·매물은 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const id = await add(tx, shop.shopId, '민지');
      const others = await designerNamed(tx, other.shopId, '민지');
      await tx.update(menus).set(others).where(eq(menus.id, other.menuId));
      await tx.insert(slots).values(testSlot(other, '14:00', '15:00', others));

      await updateDesigner(tx, shop.shopId, id, values('민지 원장'), { kind: 'keep' }, NOW);

      const [menu] = await tx
        .select({ designer: menus.designerName })
        .from(menus)
        .where(eq(menus.id, other.menuId));
      const [slot] = await tx
        .select({ designer: slots.designerName })
        .from(slots)
        .where(eq(slots.shopId, other.shopId));
      expect([menu.designer, slot.designer]).toEqual(['민지', '민지']);
    });
  });

  it('바꾼 이름이 다른 보이는 디자이너와 겹치면 NAME_TAKEN', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await add(tx, shop.shopId, '민지');
      const id = await add(tx, shop.shopId, '수진');
      const error = await tx
        .transaction((inner) =>
          updateDesigner(inner, shop.shopId, id, values('민지'), { kind: 'keep' }, NOW),
        )
        .catch((caught: unknown) => caught);
      expect(designerNameFailure(error)).toMatchObject({ code: 'NAME_TAKEN' });
      // 다른 오류는 그대로 다시 던진다
      expect(() => designerNameFailure(new Error('다른 오류'))).toThrow('다른 오류');
    });
  });

  it('다른 샵 디자이너와 숨긴 디자이너는 고치지 못한다(DESIGNER_NOT_FOUND)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const othersDesigner = await add(tx, other.shopId, '민지');
      const [hidden] = await tx
        .insert(designers)
        .values({
          shopId: shop.shopId,
          name: '예전 디자이너',
          sortOrder: 0,
          hiddenAt: new Date('2026-11-01T00:00:00+09:00'),
        })
        .returning({ id: designers.id });

      for (const id of [othersDesigner, hidden.id]) {
        const result = await updateDesigner(
          tx,
          shop.shopId,
          id,
          values('바꿈'),
          { kind: 'remove' },
          NOW,
        );
        expect(result).toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
      }
      expect(await listOf(tx, other.shopId)).toEqual(['민지']);
      expect(await listOf(tx, shop.shopId)).toEqual(['예전 디자이너(숨김)']);
    });
  });

  it('디자이너 본인 저장은 그 디자이너의 직급·소개만 바꾸고, 이름·사진·메뉴에 적힌 이름은 그대로다(DESIGNER-08)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const minji = await insertDesigner(
        tx,
        shop.shopId,
        values('민지', { title: '디자이너', intro: '예전 소개' }),
        `${shop.shopId}/photo.jpg`,
      );
      const sujin = await add(tx, shop.shopId, '수진');
      await tx
        .update(menus)
        .set({ designerId: minji, designerName: '민지' })
        .where(eq(menus.id, shop.menuId));

      const result = await updateDesignerProfile(
        tx,
        shop.shopId,
        minji,
        { title: '실장', intro: '펌을 잘해요' },
        { kind: 'keep' },
      );
      expect(result).toEqual({ ok: true, data: { replacedPhotoPath: null } });
      expect(await selectDesignerProfile(tx, shop.shopId, minji)).toEqual({
        id: minji,
        name: '민지',
        title: '실장',
        intro: '펌을 잘해요',
        photoPath: `${shop.shopId}/photo.jpg`,
      });
      const [menu] = await tx
        .select({ designerName: menus.designerName })
        .from(menus)
        .where(eq(menus.id, shop.menuId));
      expect(menu.designerName).toBe('민지');
      // 같은 샵 다른 디자이너는 그대로다
      expect(await selectDesignerProfile(tx, shop.shopId, sujin)).toMatchObject({
        title: null,
        intro: null,
      });

      // 비우면 없음(null)으로 저장한다
      await updateDesignerProfile(
        tx,
        shop.shopId,
        minji,
        { title: null, intro: null },
        { kind: 'keep' },
      );
      expect(await selectDesignerProfile(tx, shop.shopId, minji)).toMatchObject({
        title: null,
        intro: null,
      });
    });
  });

  it('디자이너 본인이 사진을 바꾸거나 빼면 예전 사진 경로를 돌려주고, 이름·메뉴의 이름은 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const old = `${shop.shopId}/old.jpg`;
      const minji = await insertDesigner(tx, shop.shopId, values('민지'), old);
      const next = `${shop.shopId}/designers/${minji}/new.jpg`;

      // 새 사진: 예전 사진 경로를 돌려준다(부르는 쪽이 지운다)
      expect(
        await updateDesignerProfile(
          tx,
          shop.shopId,
          minji,
          { title: '실장', intro: null },
          { kind: 'set', path: next, consent: false },
        ),
      ).toEqual({ ok: true, data: { replacedPhotoPath: old } });
      expect(await selectDesignerProfile(tx, shop.shopId, minji)).toMatchObject({
        name: '민지',
        title: '실장',
        photoPath: next,
      });

      // 같은 사진을 다시 저장하면 지울 것이 없다
      expect(
        await updateDesignerProfile(
          tx,
          shop.shopId,
          minji,
          { title: '실장', intro: null },
          { kind: 'set', path: next, consent: false },
        ),
      ).toEqual({ ok: true, data: { replacedPhotoPath: null } });

      // 빼기: 사진이 없어지고 뺀 사진 경로를 돌려준다
      expect(
        await updateDesignerProfile(
          tx,
          shop.shopId,
          minji,
          { title: '실장', intro: null },
          { kind: 'remove' },
        ),
      ).toEqual({ ok: true, data: { replacedPhotoPath: next } });
      expect(await selectDesignerProfile(tx, shop.shopId, minji)).toMatchObject({
        photoPath: null,
      });

      // 사진이 없을 때 빼기는 지울 것이 없다
      expect(
        await updateDesignerProfile(
          tx,
          shop.shopId,
          minji,
          { title: '실장', intro: null },
          { kind: 'remove' },
        ),
      ).toEqual({ ok: true, data: { replacedPhotoPath: null } });
    });
  });

  it('디자이너 본인 저장도 다른 샵 디자이너와 숨긴 디자이너는 고치지 못하고 읽지도 못한다(DESIGNER_NOT_FOUND)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const othersDesigner = await add(tx, other.shopId, '민지');
      const [hidden] = await tx
        .insert(designers)
        .values({
          shopId: shop.shopId,
          name: '예전 디자이너',
          sortOrder: 0,
          hiddenAt: new Date('2026-11-01T00:00:00+09:00'),
        })
        .returning({ id: designers.id });

      for (const id of [othersDesigner, hidden.id]) {
        const result = await updateDesignerProfile(
          tx,
          shop.shopId,
          id,
          { title: '바꿈', intro: null },
          { kind: 'remove' },
        );
        expect(result).toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
        expect(await selectDesignerProfile(tx, shop.shopId, id)).toBeNull();
      }
      expect(await selectDesignerProfile(tx, other.shopId, othersDesigner)).toMatchObject({
        title: null,
      });
      const [stillHidden] = await tx
        .select({ title: designers.title })
        .from(designers)
        .where(eq(designers.id, hidden.id));
      expect(stillHidden.title).toBeNull();
    });
  });

  it('순서는 보이는 디자이너 전체 목록으로만 바꾸고, 빠지거나 다른 샵·숨긴 디자이너가 섞이면 저장하지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const minji = await add(tx, shop.shopId, '민지');
      const sujin = await add(tx, shop.shopId, '수진');
      const jisu = await add(tx, shop.shopId, '지수');
      const [hidden] = await tx
        .insert(designers)
        .values({
          shopId: shop.shopId,
          name: '예전 디자이너',
          sortOrder: 9,
          hiddenAt: new Date('2026-11-01T00:00:00+09:00'),
        })
        .returning({ id: designers.id });
      const other = await createTestShop(tx);
      const othersDesigner = await add(tx, other.shopId, '하늘');

      expect(await saveDesignerOrder(tx, shop.shopId, [jisu, minji, sujin])).toBe(true);
      expect(await listOf(tx, shop.shopId)).toEqual([
        '지수',
        '민지',
        '수진',
        '예전 디자이너(숨김)',
      ]);

      for (const ids of [
        [jisu, minji],
        [jisu, minji, sujin, hidden.id],
        [jisu, minji, othersDesigner],
        [jisu, jisu, minji],
      ]) {
        expect(await saveDesignerOrder(tx, shop.shopId, ids)).toBe(false);
      }
      expect(await listOf(tx, shop.shopId)).toEqual([
        '지수',
        '민지',
        '수진',
        '예전 디자이너(숨김)',
      ]);
    });
  });
});

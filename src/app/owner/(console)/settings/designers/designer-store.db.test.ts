// 디자이너 더하기·고치기·순서가 그 샵 디자이너만 약속대로 바꾸는지 실제 DB로 본다(S-414, DESIGNER-01·02).
// 메뉴·매물 등이 쓰는 이름은 아직 바꾸지 못하는 것도 본다(이름 바꾸기는 연결 33 다음 PR).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { designers, menus, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import {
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
  selectDesigners,
  updateDesigner,
} from './designer-store';
import type { DesignerValues } from './designers';

afterAll(closeTestDb);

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

/** 14~17시 게시중 시간대에 그 이름의 서비스 한 줄 */
async function addWindowMenu(tx: TestTx, shop: TestShop, designerName: string) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date('2026-11-01T14:00:00+09:00'),
      endAt: new Date('2026-11-01T17:00:00+09:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values({
    windowId: window.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20_000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14_000,
    ...(await designerNamed(tx, shop.shopId, designerName)),
  });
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
      );
      expect(kept).toEqual({ ok: true, data: { replacedPhotoPath: null } });
      expect(await selectDesigners(tx, shop.shopId)).toMatchObject([
        { name: '민지', title: '실장', intro: '펌 10년', photoPath: 'old.jpg' },
      ]);

      const set = await updateDesigner(tx, shop.shopId, id, values('민지'), {
        kind: 'set',
        path: 'new.jpg',
        consent: true,
      });
      expect(set).toEqual({ ok: true, data: { replacedPhotoPath: 'old.jpg' } });

      const removed = await updateDesigner(tx, shop.shopId, id, values('민지'), {
        kind: 'remove',
      });
      expect(removed).toEqual({ ok: true, data: { replacedPhotoPath: 'new.jpg' } });
      expect(await selectDesigners(tx, shop.shopId)).toMatchObject([
        { title: null, intro: null, photoPath: null },
      ]);
    });
  });

  it('아무도 쓰지 않는 이름은 바꿀 수 있고, 메뉴·매물·시간대 서비스가 쓰는 이름은 NAME_LOCKED로 막는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const fresh = await add(tx, shop.shopId, '민지');
      const onMenu = await add(tx, shop.shopId, '수진');
      const onSlot = await add(tx, shop.shopId, '지수');
      const onWindow = await add(tx, shop.shopId, '하늘');
      const byId = await add(tx, shop.shopId, '보라');
      await tx
        .update(menus)
        .set(await designerNamed(tx, shop.shopId, '수진'))
        .where(eq(menus.id, shop.menuId));
      await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00', await designerNamed(tx, shop.shopId, '지수')));
      await addWindowMenu(tx, shop, '하늘');
      // 이름은 다르지만 디자이너 칸이 이 디자이너를 가리키는 매물(마이그레이션이 이은 것)
      await tx
        .insert(slots)
        .values(testSlot(shop, '12:00', '13:00', { designerName: '보라 실장', designerId: byId }));

      expect(
        (await selectDesigners(tx, shop.shopId)).map((designer) => [
          designer.name,
          designer.nameLocked,
        ]),
      ).toEqual([
        ['민지', false],
        ['수진', true],
        ['지수', true],
        ['하늘', true],
        ['보라', true],
      ]);

      const renamed = await updateDesigner(tx, shop.shopId, fresh, values('민지 실장'), {
        kind: 'keep',
      });
      expect(renamed.ok).toBe(true);
      for (const id of [onMenu, onSlot, onWindow, byId]) {
        const locked = await updateDesigner(tx, shop.shopId, id, values('새 이름'), {
          kind: 'keep',
        });
        expect(locked).toMatchObject({ ok: false, error: { code: 'NAME_LOCKED' } });
      }
      // 이름을 그대로 두면 쓰이는 디자이너도 직급은 고칠 수 있다
      const titled = await updateDesigner(
        tx,
        shop.shopId,
        onMenu,
        values('수진', { title: '원장' }),
        { kind: 'keep' },
      );
      expect(titled.ok).toBe(true);
      expect(await listOf(tx, shop.shopId)).toEqual(['민지 실장', '수진', '지수', '하늘', '보라']);
    });
  });

  it('다른 샵 디자이너는 쓰는 이름이 같아도 잠그지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      await tx
        .update(menus)
        .set(await designerNamed(tx, other.shopId, '민지'))
        .where(eq(menus.id, other.menuId));
      const id = await add(tx, shop.shopId, '민지');
      expect((await selectDesigners(tx, shop.shopId))[0].nameLocked).toBe(false);
      const renamed = await updateDesigner(tx, shop.shopId, id, values('민지 원장'), {
        kind: 'keep',
      });
      expect(renamed.ok).toBe(true);
    });
  });

  it('바꾼 이름이 다른 보이는 디자이너와 겹치면 NAME_TAKEN', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await add(tx, shop.shopId, '민지');
      const id = await add(tx, shop.shopId, '수진');
      const error = await tx
        .transaction((inner) =>
          updateDesigner(inner, shop.shopId, id, values('민지'), { kind: 'keep' }),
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
        const result = await updateDesigner(tx, shop.shopId, id, values('바꿈'), {
          kind: 'remove',
        });
        expect(result).toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
      }
      expect(await listOf(tx, other.shopId)).toEqual(['민지']);
      expect(await listOf(tx, shop.shopId)).toEqual(['예전 디자이너(숨김)']);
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

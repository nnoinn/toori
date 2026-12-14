// 매물 등록·수정 화면이 손님 카드 미리보기(#839 ①)에 쓸 샵 값을 실제 DB에서 맞게 읽는지 본다.
// 사진은 손님 목록처럼 대표 사진(main) 중 순서가 첫째인 것이다. TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사)

import { afterAll, expect, it } from 'vitest';

import { shopImages } from '@/db/schema';

import { createTestShop } from '../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../tests/db/test-db';
import { selectPreviewShopRow } from './slot-form-data';

afterAll(closeTestDb);

describeDb('매물 화면 손님 카드 미리보기의 샵 값 (실제 DB)', () => {
  it('샵 이름·업종 이름과, 대표 사진 중 순서가 첫째인 사진 경로를 읽는다(스타일 사진은 쓰지 않는다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx.insert(shopImages).values([
        { shopId: shop.shopId, kind: 'style', storagePath: 'shop/style-0.jpg', sortOrder: 0 },
        { shopId: shop.shopId, kind: 'main', storagePath: 'shop/main-2.jpg', sortOrder: 2 },
        { shopId: shop.shopId, kind: 'main', storagePath: 'shop/main-1.jpg', sortOrder: 1 },
      ]);

      expect(await selectPreviewShopRow(tx, shop.shopId)).toEqual({
        shopName: '테스트 미용실',
        category: '미용실',
        imagePath: 'shop/main-1.jpg',
      });
    });
  });

  it('대표 사진이 없으면 사진 경로는 null이고, 없는 샵이면 null이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx.insert(shopImages).values({
        shopId: shop.shopId,
        kind: 'style',
        storagePath: 'shop/style.jpg',
        sortOrder: 0,
      });

      expect(await selectPreviewShopRow(tx, shop.shopId)).toMatchObject({ imagePath: null });
      expect(await selectPreviewShopRow(tx, '00000000-0000-4000-8000-000000000000')).toBeNull();
    });
  });
});

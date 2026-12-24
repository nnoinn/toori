// 샵 정보 화면 옆 손님 화면 미리보기(#839 ②)에 넣을 저장된 값을 실제 DB로 본다.
// 승인 전 샵도 읽고, 숨긴 메뉴는 빼고, 사진은 손님 화면과 같은 순서이고, 다른 샵 값은 섞이지 않는다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { afterAll, afterEach, expect, it, vi } from 'vitest';

import { selectPublicShopProfile } from '@/app/(customer)/(tabs)/shops/[shopId]/queries';
import { menus, shopImages, slots } from '@/db/schema';

import {
  createTestDesigner,
  createTestShop,
  designerNamed,
  testSlot,
} from '../../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../../tests/db/test-db';
import { selectShopPreviewBase } from './shop-preview-store';

afterAll(closeTestDb);
afterEach(() => {
  vi.unstubAllEnvs();
});

const SUPABASE = 'https://preview-test.supabase.co';
const NOW = new Date('2026-10-31T09:00:00+09:00');
const imageUrl = (path: string) => `${SUPABASE}/storage/v1/object/public/shop-images/${path}`;

describeDb('샵 정보 미리보기의 저장된 값 (실제 DB, #839 ②)', () => {
  it('승인 전 샵도 읽는다. 지금 매물은 손님에게 보이지 않으니 빈 목록이다', async () => {
    await withRollback(async (tx) => {
      // 테스트 샵은 기본이 승인 대기(pending)
      const shop = await createTestShop(tx, { instagramUrl: 'https://instagram.com/toori_test' });
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));

      const base = await selectShopPreviewBase(tx, shop.shopId, NOW);
      expect(base).toMatchObject({
        shopId: shop.shopId,
        sigunguCode: '41273',
        instagramUrl: 'https://instagram.com/toori_test',
        naverPlaceUrl: null,
        seller: {
          businessName: '테스트 미용실',
          representativeName: '테스트 원장',
          businessRegistrationNumber: '000-00-00000',
        },
        items: [],
      });
      expect(base?.lat).toBeCloseTo(37.3219, 4);
      expect(base?.lng).toBeCloseTo(126.8308, 4);
      expect(await selectShopPreviewBase(tx, crypto.randomUUID(), NOW)).toBeNull();
    });
  });

  it('메뉴는 숨긴 것을 빼고 정한 순서대로, 사진은 대표 먼저 정한 순서대로, 지금 매물은 손님 화면과 같다', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE);
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      // 기본 메뉴 '커트'(sortOrder 0) 앞뒤로 더한다
      await tx.insert(menus).values([
        {
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '펌',
          listPrice: 80000,
          durationMinutes: 120,
          sortOrder: -1,
          ...(await designerNamed(tx, shop.shopId, '민지')),
        },
        {
          shopId: shop.shopId,
          serviceType: 'color',
          name: '염색',
          listPrice: 60000,
          durationMinutes: 90,
          sortOrder: 1,
          hiddenAt: NOW,
        },
      ]);
      await tx.insert(shopImages).values([
        { shopId: shop.shopId, kind: 'style', storagePath: 'a/style-2.jpg', sortOrder: 2 },
        { shopId: shop.shopId, kind: 'style', storagePath: 'a/style-1.jpg', sortOrder: 1 },
        { shopId: shop.shopId, kind: 'main', storagePath: 'a/main.jpg', sortOrder: 0 },
        { shopId: other.shopId, kind: 'main', storagePath: 'b/main.jpg', sortOrder: 0 },
      ]);
      const [mine] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      await tx.insert(slots).values(testSlot(other, '10:00', '11:00'));
      await tx.insert(slots).values(testSlot(shop, '12:00', '13:00', { status: 'closed' }));

      const base = await selectShopPreviewBase(tx, shop.shopId, NOW);
      expect(base?.menus).toEqual([
        {
          menuId: expect.any(String),
          name: '펌',
          listPrice: 80000,
          designerName: '민지',
          serviceType: 'perm',
          durationMinutes: 120,
          extraOptions: [],
        },
        {
          menuId: shop.menuId,
          name: '커트',
          listPrice: 20000,
          designerName: null,
          serviceType: 'cut',
          durationMinutes: 60,
          extraOptions: [],
        },
      ]);
      expect(base?.imageUrls).toEqual([
        imageUrl('a/main.jpg'),
        imageUrl('a/style-1.jpg'),
        imageUrl('a/style-2.jpg'),
      ]);
      expect(
        base?.items.map((item) => (item.kind === 'slot' ? item.slotId : item.windowId)),
      ).toEqual([mine.id]);
    });
  });

  it('메뉴판(종류·소요 시간·추가 요금 옵션)과 디자이너 칸은 손님 샵 프로필 조회와 같다', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE);
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const extraOptions = [{ id: 'long', name: '기장 추가', amount: 10000 }];
      await tx.insert(menus).values({
        shopId: shop.shopId,
        serviceType: 'perm',
        name: '펌',
        listPrice: 80000,
        durationMinutes: 120,
        sortOrder: 1,
        extraOptions,
      });
      // 정한 순서(sortOrder)대로, 숨긴 디자이너와 다른 샵 디자이너는 빼고
      const second = await createTestDesigner(tx, shop.shopId, '민지', { sortOrder: 2 });
      const first = await createTestDesigner(tx, shop.shopId, '수아', {
        sortOrder: 1,
        title: '실장',
        intro: '펌을 오래 했어요',
        photoPath: 'a/designer.jpg',
      });
      await createTestDesigner(tx, shop.shopId, '그만둔 디자이너', { sortOrder: 0, hiddenAt: NOW });
      await createTestDesigner(tx, other.shopId, '다른 샵 디자이너');

      const base = await selectShopPreviewBase(tx, shop.shopId, NOW);
      expect(base?.menus.at(-1)).toMatchObject({
        serviceType: 'perm',
        durationMinutes: 120,
        extraOptions,
      });
      expect(base?.designers).toEqual([
        {
          designerId: first,
          name: '수아',
          title: '실장',
          intro: '펌을 오래 했어요',
          photoUrl: imageUrl('a/designer.jpg'),
        },
        { designerId: second, name: '민지', title: null, intro: null, photoUrl: null },
      ]);

      // 손님 화면 조회에 값이 더해지면 미리보기도 같이 더해야 한다(#988이 그런 일이었다)
      const customer = await selectPublicShopProfile(tx, { shopId: shop.shopId });
      expect(customer).not.toBeNull();
      expect(base?.menus).toEqual(customer?.menus);
      expect(base?.designers).toEqual(customer?.designers);
    });
  });
});

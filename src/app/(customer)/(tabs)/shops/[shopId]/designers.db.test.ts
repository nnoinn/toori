// 샵 프로필 '디자이너' 칸(C-312)이 숨기지 않은 디자이너만 원장님이 정한 순서로 싣는지 실제 DB로 본다(DESIGNER-10).
// 숨긴 디자이너(샵을 그만둔 디자이너)의 사진·소개는 손님 화면에 주지 않는다(기술 가이드 4장 33).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { afterAll, afterEach, expect, it, vi } from 'vitest';

import { designers } from '@/db/schema';

import { createTestShop } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { selectPublicShopProfile } from './queries';

afterAll(closeTestDb);
afterEach(() => {
  vi.unstubAllEnvs();
});

const NOW = new Date('2026-10-31T09:00:00+09:00');
const SUPABASE_URL = 'https://designer-test.supabase.co';

const designersOf = async (tx: TestTx, shopId: string) =>
  (await selectPublicShopProfile(tx, { shopId }))?.designers;

describeDb('샵 프로필 디자이너 칸 조회 (C-312)', () => {
  it('숨기지 않은 디자이너만 원장님이 정한 순서로, 사진은 공개 주소로 싣고 직급·소개가 없으면 null', async () => {
    // 사진 공개 주소는 Supabase 주소로 만든다(테스트 환경에는 없어서 정해 둔다)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      // 넣는 차례와 원장님이 정한 순서(sort_order)를 다르게 둔다
      await tx.insert(designers).values([
        { shopId: shop.shopId, name: '이든', sortOrder: 2 },
        {
          shopId: shop.shopId,
          name: '세아',
          title: '실장',
          intro: '레이어드 컷을 주로 해요.\n평일 오전이 여유 있어요.',
          photoPath: `${shop.shopId}/designers/sea.webp`,
          sortOrder: 0,
        },
        // 숨긴 디자이너는 순서가 앞이어도 싣지 않는다(사진·소개도 주지 않는다)
        {
          shopId: shop.shopId,
          name: '도윤',
          title: '디자이너',
          intro: '그만둔 디자이너',
          photoPath: `${shop.shopId}/designers/doyun.webp`,
          sortOrder: 1,
          hiddenAt: NOW,
        },
        // 다른 샵의 디자이너는 이 샵 칸에 없다
        { shopId: other.shopId, name: '다른 샵 디자이너', sortOrder: 0 },
      ]);

      expect(await designersOf(tx, shop.shopId)).toEqual([
        {
          designerId: expect.any(String),
          name: '세아',
          title: '실장',
          intro: '레이어드 컷을 주로 해요.\n평일 오전이 여유 있어요.',
          photoUrl: `${SUPABASE_URL}/storage/v1/object/public/shop-images/${shop.shopId}/designers/sea.webp`,
        },
        { designerId: expect.any(String), name: '이든', title: null, intro: null, photoUrl: null },
      ]);
      expect((await designersOf(tx, other.shopId))?.map((designer) => designer.name)).toEqual([
        '다른 샵 디자이너',
      ]);
    });
  });

  it('디자이너를 두지 않았거나 모두 숨긴 샵은 빈 목록(칸이 없다)', async () => {
    await withRollback(async (tx) => {
      const none = await createTestShop(tx, { status: 'approved' });
      const allHidden = await createTestShop(tx, { status: 'approved' });
      await tx
        .insert(designers)
        .values({ shopId: allHidden.shopId, name: '그만둔 디자이너', sortOrder: 0, hiddenAt: NOW });

      expect(await designersOf(tx, none.shopId)).toEqual([]);
      expect(await designersOf(tx, allHidden.shopId)).toEqual([]);
    });
  });
});

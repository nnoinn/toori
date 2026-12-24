// 매물 상세가 매물 디자이너의 프로필(C-312)을 보이는 디자이너일 때만 싣는지 실제 DB로 본다(DESIGNER-09).
// 숨긴 디자이너(샵을 그만둔 디자이너)는 사진·소개를 주지 않고 매물에 남은 이름만 보인다(기술 가이드 4장 33).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { afterAll, afterEach, expect, it, vi } from 'vitest';

import { slots } from '@/db/schema';

import { createTestDesigner, createTestShop, testSlot } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { selectSlotDetail } from './queries';

afterAll(closeTestDb);
afterEach(() => {
  vi.unstubAllEnvs();
});

/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');
const SUPABASE_URL = 'https://designer-test.supabase.co';

async function insertSlot(
  tx: TestTx,
  shop: Awaited<ReturnType<typeof createTestShop>>,
  start: string,
  end: string,
  designer: { designerName: string; designerId: string } | null,
) {
  const [row] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, designer ?? { designerName: null, designerId: null }))
    .returning({ id: slots.id });
  return row.id;
}

const detail = (tx: TestTx, slotId: string) =>
  selectSlotDetail(tx, { slotId, customerId: null, now: NOW });

describeDb('매물 상세의 디자이너 프로필 (C-312)', () => {
  it('보이는 디자이너의 매물이면 이름 옆 사진과 프로필 창에 쓸 이름·직급·소개·사진 주소를 싣는다', async () => {
    // 사진 공개 주소는 Supabase 주소로 만든다(테스트 환경에는 없어서 정해 둔다)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const jisuId = await createTestDesigner(tx, shop.shopId, '지수', {
        title: '실장',
        intro: '레이어드 컷을 주로 해요.\n평일 오전이 여유 있어요.',
        photoPath: `${shop.shopId}/designers/jisu.webp`,
      });
      const minhoId = await createTestDesigner(tx, shop.shopId, '민호');
      const jisuSlot = await insertSlot(tx, shop, '10:00', '11:00', {
        designerName: '지수',
        designerId: jisuId,
      });
      const minhoSlot = await insertSlot(tx, shop, '12:00', '13:00', {
        designerName: '민호',
        designerId: minhoId,
      });

      const result = await detail(tx, jisuSlot);
      expect(result?.menu.designerName).toBe('지수');
      expect(result?.designer).toEqual({
        designerId: jisuId,
        name: '지수',
        title: '실장',
        intro: '레이어드 컷을 주로 해요.\n평일 오전이 여유 있어요.',
        photoUrl: `${SUPABASE_URL}/storage/v1/object/public/shop-images/${shop.shopId}/designers/jisu.webp`,
      });
      // 직급·소개·사진이 없으면 null(창에는 이름만, 사진 자리는 기본 그림)
      expect((await detail(tx, minhoSlot))?.designer).toEqual({
        designerId: minhoId,
        name: '민호',
        title: null,
        intro: null,
        photoUrl: null,
      });
    });
  });

  it("숨긴 디자이너의 매물은 프로필 없이 매물에 남은 이름만, '정하지 않음' 매물은 둘 다 없다", async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const hiddenId = await createTestDesigner(tx, shop.shopId, '도윤', {
        title: '디자이너',
        intro: '그만둔 디자이너',
        photoPath: `${shop.shopId}/designers/doyun.webp`,
        hiddenAt: NOW,
      });
      const hiddenSlot = await insertSlot(tx, shop, '10:00', '11:00', {
        designerName: '도윤',
        designerId: hiddenId,
      });
      const unassignedSlot = await insertSlot(tx, shop, '12:00', '13:00', null);

      const hidden = await detail(tx, hiddenSlot);
      expect(hidden?.menu.designerName).toBe('도윤');
      expect(hidden?.designer).toBeNull();
      const unassigned = await detail(tx, unassignedSlot);
      expect(unassigned?.menu.designerName).toBeNull();
      expect(unassigned?.designer).toBeNull();
    });
  });
});

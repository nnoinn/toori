// 매일 하는 등록증 정리가 '쓰는 파일'로 보는 목록을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (#478, A-115 #907).
// 무엇을 지울지는 business-doc-rules.test.ts, 지우는 차례는 business-doc-cleanup.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { businessDocWaits } from '@/db/schema';
import { recordBusinessDocIntake } from '@/server/shops/business-doc-wait-store';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { readBusinessDocRefs } from './business-doc-cleanup';

afterAll(closeTestDb);

describeDb('readBusinessDocRefs 쓰는 등록증 (실제 DB)', () => {
  it("샵의 등록증과 '가리기 대기'인 새 등록증을 그 샵·원장님 로그인과 같이 준다. 지우고 그만둔 줄은 뺀다", async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'approved',
        businessDocPath: 'shops/a/1.jpg',
      });
      const read = async () =>
        (await readBusinessDocRefs(tx as never)).filter((ref) => ref.shopId === shop.shopId);
      const used = { shopId: shop.shopId, ownerUserId: shop.createdBy, path: 'shops/a/1.jpg' };
      expect(await read()).toEqual([used]);

      const now = new Date('2026-12-21T09:00:00+09:00');
      await recordBusinessDocIntake(tx, {
        shopId: shop.shopId,
        path: 'shops/a/2.pdf',
        wait: 'ai_limit',
        now,
      });
      expect(await read()).toEqual([used, { ...used, path: 'shops/a/2.pdf' }]);

      await tx
        .update(businessDocWaits)
        .set({ path: null, nextTryAt: null, gaveUpAt: now })
        .where(eq(businessDocWaits.shopId, shop.shopId));
      expect(await read()).toEqual([used]);
    });
  });
});

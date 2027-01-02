// 쓰이지 않는 샵·디자이너 사진으로 무엇을 고르는지 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(AUTH-37, #1089).
// 지운 사진은 되돌릴 수 없어서, 지우면 안 되는 파일이 하나라도 섞이면 실패해야 한다.
// 테스트 DB에는 Storage 표(storage.objects)가 없어서 트랜잭션 안에서 쓰는 칸만 만들고, 끝나면 같이 되돌린다.
// 지우는 차례와 실패 처리는 shop-image-cleanup.test.ts

import { eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { shopImages, shops } from '@/db/schema';

import { createTestDesigner, createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { newDesignerPhotoPath, newShopImagePath } from './paths';
import { selectUnusedShopImages } from './shop-image-cleanup';

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const NOW = kst('2027-01-10T13:00:00');
const OLD = kst('2027-01-02T10:00:00');

async function storeFiles(tx: TestTx, files: [bucket: string, name: string, createdAt: Date][]) {
  await tx.execute(sql`create schema if not exists storage`);
  await tx.execute(
    sql`create table if not exists storage.objects (bucket_id text, name text, created_at timestamptz)`,
  );
  for (const [bucket, name, createdAt] of files) {
    await tx.execute(
      sql`insert into storage.objects (bucket_id, name, created_at) values (${bucket}, ${name}, ${createdAt.toISOString()}::timestamptz)`,
    );
  }
}

const style = (shopId: string, storagePath: string, sortOrder: number) =>
  ({ shopId, kind: 'style', storagePath, sortOrder }) as const;

describeDb('selectUnusedShopImages 지울 사진 고르기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('올린 지 하루가 지났고 샵 사진에도 디자이너 사진에도 쓰이지 않는 것만 오래된 것부터 고른다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const photo = () => newShopImagePath(shopId, 'image/jpeg');
      const main = photo();
      const styled = photo();
      await tx
        .insert(shopImages)
        .values([
          { shopId, kind: 'main', storagePath: main, sortOrder: 0 },
          style(shopId, styled, 0),
        ]);
      // 원장님이 올린 디자이너 사진은 샵 폴더, 디자이너가 직접 올린 사진은 designers 폴더에 있다
      const byOwner = photo();
      const designerId = await createTestDesigner(tx, shopId, '지우', { photoPath: byOwner });
      const own = () => newDesignerPhotoPath({ shopId, designerId }, 'image/webp');
      const byDesigner = own();
      await createTestDesigner(tx, shopId, '하나', { photoPath: byDesigner, sortOrder: 1 });

      const replaced = photo();
      const replacedOwn = own();
      const exactlyOneDay = photo();
      await storeFiles(tx, [
        ['shop-images', main, OLD],
        ['shop-images', styled, OLD],
        ['shop-images', byOwner, OLD],
        ['shop-images', byDesigner, OLD],
        // 바꾸거나 지웠는데 파일이 남은 것. 딱 하루가 된 사진은 지우고, 1초 모자라면 둔다
        ['shop-images', exactlyOneDay, kst('2027-01-09T13:00:00')],
        ['shop-images', photo(), kst('2027-01-09T13:00:01')],
        ['shop-images', replacedOwn, kst('2027-01-03T10:00:00')],
        ['shop-images', replaced, OLD],
        // 서버가 만든 이름이 아닌 파일과 다른 버킷의 파일
        ['shop-images', `${shopId}/guide.jpg`, OLD],
        ['shop-images', `seed/${replaced}`, OLD],
        ['shop-images', `${replaced}.bak`, OLD],
        ['business-docs', photo(), OLD],
        ['ad-images', photo(), OLD],
      ]);

      expect(await selectUnusedShopImages(tx, NOW)).toEqual([replaced, replacedOwn, exactlyOneDay]);
    });
  });

  it('탈퇴했지만 30일 안이라 되살릴 수 있는 샵의 사진은 고르지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const used = newShopImagePath(shopId, 'image/png');
      const unused = newShopImagePath(shopId, 'image/png');
      await tx.insert(shopImages).values(style(shopId, used, 0));
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, shopId));
      await storeFiles(tx, [
        ['shop-images', used, OLD],
        ['shop-images', unused, OLD],
      ]);
      expect(await selectUnusedShopImages(tx, NOW)).toEqual([unused]);
    });
  });

  it('지금은 없는 샵 폴더에 남은 사진도 고른다', async () => {
    await withRollback(async (tx) => {
      const gone = newShopImagePath(crypto.randomUUID(), 'image/jpeg');
      await storeFiles(tx, [['shop-images', gone, OLD]]);
      expect(await selectUnusedShopImages(tx, NOW)).toEqual([gone]);
    });
  });
});

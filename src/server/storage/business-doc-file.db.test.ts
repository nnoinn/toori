// 등록증을 가린 사진으로 바꾸기(A-115)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다. 파일 저장소는 가짜를 쓴다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';

import { shops } from '@/db/schema';
import type { AiFile } from '@/server/ai/read-files';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { replaceBusinessDoc } from './business-doc-file';

const MASKED: AiFile = { bytes: new Uint8Array([9]), mediaType: 'image/jpeg' };
const FOLDER = 'users/3b1557e8-0000-4000-8000-000000000001';
const ORIGINAL = `${FOLDER}/0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d.pdf`;

function fakeStorage(uploads = true) {
  return { upload: vi.fn(async () => uploads), remove: vi.fn(async () => true) };
}
async function docPath(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({ path: shops.businessDocPath })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row.path;
}
type Db = Parameters<typeof replaceBusinessDoc>[0];

afterAll(closeTestDb);

describeDb('replaceBusinessDoc 등록증 바꾸기 (실제 DB)', () => {
  it('같은 폴더에 새 파일을 올리고, 그 샵의 경로만 바꾸고, 원본을 지운다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
      const other = await createTestShop(tx, { businessDocPath: `${FOLDER}/other.jpg` });
      const storage = fakeStorage();
      const input = { shopId, path: ORIGINAL, file: MASKED };
      expect(await replaceBusinessDoc(tx as unknown as Db, input, storage)).toBe(true);

      const newPath = await docPath(tx, shopId);
      expect(newPath).toMatch(new RegExp(`^${FOLDER}/[0-9a-f-]{36}\\.jpg$`));
      expect(storage.upload).toHaveBeenCalledExactlyOnceWith(newPath, MASKED);
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith(ORIGINAL);
      expect(await docPath(tx, other.shopId)).toBe(`${FOLDER}/other.jpg`);
    });
  });

  it('새 파일을 올리지 못하면 경로를 바꾸지 않고 원본도 지우지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
      const storage = fakeStorage(false);
      const input = { shopId, path: ORIGINAL, file: MASKED };
      expect(await replaceBusinessDoc(tx as unknown as Db, input, storage)).toBe(false);
      expect(await docPath(tx, shopId)).toBe(ORIGINAL);
      expect(storage.remove).not.toHaveBeenCalled();
    });
  });

  it('그 사이 다른 등록증으로 바뀌었으면 그대로 두고, 올린 파일과 원본만 지운다', async () => {
    await withRollback(async (tx) => {
      const newer = `${FOLDER}/newer.jpg`;
      const { shopId } = await createTestShop(tx, { businessDocPath: newer });
      const storage = fakeStorage();
      const input = { shopId, path: ORIGINAL, file: MASKED };
      expect(await replaceBusinessDoc(tx as unknown as Db, input, storage)).toBe(true);
      expect(await docPath(tx, shopId)).toBe(newer);
      const [uploaded] = storage.upload.mock.calls[0] as unknown as [string];
      expect(storage.remove.mock.calls).toEqual([[uploaded], [ORIGINAL]]);
    });
  });
});

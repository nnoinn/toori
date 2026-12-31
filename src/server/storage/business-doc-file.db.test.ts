// 등록증을 가린 사진으로 바꾸기·지우기(A-115)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다. 파일 저장소는 가짜를 쓴다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';

import { businessDocWaits, shops } from '@/db/schema';
import type { AiFile } from '@/server/ai/read-files';
import { recordBusinessDocIntake } from '@/server/shops/business-doc-wait-store';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { deleteBusinessDoc, markBusinessDocDeleted, replaceBusinessDoc } from './business-doc-file';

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

describeDb('deleteBusinessDoc 등록증 지우기 (실제 DB)', () => {
  it('파일을 지우고 그 샵의 경로 앞에 지움 표시를 붙인다. 다른 샵은 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
      const other = await createTestShop(tx, { businessDocPath: ORIGINAL });
      const storage = fakeStorage();
      await deleteBusinessDoc(tx as unknown as Db, { shopId, path: ORIGINAL }, storage);
      expect(await docPath(tx, shopId)).toBe(`deleted/${ORIGINAL}`);
      expect(await docPath(tx, other.shopId)).toBe(ORIGINAL);
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith(ORIGINAL);
    });
  });

  it('그 사이 다른 등록증으로 바뀌었으면 새 등록증은 그대로 두고 그 파일만 지운다', async () => {
    await withRollback(async (tx) => {
      const newer = `${FOLDER}/newer.jpg`;
      const { shopId } = await createTestShop(tx, { businessDocPath: newer });
      const storage = fakeStorage();
      await deleteBusinessDoc(tx as unknown as Db, { shopId, path: ORIGINAL }, storage);
      expect(await docPath(tx, shopId)).toBe(newer);
      expect(storage.remove).toHaveBeenCalledExactlyOnceWith(ORIGINAL);
    });
  });

  it('지울 파일의 경로를 돌려준다. 이미 지운 등록증은 표시를 두 번 붙이지 않고 null', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
      expect(await markBusinessDocDeleted(tx as unknown as Db, shopId)).toBe(ORIGINAL);
      expect(await markBusinessDocDeleted(tx as unknown as Db, shopId)).toBeNull();
      expect(await docPath(tx, shopId)).toBe(`deleted/${ORIGINAL}`);
    });
  });
});

describeDb('replaceBusinessDoc 등록증 바꾸기 (실제 DB)', () => {
  it('같은 폴더에 새 파일을 올리고, 그 샵의 경로만 바꾸고, 원본을 지운다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
      const other = await createTestShop(tx, { businessDocPath: `${FOLDER}/other.jpg` });
      const storage = fakeStorage();
      const input = { shopId, path: ORIGINAL, file: MASKED };
      const replaced = await replaceBusinessDoc(tx as unknown as Db, input, storage);

      const newPath = await docPath(tx, shopId);
      expect(replaced).toBe(newPath);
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
      expect(await replaceBusinessDoc(tx as unknown as Db, input, storage)).toBeNull();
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
      const replaced = await replaceBusinessDoc(tx as unknown as Db, input, storage);
      expect(await docPath(tx, shopId)).toBe(newer);
      expect(storage.upload).toHaveBeenCalledExactlyOnceWith(replaced, MASKED);
      const [uploaded] = storage.upload.mock.calls[0] as unknown as [string];
      expect(storage.remove.mock.calls).toEqual([[uploaded], [ORIGINAL]]);
    });
  });
});

describeDb("파일을 바꾸거나 지우면 '가리기 대기'도 끝난다 (실제 DB, #907)", () => {
  const NOW = new Date('2026-12-21T09:00:00+09:00');
  async function waitingShop(tx: TestTx, path: string) {
    const { shopId } = await createTestShop(tx, { businessDocPath: ORIGINAL });
    await recordBusinessDocIntake(tx, { shopId, path, wait: 'reviewing', now: NOW });
    return shopId;
  }
  const waitingPaths = async (tx: TestTx, shopId: string) =>
    (
      await tx
        .select({ path: businessDocWaits.path })
        .from(businessDocWaits)
        .where(eq(businessDocWaits.shopId, shopId))
    ).map((row) => row.path);

  it.each<[string, (db: Db, shopId: string, storage: ReturnType<typeof fakeStorage>) => unknown]>([
    [
      '가린 사진으로 바꾸면',
      (db, shopId, storage) =>
        replaceBusinessDoc(db, { shopId, path: ORIGINAL, file: MASKED }, storage),
    ],
    [
      '파일을 지우면',
      (db, shopId, storage) => deleteBusinessDoc(db, { shopId, path: ORIGINAL }, storage),
    ],
  ])('%s 그 파일의 대기만 지운다. 다른 파일을 기다리면 그대로 둔다', async (_, act) => {
    await withRollback(async (tx) => {
      const shopId = await waitingShop(tx, ORIGINAL);
      const newer = await waitingShop(tx, `${FOLDER}/newer.pdf`);
      await act(tx as unknown as Db, shopId, fakeStorage());
      await act(tx as unknown as Db, newer, fakeStorage());
      expect(await waitingPaths(tx, shopId)).toEqual([]);
      expect(await waitingPaths(tx, newer)).toEqual([`${FOLDER}/newer.pdf`]);
    });
  });

  it('가린 사진을 올리지 못하면 대기를 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const shopId = await waitingShop(tx, ORIGINAL);
      const input = { shopId, path: ORIGINAL, file: MASKED };
      await replaceBusinessDoc(tx as unknown as Db, input, fakeStorage(false));
      expect(await waitingPaths(tx, shopId)).toEqual([ORIGINAL]);
    });
  });
});

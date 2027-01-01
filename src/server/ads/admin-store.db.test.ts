// 운영자 광고 관리(A-110 ②) 저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/schema-v1.md ads(#720), docs/stage3-spec.md A-110(지우지 않고 끈다)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { ads } from '@/db/schema';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import type { AdFields } from './admin-rules';
import { insertAdRow, readAdImages, updateAdEnabled, updateAdRow } from './admin-store';

const NOW = new Date('2099-01-01T00:00:00Z');
const FIELDS: AdFields = {
  audience: 'customer',
  placement: 'list_card',
  imagePath: 'ads/00000000-0000-4000-8000-000000000001.png',
  imageSourcePath: null,
  imageCrop: null,
  title: '투리 광고',
  description: '설명 한 줄',
  linkUrl: 'https://example.com/event',
  startsAt: NOW,
  endsAt: new Date('2099-01-08T00:00:00Z'),
  sortOrder: 3,
  enabled: true,
};

/** 새 번호로 광고를 하나 넣고 그 번호를 돌려준다 */
async function addAd(tx: TestTx, input: AdFields & { createdBy: string }): Promise<string> {
  const id = crypto.randomUUID();
  expect(await insertAdRow(tx, { ...input, id })).toBe(true);
  return id;
}

describeDb('운영자 광고 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('등록하면 넣은 값 그대로 저장되고, 고치면 바뀐 값과 고친 때가 남는다(대상·자리도 바꿀 수 있고, 켜짐은 그대로)', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const adId = await addAd(tx, { ...FIELDS, createdBy: admin });
      expect(await readAdImages(tx, adId)).toEqual({
        imagePath: FIELDS.imagePath,
        imageSourcePath: null,
      });

      const later = new Date('2099-01-02T00:00:00Z');
      expect(
        await updateAdRow(tx, {
          ...FIELDS,
          audience: 'owner',
          placement: 'owner_benefit',
          description: null,
          title: '세무 상담 할인',
          adId,
          now: later,
        }),
      ).toBe(true);
      const [row] = await tx.select().from(ads).where(eq(ads.id, adId));
      expect(row).toMatchObject({
        audience: 'owner',
        placement: 'owner_benefit',
        description: null,
        title: '세무 상담 할인',
        sortOrder: 3,
        createdBy: admin,
        updatedAt: later,
      });

      expect(await updateAdRow(tx, { ...FIELDS, adId: crypto.randomUUID(), now: later })).toBe(
        false,
      );

      // 고치기는 켜짐을 바꾸지 않는다(창을 연 사이 다른 운영자가 끈 광고가 다시 켜지지 않게)
      await updateAdEnabled(tx, { adId, enabled: false, now: later });
      await updateAdRow(tx, { ...FIELDS, enabled: true, adId, now: later });
      const [after] = await tx.select({ enabled: ads.enabled }).from(ads).where(eq(ads.id, adId));
      expect(after.enabled).toBe(false);
      expect(await readAdImages(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('원래 그림과 고른 영역(#1078)은 등록할 때도 고칠 때도 그림과 같이 저장된다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const images = {
        imagePath: 'ads/00000000-0000-4000-8000-000000000003.jpg',
        imageSourcePath: 'ads/00000000-0000-4000-8000-000000000004.jpg',
        imageCrop: { x: 12.5, y: 0, width: 75, height: 100 },
      };
      const saved = async (adId: string) => {
        const [row] = await tx
          .select({
            imagePath: ads.imagePath,
            imageSourcePath: ads.imageSourcePath,
            imageCrop: ads.imageCrop,
          })
          .from(ads)
          .where(eq(ads.id, adId));
        return row;
      };
      const created = await addAd(tx, { ...FIELDS, ...images, createdBy: admin });
      expect(await saved(created)).toEqual(images);

      const old = await addAd(tx, { ...FIELDS, createdBy: admin });
      await updateAdRow(tx, { ...FIELDS, ...images, adId: old, now: NOW });
      expect(await saved(old)).toEqual(images);
      expect(await readAdImages(tx, old)).toEqual({
        imagePath: images.imagePath,
        imageSourcePath: images.imageSourcePath,
      });
    });
  });

  it('같은 번호로 다시 넣으면 광고가 늘지 않고 처음 값이 그대로다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const id = crypto.randomUUID();
      expect(await insertAdRow(tx, { ...FIELDS, id, createdBy: admin })).toBe(true);
      expect(await insertAdRow(tx, { ...FIELDS, id, title: '바꾼 제목', createdBy: admin })).toBe(
        false,
      );
      const rows = await tx
        .select({ id: ads.id, title: ads.title })
        .from(ads)
        .where(eq(ads.createdBy, admin));
      expect(rows).toEqual([{ id, title: FIELDS.title }]);
    });
  });

  it('켜기·끄기는 바뀌면 changed, 이미 그 상태면 same, 없는 광고면 not_found', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const adId = await addAd(tx, { ...FIELDS, createdBy: admin });
      expect(await updateAdEnabled(tx, { adId, enabled: false, now: NOW })).toBe('changed');
      expect(await updateAdEnabled(tx, { adId, enabled: false, now: NOW })).toBe('same');
      const [row] = await tx.select({ enabled: ads.enabled }).from(ads).where(eq(ads.id, adId));
      expect(row.enabled).toBe(false);
      expect(await updateAdEnabled(tx, { adId, enabled: true, now: NOW })).toBe('changed');
      expect(
        await updateAdEnabled(tx, { adId: crypto.randomUUID(), enabled: true, now: NOW }),
      ).toBe('not_found');
    });
  });
});

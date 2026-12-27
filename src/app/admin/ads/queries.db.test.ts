// 운영자 광고 목록 조회(A-110 ②)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md A-110(광고마다 보인 수·누른 수), 12/10 기본값(목록에는 지금까지 합계만)

import { afterAll, expect, it } from 'vitest';

import { adDailyStats, ads } from '@/db/schema';

import { createTestUser } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import { selectAdminAds } from './queries';

describeDb('운영자 광고 목록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('꺼진 광고까지 자리 → 순서 순으로 보이고, 보인 수·누른 수는 날짜별 줄의 합계(없으면 0)', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const base = {
        imagePath: 'ads/00000000-0000-4000-8000-000000000001.png',
        title: '광고',
        linkUrl: 'https://example.com',
        startsAt: new Date('2099-01-01T00:00:00Z'),
        endsAt: new Date('2099-01-08T00:00:00Z'),
        createdBy: admin,
      };
      const inserted = await tx
        .insert(ads)
        .values([
          { ...base, audience: 'customer', placement: 'list_card', sortOrder: 1 },
          { ...base, audience: 'customer', placement: 'list_card', sortOrder: 0, enabled: false },
          { ...base, audience: 'customer', placement: 'home_banner', sortOrder: 5 },
        ])
        .returning({ id: ads.id });
      const [second, first, banner] = inserted.map((row) => row.id);
      await tx.insert(adDailyStats).values([
        { adId: second, statDate: '2099-01-01', impressions: 10, clicks: 1 },
        { adId: second, statDate: '2099-01-02', impressions: 5, clicks: 2 },
        { adId: banner, statDate: '2099-01-01', impressions: 7, clicks: 0 },
      ]);

      const mine = new Set([second, first, banner]);
      const rows = (await selectAdminAds(tx)).filter((row) => mine.has(row.id));
      expect(rows.map((row) => [row.id, row.enabled, row.impressions, row.clicks])).toEqual([
        [banner, true, 7, 0],
        [first, false, 0, 0],
        [second, true, 15, 3],
      ]);
    });
  });

  it('원래 그림과 고른 영역(#1078)도 돌려주고, 예전 광고는 둘 다 null이다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const base = {
        audience: 'customer' as const,
        placement: 'home_banner',
        imagePath: 'ads/00000000-0000-4000-8000-000000000001.png',
        title: '광고',
        linkUrl: 'https://example.com',
        startsAt: new Date('2099-01-01T00:00:00Z'),
        endsAt: new Date('2099-01-08T00:00:00Z'),
        createdBy: admin,
      };
      const source = {
        imageSourcePath: 'ads/00000000-0000-4000-8000-000000000002.jpg',
        imageCrop: { x: 0, y: 12.5, width: 100, height: 75 },
      };
      const [old, picked] = await tx
        .insert(ads)
        .values([base, { ...base, ...source }])
        .returning({ id: ads.id });
      const rows = await selectAdminAds(tx);
      expect(rows.find((row) => row.id === old.id)).toMatchObject({
        imageSourcePath: null,
        imageCrop: null,
      });
      expect(rows.find((row) => row.id === picked.id)).toMatchObject(source);
    });
  });
});

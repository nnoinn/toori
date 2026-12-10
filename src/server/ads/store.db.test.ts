// 광고(A-110, 연결 27) 조회와 보인 수·누른 수 기록을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/schema-v1.md ads·ad_daily_stats(#720 12/4 승인: 켠 것·기간 안·sort_order 순, 광고 × 한국 날짜 한 줄),
// #751(로그인 없이 보는 칸, 누가 봤는지 남기지 않음), 12/10 기본값(끝났거나 꺼진 광고는 세지 않음)

import { inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adDailyStats, ads } from '@/db/schema';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { addAdClick, addAdImpressions, readAdClickTarget, readLiveAds } from './store';

// 한국 시각 2099-01-01 23:59:59. 1초 뒤가 한국 날짜 2099-01-02다
const NOW = new Date('2099-01-01T14:59:59Z');
const NEXT_KST_DAY = new Date('2099-01-01T15:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

type AdOverrides = Partial<typeof ads.$inferInsert>;

async function insertAd(tx: TestTx, createdBy: string, overrides: AdOverrides = {}) {
  const [row] = await tx
    .insert(ads)
    .values({
      audience: 'customer',
      placement: 'home_banner',
      imagePath: `test/${crypto.randomUUID()}.webp`,
      title: '테스트 광고',
      linkUrl: 'https://example.com/event',
      startsAt: new Date(NOW.getTime() - DAY_MS),
      endsAt: new Date(NOW.getTime() + 7 * DAY_MS),
      createdBy,
      ...overrides,
    })
    .returning({ id: ads.id });
  return row.id;
}

async function statsOf(tx: TestTx, adIds: string[]) {
  return tx
    .select({
      adId: adDailyStats.adId,
      statDate: adDailyStats.statDate,
      impressions: adDailyStats.impressions,
      clicks: adDailyStats.clicks,
    })
    .from(adDailyStats)
    .where(inArray(adDailyStats.adId, adIds))
    .orderBy(adDailyStats.statDate);
}

describeDb('광고 조회·보인 수·누른 수 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 자리에서 켜 두었고 시작 ≤ 지금 < 끝인 광고만, 순서(sort_order) → 먼저 만든 것 순으로 읽는다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const second = await insertAd(tx, admin, {
        sortOrder: 0,
        createdAt: new Date(NOW.getTime() - 2 * DAY_MS),
        description: '설명 한 줄',
      });
      const third = await insertAd(tx, admin, {
        sortOrder: 0,
        createdAt: new Date(NOW.getTime() - DAY_MS),
      });
      const fourth = await insertAd(tx, admin, { sortOrder: 1 });
      const startsNow = await insertAd(tx, admin, { sortOrder: 2, startsAt: NOW });
      const first = await insertAd(tx, admin, { sortOrder: -1 });
      const hidden = [
        await insertAd(tx, admin, { enabled: false }),
        await insertAd(tx, admin, { startsAt: new Date(NOW.getTime() + 1000) }),
        await insertAd(tx, admin, { endsAt: NOW }),
        await insertAd(tx, admin, { placement: 'list_card' }),
        await insertAd(tx, admin, { audience: 'owner', placement: 'dashboard_banner' }),
      ];
      const mine = new Set([second, third, fourth, startsNow, first, ...hidden]);

      const rows = (await readLiveAds(tx, { placement: 'home_banner', now: NOW })).filter((row) =>
        mine.has(row.id),
      );
      expect(rows.map((row) => row.id)).toEqual([first, second, third, fourth, startsNow]);
      expect(rows[1]).toMatchObject({ title: '테스트 광고', description: '설명 한 줄' });
      expect(rows[1].imagePath).toMatch(/^test\/.+\.webp$/);

      const owner = (await readLiveAds(tx, { placement: 'dashboard_banner', now: NOW })).filter(
        (row) => mine.has(row.id),
      );
      expect(owner.map((row) => row.id)).toEqual([hidden[4]]);
    });
  });

  it('보인 수: 지금 보일 광고만 오늘(한국 날짜) 줄에 1씩 더하고(끝났거나 꺼졌거나 아직 시작 전이면 세지 않음), 한국 날짜가 바뀌면 새 줄', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const liveAd = await insertAd(tx, admin);
      const otherLive = await insertAd(tx, admin, { placement: 'list_card' });
      const ended = await insertAd(tx, admin, { endsAt: NOW });
      const off = await insertAd(tx, admin, { enabled: false });
      const notYet = await insertAd(tx, admin, { startsAt: new Date(NOW.getTime() + 1000) });
      const unknown = crypto.randomUUID();

      expect(
        await addAdImpressions(tx, {
          adIds: [liveAd, ended, off, notYet, unknown, otherLive],
          now: NOW,
        }),
      ).toBe(2);
      expect(await addAdImpressions(tx, { adIds: [liveAd], now: NOW })).toBe(1);
      expect(await addAdImpressions(tx, { adIds: [liveAd], now: NEXT_KST_DAY })).toBe(1);
      expect(await addAdImpressions(tx, { adIds: [], now: NOW })).toBe(0);

      expect(await statsOf(tx, [liveAd, ended, off, notYet])).toEqual([
        { adId: liveAd, statDate: '2099-01-01', impressions: 2, clicks: 0 },
        { adId: liveAd, statDate: '2099-01-02', impressions: 1, clicks: 0 },
      ]);
      expect(await statsOf(tx, [otherLive])).toEqual([
        { adId: otherLive, statDate: '2099-01-01', impressions: 1, clicks: 0 },
      ]);
    });
  });

  it('누른 수: 오늘(한국 날짜) 줄에 1씩 더하고 보인 수는 그대로, 누른 광고의 보낼 곳을 읽는다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const adId = await insertAd(tx, admin, {
        audience: 'owner',
        placement: 'owner_benefit',
        linkUrl: 'https://example.com/benefit',
      });
      await addAdImpressions(tx, { adIds: [adId], now: NOW });
      await addAdClick(tx, { adId, now: NOW });
      await addAdClick(tx, { adId, now: NOW });
      await addAdClick(tx, { adId, now: NEXT_KST_DAY });

      expect(await statsOf(tx, [adId])).toEqual([
        { adId, statDate: '2099-01-01', impressions: 1, clicks: 2 },
        { adId, statDate: '2099-01-02', impressions: 0, clicks: 1 },
      ]);

      expect(await readAdClickTarget(tx, adId)).toEqual({
        audience: 'owner',
        linkUrl: 'https://example.com/benefit',
        enabled: true,
        startsAt: new Date(NOW.getTime() - DAY_MS),
        endsAt: new Date(NOW.getTime() + 7 * DAY_MS),
      });
      expect(await readAdClickTarget(tx, crypto.randomUUID())).toBeNull();
    });
  });
});

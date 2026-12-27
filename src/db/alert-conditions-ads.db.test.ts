// 조건 알림·밤에도 받기(C-604)와 광고(A-110) 표(마이그레이션 0032, #720)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 조건 알림: 비운 조건은 상관없음(빈 목록·빈 값)이고, 요일·시간대·최대 판매가·업종·최소 할인율은 정해진 값만
// - 동의 종류에 night_alert(밤 9시~아침 8시 광고성 알림 수신)가 있다
// - 예약 작업 이름에 condition-alerts(조건 알림, 5분마다)가 있다
// - 광고: 대상에 맞는 자리만, 빈 제목 막기, 설명은 선택이고 빈칸만이면 막기, 끝 > 시작, 원래 그림과 고른 영역은 같이(0046). 날짜별 숫자는 광고 × 날짜마다 한 줄이고 0 이상
// 한 사람 조건 개수, 광고 주소가 https인지, 그림 경로는 저장 함수가 본다(DB가 보지 않는다)

import { randomUUID } from 'node:crypto';

import { DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adDailyStats, ads, alertConditions, cronRuns, termsAgreements } from '@/db/schema';

import { createTestCustomer } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const STARTS_AT = new Date('2026-12-10T00:00:00+09:00');
const ENDS_AT = new Date('2026-12-31T00:00:00+09:00');

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

const checkFailure = (constraint: string) => ({ code: '23514', constraint_name: constraint });

/** 광고 한 줄(고객 홈 배너). 바꿀 칸만 넘긴다 */
function adValues(createdBy: string, extra: Partial<typeof ads.$inferInsert> = {}) {
  return {
    audience: 'customer',
    placement: 'home_banner',
    imagePath: 'ads/sample.png',
    title: '투리 첫 예약 혜택',
    linkUrl: 'https://example.com/event',
    startsAt: STARTS_AT,
    endsAt: ENDS_AT,
    createdBy,
    ...extra,
  } satisfies typeof ads.$inferInsert;
}

describeDb('조건 알림·광고 표 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('조건 알림은 비운 조건이 기본(빈 목록·빈 값)이고, 정한 조건은 그대로 남는다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const [empty] = await tx.insert(alertConditions).values({ customerId }).returning();
      expect(empty).toMatchObject({
        customerId,
        weekdays: [],
        timeRanges: [],
        minSalePrice: null,
        maxSalePrice: null,
        sigunguCode: null,
        category: null,
        minDiscountRate: null,
      });
      const [full] = await tx
        .insert(alertConditions)
        .values({
          customerId,
          weekdays: [0, 6],
          timeRanges: ['morning', 'evening'],
          minSalePrice: 10000,
          maxSalePrice: 30000,
          sigunguCode: '41273',
          category: 'nail_lash',
          minDiscountRate: 30,
        })
        .returning();
      expect(full).toMatchObject({
        weekdays: [0, 6],
        timeRanges: ['morning', 'evening'],
        minSalePrice: 10000,
        maxSalePrice: 30000,
        sigunguCode: '41273',
        category: 'nail_lash',
        minDiscountRate: 30,
      });
    });
  });

  it('요일은 0(일)~6(토)만이다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (weekdays: number[]) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, weekdays });
      for (const weekdays of [[7], [-1], [1, 8]]) {
        expect(await failure(tx, insert(weekdays)), JSON.stringify(weekdays)).toMatchObject(
          checkFailure('alert_conditions_weekdays_check'),
        );
      }
      expect(await failure(tx, insert([0, 1, 2, 3, 4, 5, 6]))).toBeUndefined();
    });
  });

  it('시간대는 목록 필터의 구간 키(오전·오후·저녁)만이다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (timeRanges: string[]) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, timeRanges });
      for (const timeRanges of [['night'], ['morning', 'dawn']]) {
        expect(await failure(tx, insert(timeRanges)), JSON.stringify(timeRanges)).toMatchObject(
          checkFailure('alert_conditions_time_ranges_check'),
        );
      }
      expect(await failure(tx, insert(['morning', 'afternoon', 'evening']))).toBeUndefined();
    });
  });

  it('최대 판매가는 0보다 크다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (maxSalePrice: number) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, maxSalePrice });
      for (const maxSalePrice of [0, -1000]) {
        expect(await failure(tx, insert(maxSalePrice)), String(maxSalePrice)).toMatchObject(
          checkFailure('alert_conditions_max_sale_price_check'),
        );
      }
      expect(await failure(tx, insert(1))).toBeUndefined();
    });
  });

  it('최소 판매가는 0보다 크다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (minSalePrice: number) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, minSalePrice });
      for (const minSalePrice of [0, -1000]) {
        expect(await failure(tx, insert(minSalePrice)), String(minSalePrice)).toMatchObject(
          checkFailure('alert_conditions_min_sale_price_check'),
        );
      }
      // 최대 판매가를 비워도 받는다
      expect(await failure(tx, insert(1))).toBeUndefined();
    });
  });

  it('최소 판매가는 최대 판매가보다 크지 않다(같으면 된다)', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (minSalePrice: number, maxSalePrice: number) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, minSalePrice, maxSalePrice });
      expect(await failure(tx, insert(30001, 30000))).toMatchObject(
        checkFailure('alert_conditions_sale_price_range_check'),
      );
      expect(await failure(tx, insert(30000, 30000))).toBeUndefined();
    });
  });

  it('업종은 미용실·네일·속눈썹 두 값만이다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (category: string) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, category });
      expect(await failure(tx, insert('spa'))).toMatchObject(
        checkFailure('alert_conditions_category_check'),
      );
      expect(await failure(tx, insert('hair'))).toBeUndefined();
      expect(await failure(tx, insert('nail_lash'))).toBeUndefined();
    });
  });

  it('최소 할인율은 10~50이다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const insert = (minDiscountRate: number) => (t: TestTx) =>
        t.insert(alertConditions).values({ customerId, minDiscountRate });
      for (const rate of [9, 51]) {
        expect(await failure(tx, insert(rate)), String(rate)).toMatchObject(
          checkFailure('alert_conditions_min_discount_rate_check'),
        );
      }
      expect(await failure(tx, insert(10))).toBeUndefined();
      expect(await failure(tx, insert(50))).toBeUndefined();
    });
  });

  it('조건 알림은 실제 고객 계정을 가리킨다', async () => {
    await withRollback(async (tx) => {
      expect(
        await failure(tx, (t) => t.insert(alertConditions).values({ customerId: randomUUID() })),
      ).toMatchObject({
        code: '23503',
        constraint_name: 'alert_conditions_customer_id_customers_id_fk',
      });
    });
  });

  it('동의 종류에 밤에도 받기(night_alert)가 있다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const insert = (termsType: string) => (t: TestTx) =>
        t
          .insert(termsAgreements)
          .values({ userId, accountType: 'customer', termsType, version: 'test' });
      expect(await failure(tx, insert('night_alert'))).toBeUndefined();
      expect(await failure(tx, insert('night'))).toMatchObject(
        checkFailure('terms_agreements_terms_type_check'),
      );
    });
  });

  it('예약 작업 이름에 조건 알림(condition-alerts)이 있다(#750)', async () => {
    await withRollback(async (tx) => {
      const startedAt = new Date('2026-12-10T08:00:00+09:00');
      expect(
        await failure(tx, (t) => t.insert(cronRuns).values({ job: 'condition-alerts', startedAt })),
      ).toBeUndefined();
      expect(
        await failure(tx, (t) => t.insert(cronRuns).values({ job: 'condition-alert', startedAt })),
      ).toMatchObject(checkFailure('cron_runs_job_check'));
    });
  });

  it('광고는 순서 0·켜짐이 기본이고, 대상마다 그 대상의 자리만 쓴다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const [ad] = await tx.insert(ads).values(adValues(userId)).returning();
      expect(ad).toMatchObject({
        audience: 'customer',
        placement: 'home_banner',
        description: null,
        sortOrder: 0,
        enabled: true,
        createdBy: userId,
      });

      const insert = (audience: string, placement: string) => (t: TestTx) =>
        t.insert(ads).values(adValues(userId, { audience, placement }));
      for (const [audience, placement] of [
        ['customer', 'dashboard_banner'],
        ['customer', 'owner_benefit'],
        ['owner', 'home_banner'],
        ['owner', 'list_card'],
        ['customer', 'popup'],
      ]) {
        expect(
          await failure(tx, insert(audience, placement)),
          `${audience} ${placement}`,
        ).toMatchObject(checkFailure('ads_placement_check'));
      }
      for (const [audience, placement] of [
        ['customer', 'list_card'],
        ['owner', 'dashboard_banner'],
        ['owner', 'owner_benefit'],
      ]) {
        expect(
          await failure(tx, insert(audience, placement)),
          `${audience} ${placement}`,
        ).toBeUndefined();
      }
      expect(await failure(tx, insert('all', 'home_banner'))).toMatchObject(
        checkFailure('ads_audience_check'),
      );
    });
  });

  it('광고 제목은 빈칸만이면 막고, 끝은 시작보다 뒤다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const insert = (extra: Partial<typeof ads.$inferInsert>) => (t: TestTx) =>
        t.insert(ads).values(adValues(userId, extra));
      for (const title of ['', '   ']) {
        expect(await failure(tx, insert({ title })), JSON.stringify(title)).toMatchObject(
          checkFailure('ads_title_check'),
        );
      }
      for (const endsAt of [STARTS_AT, new Date(STARTS_AT.getTime() - 60_000)]) {
        expect(await failure(tx, insert({ endsAt })), endsAt.toISOString()).toMatchObject(
          checkFailure('ads_period_check'),
        );
      }
      expect(
        await failure(tx, insert({ endsAt: new Date(STARTS_AT.getTime() + 60_000) })),
      ).toBeUndefined();
      expect(await failure(tx, insert({ createdBy: randomUUID() }))).toMatchObject({
        code: '23503',
        constraint_name: 'ads_created_by_profiles_id_fk',
      });
    });
  });

  it('광고 설명(목록 사이 카드, #751)은 비우면 null이고, 빈칸만이면 막는다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const insert = (description: string) => (t: TestTx) =>
        t.insert(ads).values(adValues(userId, { placement: 'list_card', description }));
      for (const description of ['', '   ']) {
        expect(await failure(tx, insert(description)), JSON.stringify(description)).toMatchObject(
          checkFailure('ads_description_check'),
        );
      }
      const [ad] = await tx
        .insert(ads)
        .values(
          adValues(userId, {
            placement: 'list_card',
            description: '새 할인 소식과 이벤트를 먼저 받아 보세요',
          }),
        )
        .returning();
      expect(ad.description).toBe('새 할인 소식과 이벤트를 먼저 받아 보세요');
    });
  });

  it('광고의 원래 그림과 고른 영역(#1078)은 기본이 비어 있고, 같이 비거나 같이 찬다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const imageSourcePath = 'ads/source.jpg';
      const imageCrop = { x: 12.5, y: 0, width: 75, height: 100 };
      const picked = { imageSourcePath: ads.imageSourcePath, imageCrop: ads.imageCrop };

      const [old] = await tx.insert(ads).values(adValues(userId)).returning(picked);
      expect(old).toEqual({ imageSourcePath: null, imageCrop: null });
      const [saved] = await tx
        .insert(ads)
        .values(adValues(userId, { imageSourcePath, imageCrop }))
        .returning({ id: ads.id, ...picked });
      expect(saved).toMatchObject({ imageSourcePath, imageCrop });

      for (const only of [{ imageSourcePath }, { imageCrop }]) {
        expect(
          await failure(tx, (t) => t.insert(ads).values(adValues(userId, only))),
          JSON.stringify(only),
        ).toMatchObject(checkFailure('ads_image_source_check'));
      }
      // 고칠 때 하나만 비워도 막는다
      expect(
        await failure(tx, (t) =>
          t.update(ads).set({ imageCrop: null }).where(eq(ads.id, saved.id)),
        ),
      ).toMatchObject(checkFailure('ads_image_source_check'));
    });
  });

  it('광고 날짜별 숫자는 광고 × 날짜마다 한 줄이고, 같은 줄에 1씩 더해 센다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      const [ad] = await tx.insert(ads).values(adValues(userId)).returning({ id: ads.id });
      const count = (statDate: string, column: 'impressions' | 'clicks') =>
        tx
          .insert(adDailyStats)
          .values({ adId: ad.id, statDate, [column]: 1 })
          .onConflictDoUpdate({
            target: [adDailyStats.adId, adDailyStats.statDate],
            set: { [column]: sql`${adDailyStats[column]} + 1` },
          });
      await count('2026-12-10', 'impressions');
      await count('2026-12-10', 'impressions');
      await count('2026-12-10', 'clicks');
      await count('2026-12-11', 'impressions');
      const rows = await tx
        .select({
          statDate: adDailyStats.statDate,
          impressions: adDailyStats.impressions,
          clicks: adDailyStats.clicks,
        })
        .from(adDailyStats)
        .where(eq(adDailyStats.adId, ad.id))
        .orderBy(adDailyStats.statDate);
      expect(rows).toEqual([
        { statDate: '2026-12-10', impressions: 2, clicks: 1 },
        { statDate: '2026-12-11', impressions: 1, clicks: 0 },
      ]);

      expect(
        await failure(tx, (t) =>
          t.insert(adDailyStats).values({ adId: ad.id, statDate: '2026-12-10' }),
        ),
      ).toMatchObject({ code: '23505', constraint_name: 'ad_daily_stats_ad_id_stat_date_pk' });
      for (const counts of [{ impressions: -1 }, { clicks: -1 }]) {
        expect(
          await failure(tx, (t) =>
            t.insert(adDailyStats).values({ adId: ad.id, statDate: '2026-12-12', ...counts }),
          ),
          JSON.stringify(counts),
        ).toMatchObject(checkFailure('ad_daily_stats_counts_check'));
      }
      expect(
        await failure(tx, (t) =>
          t.insert(adDailyStats).values({ adId: randomUUID(), statDate: '2026-12-10' }),
        ),
      ).toMatchObject({ code: '23503', constraint_name: 'ad_daily_stats_ad_id_ads_id_fk' });
    });
  });
});

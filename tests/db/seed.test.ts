// 시드 명령(scripts/seed.mjs)이 실제 DB 제약을 통과하고, 다시 넣어도 시드가 아닌 데이터는 남기는지 확인한다.

import { readFileSync } from 'node:fs';

import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';

import { SLOT_STATUSES } from '@/db/schema';
import { AD_PLACEMENTS } from '@/db/schema/ads';
import { isValidBusinessNumber } from '@/lib/business-number';
import { DESIGNER_INTRO_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';
import { buildShopSettlement } from '@/server/settlements/batch-rules';

import { SLOT_TIME_STEP_MINUTES } from '../../scripts/dev-db.mjs';
import {
  DESIGNER_SEED_SHOP_KEYS,
  ROLLING_SLOTS,
  SEED_ACCOUNTS,
  SEED_AD_IMAGES,
  SEED_AD_LINK,
  SEED_ADS,
  SEED_DESIGNERS,
  SEED_SHOPS,
  SEED_STAFF,
  SETTLEMENT_SAMPLE_FEE_RATE,
  SETTLEMENT_SAMPLES,
  WINDOW_SAMPLES,
} from '../../scripts/seed-data.mjs';
import {
  resetSeedStaff,
  rollingStarts,
  salePrice,
  samplePayoutMidnight,
  seedBusinessNumber,
  seedDevData,
  insertSeedAds,
  windowRanges,
} from '../../scripts/seed.mjs';

import { describeDb, withRollbackSql } from './test-db';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-01T05:03:00Z');

/** 샵마다 매물 칸 모양이 달라서(상태·방문 결과가 없는 샵도 있다) 여러 샵의 매물을 같이 볼 때 쓰는 모양 */
type SeedSlot = { menu: string; at: number; status?: string; visit?: string };
const slotsOf = (shop: (typeof SEED_SHOPS)[number]) => shop.slots as readonly SeedSlot[];
/** 디자이너 이름 비교용 샵(m·n·o)을 볼 때 쓰는 메뉴·매물 모양 */
type DesignerMenu = { key: string; designer?: string; minutes: number };
type DesignerSlot = SeedSlot & { hold?: boolean | string; book?: string; closeReason?: string };
const menusOf = (shop: (typeof SEED_SHOPS)[number]) => shop.menus as readonly DesignerMenu[];
const isDesignerShop = (shop: (typeof SEED_SHOPS)[number]) =>
  DESIGNER_SEED_SHOP_KEYS.includes(shop.key);
/** 디자이너·매니저와 샵이 없는 계정(S-415, 12/22). 없는 칸이 있는 줄도 같이 볼 때 쓰는 모양 */
type SeedStaff = {
  key: string;
  shop: string;
  designer?: string;
  manager?: boolean;
  ended?: string;
};
const STAFF = SEED_STAFF as readonly SeedStaff[];

/** PNG 파일 머리(IHDR)의 가로·세로 */
function pngSize(file: string) {
  const bytes = readFileSync(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** 테스트 DB의 auth.users에 시드 계정을 만든다(개발 DB에서는 Supabase 관리 기능이 만든다) */
async function createSeedUsers(sql: postgres.TransactionSql) {
  const userIds = Object.fromEntries(SEED_ACCOUNTS.map((a) => [a.key, crypto.randomUUID()]));
  await sql`insert into auth.users ${sql(SEED_ACCOUNTS.map((a) => ({ id: userIds[a.key], email: a.email })))}`;
  return userIds;
}

/** 시드가 아닌 원장님 샵 하나(팀원이 만든 데이터 대신) */
async function createOtherShop(sql: postgres.TransactionSql) {
  const userId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const shopId = crypto.randomUUID();
  await sql`insert into auth.users (id, email) values (${userId}, 'teammate@test.invalid')`;
  await sql`insert into profiles (id, email) values (${userId}, 'teammate@test.invalid')`;
  await sql`insert into owners (id, user_id, name, phone) values (${ownerId}, ${userId}, '팀원', '000-0000-0000')`;
  await sql`insert into shops ${sql({
    id: shopId,
    owner_id: ownerId,
    name: '팀원 샵',
    category: 'hair',
    phone: '000-0000-0000',
    road_address: '경기 안산시 단원구 테스트로 1',
    sido: '경기',
    sigungu: '안산시 단원구',
    sigungu_code: '41273',
    location: 'SRID=4326;POINT(126.83 37.32)',
    business_name: '팀원 샵',
    representative_name: '팀원',
    business_registration_number: '000-00-00000',
    opened_on: '2026-01-01',
    business_doc_path: 'test/doc.jpg',
  })}`;
  return shopId;
}

/** 시드 계정의 샵·메뉴·매물 수 */
async function countSeedRows(sql: postgres.TransactionSql, userIds: Record<string, string>) {
  const ids = Object.values(userIds);
  const [row] = await sql<{ shops: number; menus: number; slots: number }[]>`
    with seed_shops as (
      select s.id from shops s join owners o on o.id = s.owner_id where o.user_id in ${sql(ids)}
    )
    select
      (select count(*)::int from seed_shops) as shops,
      (select count(*)::int from menus where shop_id in (select id from seed_shops)) as menus,
      (select count(*)::int from slots where shop_id in (select id from seed_shops)) as slots`;
  return row;
}

describe('salePrice', () => {
  it('정가 × (1 − 할인율)에서 원 미만만 버린다 (S-203)', () => {
    expect(salePrice(33500, 30)).toBe(23450);
    expect(salePrice(33333, 10)).toBe(29999);
  });
});

describe('시드 사업자등록번호 (#242)', () => {
  it('샵마다 검증번호가 맞는 숫자 10자리(앱이 저장하는 모양)이고 서로 다르다', () => {
    const numbers = SEED_SHOPS.map((_, i) => seedBusinessNumber(i + 1));
    for (const number of numbers) {
      expect(number).toMatch(/^\d{10}$/);
      // 스크립트에 다시 둔 계산이 src/lib/business-number.ts와 같은지
      expect(isValidBusinessNumber(number)).toBe(true);
    }
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});

describe('시간 단위 (#108)', () => {
  it('시드 메뉴 소요 시간과 매물 시작 시각(넣는 시각 기준 상대값)은 30분 단위다', () => {
    for (const shop of SEED_SHOPS) {
      for (const menu of shop.menus) expect(menu.minutes % SLOT_TIME_STEP_MINUTES).toBe(0);
      for (const slot of shop.slots ?? [])
        expect(Math.abs((slot.at * 60) % SLOT_TIME_STEP_MINUTES)).toBe(0);
    }
  });
});

describe('계속 쓰는 시험 매물 시각 (11/2)', () => {
  // NOW는 한국 시간 11/1(일) 14:03. 4일째는 11/5(목)
  const kstHour = (d: Date) => (d.getUTCHours() + 9) % 24;

  it('넣은 날로부터 4~21일째의 11시·15시(한국 시간)이고, 쉬는 요일은 뺀다', () => {
    const base = NOW.getTime();
    const all = rollingStarts(base, []);
    const days = ROLLING_SLOTS.toDay - ROLLING_SLOTS.fromDay + 1;
    expect(all).toHaveLength(days * ROLLING_SLOTS.times.length);
    expect(all[0].toISOString()).toBe('2026-11-05T02:00:00.000Z');
    expect(new Set(all.map(kstHour))).toEqual(new Set(ROLLING_SLOTS.times));
    // 위 매물(최대 72시간 뒤)과 겹치지 않는다
    for (const start of all) expect(start.getTime() - base).toBeGreaterThan(72 * HOUR);

    // 월요일(1)에 쉬는 샵은 월요일이 빠진다
    const closedMonday = rollingStarts(base, [{ weekday: 1, closed: true }]);
    expect(closedMonday.some((d) => new Date(d.getTime() + 9 * HOUR).getUTCDay() === 1)).toBe(
      false,
    );
    expect(closedMonday.length).toBeLessThan(all.length);
  });
});

describe('샘플 정산 지급일 (11/22)', () => {
  const kstDate = (ms: number) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);

  it('넣는 날 바로 전 목요일이 1, 그 전 목요일이 2다(목요일에 넣으면 7일 전이 1)', () => {
    // NOW = 2026-11-01(일) 14:03 KST
    expect(kstDate(samplePayoutMidnight(NOW.getTime(), 1))).toBe('2026-10-29');
    expect(kstDate(samplePayoutMidnight(NOW.getTime(), 2))).toBe('2026-10-22');
    const thursdayNoon = new Date('2026-11-05T03:00:00Z').getTime();
    expect(kstDate(samplePayoutMidnight(thursdayNoon, 1))).toBe('2026-10-29');
  });
});

describe('시간대 매물 샘플 시각 (11/22)', () => {
  const step = SLOT_TIME_STEP_MINUTES * 60 * 1000;
  const base = Math.floor(NOW.getTime() / step) * step;
  const MINUTE = 60 * 1000;

  it('같은 샵의 매물(위 매물·계속 쓰는 시험 매물)과 시간이 겹치지 않는다(겹치면 DB가 막는다)', () => {
    for (const sample of WINDOW_SAMPLES) {
      const shop = SEED_SHOPS.find((s) => s.key === sample.shop);
      expect(shop).toBeDefined();
      if (!shop) continue;
      const minutesOf = (key: string) => shop.menus.find((m) => m.key === key)?.minutes ?? 0;
      const longest = Math.max(...shop.menus.map((m) => m.minutes));
      // 겹침을 막는 상태: 게시예정·게시중·예약됨
      const busy = [
        ...slotsOf(shop)
          .filter((s) => ['scheduled', 'published', 'reserved'].includes(s.status ?? 'published'))
          .map((s) => [base + s.at * HOUR, base + s.at * HOUR + minutesOf(s.menu) * MINUTE]),
        ...rollingStarts(base, shop.hours).map((d) => [
          d.getTime(),
          d.getTime() + longest * MINUTE,
        ]),
      ];
      const ranges = windowRanges(base, shop.hours, sample);
      expect(ranges.length).toBeGreaterThan(0);
      for (const { start, end } of ranges) {
        expect(end.getTime()).toBeGreaterThan(start.getTime());
        for (const [busyStart, busyEnd] of busy) {
          expect(start.getTime() < busyEnd && busyStart < end.getTime()).toBe(false);
        }
      }
    }
  });
});

describe('디자이너 이름 비교용 샵 (S-110, 12/6)', () => {
  const shops = SEED_SHOPS.filter(isDesignerShop);
  const designersOf = (shop: (typeof SEED_SHOPS)[number]) =>
    new Set(menusOf(shop).flatMap((m) => (m.designer ? [m.designer] : [])));

  it('m·n·o가 상록구의 승인된 샵이고 디자이너가 셋·둘·하나다. 다른 시드 샵 메뉴에는 디자이너 이름이 없다', () => {
    expect(shops.map((shop) => shop.key)).toEqual(['m', 'n', 'o']);
    for (const shop of shops) {
      expect(shop.status).toBe('approved');
      // 단원구(41273) 시드 매물을 고르는 E2E(designer-name·extra-options)와 섞이지 않게
      expect(shop.area.sigunguCode).toBe('41271');
    }
    expect(shops.map((shop) => designersOf(shop).size)).toEqual([3, 2, 1]);
    // m에는 디자이너 이름이 빈 메뉴도 있다(빈 이름은 모두와 같은 묶음)
    expect(menusOf(shops[0]).some((m) => !m.designer)).toBe(true);
    for (const shop of shops) {
      for (const name of designersOf(shop)) {
        // DB의 designerNameCheck(앞뒤 공백 없이 비지 않음). E2E designer-name.spec이 검색하는 '하린'과도 다르다
        expect(name).toBe(name.trim());
        expect(name.length).toBeGreaterThan(0);
        expect(name).not.toBe('하린');
      }
    }
    for (const shop of SEED_SHOPS.filter((s) => !isDesignerShop(s))) {
      expect(designersOf(shop).size).toBe(0);
    }
  });

  it('m: 같은 시각에 디자이너 셋의 매물이 있고, 손님 D의 결제 중·예약 옆에 같은 묶음(막힘·마감)과 다른 묶음(열림) 매물이 있다', () => {
    const shop = shops[0];
    const menuOf = (key: string) => menusOf(shop).find((m) => m.key === key);
    const slots = shop.slots as readonly DesignerSlot[];
    const range = (slot: DesignerSlot) => [
      slot.at * 60,
      slot.at * 60 + (menuOf(slot.menu)?.minutes ?? 0),
    ];
    const overlaps = (a: DesignerSlot, b: DesignerSlot) =>
      range(a)[0] < range(b)[1] && range(b)[0] < range(a)[1];
    const sameGroup = (a: DesignerSlot, b: DesignerSlot) => {
      const x = menuOf(a.menu)?.designer;
      const y = menuOf(b.menu)?.designer;
      return !x || !y || x === y;
    };

    const atThree = slots.filter((s) => s.at === 3).map((s) => menuOf(s.menu)?.designer);
    expect(new Set(atThree)).toEqual(new Set(['지수', '민호', '서윤']));

    // 결제 중은 손님 D의 하나뿐(한 사람은 동시에 하나만 홀딩, C-404)
    const held = slots.filter((s) => s.hold);
    expect(held).toHaveLength(1);
    expect(held[0].hold).toBe('d');
    const nearHold = slots.filter((s) => s !== held[0] && overlaps(s, held[0]));
    expect(nearHold.some((s) => sameGroup(s, held[0]))).toBe(true);
    expect(nearHold.some((s) => !sameGroup(s, held[0]))).toBe(true);

    // 예약도 손님 D의 하나. 겹치는 같은 묶음 매물은 '같은 시간 예약'으로 마감됐고, 다른 디자이너 매물은 게시중이다
    const booked = slots.filter((s) => s.status === 'reserved');
    expect(booked).toHaveLength(1);
    expect(booked[0].book).toBe('d');
    const nearBooked = slots.filter((s) => s !== booked[0] && overlaps(s, booked[0]));
    const sameTime = nearBooked.filter((s) => sameGroup(s, booked[0]));
    expect(sameTime.length).toBeGreaterThan(0);
    for (const s of sameTime) {
      expect(s.status).toBe('closed');
      expect(s.closeReason).toBe('same_time_booked');
    }
    expect(
      nearBooked.some((s) => !sameGroup(s, booked[0]) && (s.status ?? 'published') === 'published'),
    ).toBe(true);
  });

  it('디자이너 샵의 시간대는 e의 시간대(10시간 뒤)보다 늦게 시작한다. 시간대를 고르는 E2E(report·interest-slot)가 계속 e를 쓰게', () => {
    const atOf = (shop: string) => WINDOW_SAMPLES.find((w) => w.shop === shop)?.at ?? 0;
    for (const key of DESIGNER_SEED_SHOP_KEYS) expect(atOf(key)).toBeGreaterThan(atOf('e'));
  });
});

describe('디자이너·매니저와 샵이 없는 시드 계정 (S-415, 12/22)', () => {
  const designerNames = SEED_SHOPS.filter(isDesignerShop).flatMap((shop) =>
    [...new Set(menusOf(shop).flatMap((m) => m.designer ?? []))].map((name) => ({
      shop: shop.key,
      name,
    })),
  );

  it('모두 디자이너 비교용 샵(m·n·o)의 디자이너나 매니저이고, 서윤과 소이는 초대해 볼 수 있게 비어 있다', () => {
    for (const { shop, designer, manager } of STAFF) {
      expect(DESIGNER_SEED_SHOP_KEYS).toContain(shop);
      if (designer) expect(designerNames).toContainEqual({ shop, name: designer });
      else expect(manager).toBe(true);
    }
    // 한 디자이너에 지금 연결된 계정은 하나다(DB shop_members_designer_id_active_unique)
    const linked = STAFF.filter((s) => !s.ended && s.designer).map((s) => s.designer);
    expect(new Set(linked).size).toBe(linked.length);
    expect(designerNames.map((d) => d.name).filter((name) => !linked.includes(name))).toEqual([
      '서윤',
      '소이',
    ]);
  });

  it('디자이너마다 프로필이 하나씩 있고, 글자 수 규칙을 지키며, 사진은 정사각형 그림이다. 서윤만 사진과 소개가 비어 있다', () => {
    expect(SEED_DESIGNERS.map(({ shop, name }) => ({ shop, name }))).toEqual(designerNames);
    for (const { title, intro } of SEED_DESIGNERS) {
      expect(Array.from(title).length).toBeLessThanOrEqual(DESIGNER_TITLE_MAX);
      expect(Array.from(intro ?? '').length).toBeLessThanOrEqual(DESIGNER_INTRO_MAX);
      expect([title, intro]).toEqual([title.trim(), intro?.trim()]);
    }
    for (const { photo } of SEED_DESIGNERS) {
      if (!photo) continue;
      const { width, height } = pngSize(`scripts/seed-images/${photo}`);
      expect(width).toBe(height);
    }
    expect(SEED_DESIGNERS.filter((d) => !d.photo || !d.intro).map((d) => d.name)).toEqual(['서윤']);
  });
});

describe('시드 광고 (A-110 ③, 12/10)', () => {
  it('자리가 그 대상의 자리이고, 네 자리에 하나 이상씩 있다(고객 홈 배너는 돌아가는 모습을 보게 둘)', () => {
    for (const ad of SEED_ADS) {
      expect(AD_PLACEMENTS[ad.audience as keyof typeof AD_PLACEMENTS]).toContain(ad.placement);
    }
    const count = (placement: string) => SEED_ADS.filter((ad) => ad.placement === placement).length;
    expect(Object.values(AD_PLACEMENTS).flat().map(count)).toEqual([2, 1, 1, 1]);
  });

  it('운영자 광고 관리의 입력 규칙을 지킨다: 제목 30자, 설명은 목록 사이 카드만 40자, https 링크, 순서 0~999', () => {
    expect(SEED_AD_LINK.startsWith('https://')).toBe(true);
    for (const ad of SEED_ADS) {
      expect(Array.from(ad.title).length).toBeLessThanOrEqual(30);
      const description = 'description' in ad ? ad.description : undefined;
      if (ad.placement === 'list_card') {
        expect(Array.from(description ?? '').length).toBeLessThanOrEqual(40);
      } else {
        expect(description).toBeUndefined();
      }
      expect(Number.isInteger(ad.sortOrder) && ad.sortOrder >= 0 && ad.sortOrder <= 999).toBe(true);
    }
  });

  it('그림은 투리 그림 파일이고, 목록 사이 카드는 정사각형·배너 자리는 3:1이다(12/10 #823·#824 리뷰)', () => {
    for (const ad of SEED_ADS) {
      expect(Object.keys(SEED_AD_IMAGES)).toContain(ad.image);
      const { width, height } = pngSize(
        SEED_AD_IMAGES[ad.image as keyof typeof SEED_AD_IMAGES].file,
      );
      expect(width / height).toBe(ad.placement === 'list_card' ? 1 : 3);
    }
    for (const image of Object.values(SEED_AD_IMAGES)) {
      expect(image.path.startsWith('seed/')).toBe(true);
    }
  });
});

describeDb('시드 데이터 (실제 DB)', () => {
  it('DB 제약을 통과하고, 다시 넣어도 같은 수이며 시드가 아닌 데이터는 남긴다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const first = await seedDevData(sql, { now: NOW, userIds });
      expect(first.shops).toBe(SEED_SHOPS.length);
      expect(await countSeedRows(sql, userIds)).toEqual({
        shops: first.shops,
        menus: first.menus,
        slots: first.slots,
      });

      // 예약자 이름은 닉네임과 다르다(원장님 화면에 이름이 보이는지 가려 보려고, #375)
      const names = await sql<{ name: string; nickname: string }[]>`
        select name, nickname from customers where user_id in ${sql(Object.values(userIds))}`;
      expect(names.length).toBeGreaterThan(0);
      expect(names.every((c) => c.name.startsWith('샘플') && c.name !== c.nickname)).toBe(true);

      // 팀원이 시드 샵으로 시험하며 남긴 새 표의 줄도 다시 넣을 때 같이 지운다(11/22)
      const [target] = await sql<{ reservation_id: string; shop_id: string }[]>`
        select r.id as reservation_id, s.id as shop_id from reservations r
        join slots sl on sl.id = r.slot_id join shops s on s.id = sl.shop_id
        join owners ow on ow.id = s.owner_id
        where ow.user_id = ${userIds['owner-a']} limit 1`;
      await sql`insert into agreed_cancel_requests ${sql({
        reservation_id: target.reservation_id,
        requested_by: userIds['owner-a'],
        reason: 'other',
        status: 'requested',
        requested_at: NOW,
        expires_at: new Date(NOW.getTime() + 24 * HOUR),
      })}`;
      await sql`insert into settlement_holds ${sql({
        shop_id: target.shop_id,
        reason: '시험',
        reason_code: 'other',
        held_by: userIds['admin-a'],
        held_at: NOW,
      })}`;
      await sql`insert into payout_account_changes ${sql({
        shop_id: target.shop_id,
        changed_by: userIds['owner-a'],
        bank_code: '004',
        account_last4: '0000',
      })}`;

      // 광고(A-110 ③): 시드 운영자가 운영자 화면에서 시험으로 만든 광고는 다시 넣을 때 지우고, 다른 운영자 광고는 남긴다
      const adRow = (createdBy: string) => ({
        audience: 'customer',
        placement: 'home_banner',
        image_path: 'ads/test.png',
        title: '시험 광고',
        link_url: 'https://example.com',
        starts_at: NOW,
        ends_at: new Date(NOW.getTime() + 24 * HOUR),
        created_by: createdBy,
      });
      const [triedAd] = await sql<{ id: string }[]>`
        insert into ads ${sql(adRow(userIds['admin-a']))} returning id`;
      await sql`insert into ad_daily_stats ${sql({ ad_id: triedAd.id, stat_date: '2026-11-01', impressions: 1 })}`;
      const otherShopId = await createOtherShop(sql);
      const [teammate] = await sql<{ id: string }[]>`
        select id from profiles where email = 'teammate@test.invalid'`;
      const [otherAd] = await sql<{ id: string }[]>`
        insert into ads ${sql(adRow(teammate.id))} returning id`;
      const second = await seedDevData(sql, { now: new Date(NOW.getTime() + HOUR), userIds });
      expect(second).toEqual(first);
      expect(await countSeedRows(sql, userIds)).toEqual({
        shops: first.shops,
        menus: first.menus,
        slots: first.slots,
      });
      const [other] = await sql`select count(*)::int as n from shops where id = ${otherShopId}`;
      expect(other.n).toBe(1);
      const [left] = await sql<{ agreed: number; holds: number; changes: number }[]>`
        select
          (select count(*)::int from agreed_cancel_requests where reservation_id = ${target.reservation_id}) as agreed,
          (select count(*)::int from settlement_holds where shop_id = ${target.shop_id}) as holds,
          (select count(*)::int from payout_account_changes where shop_id = ${target.shop_id}) as changes`;
      expect(left).toEqual({ agreed: 0, holds: 0, changes: 0 });
      const ads = await sql<
        { id: string }[]
      >`select id from ads where id in ${sql([triedAd.id, otherAd.id])}`;
      expect(ads.map((ad) => ad.id)).toEqual([otherAd.id]);
    });
  });

  it('광고: 시드 운영자가 만든 5개가 넣은 때 하루 전부터 1년 뒤까지 켜져 있고, 날짜별 숫자는 한국 날짜로 들어간다 (A-110 ③)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const result = await seedDevData(sql, { now: NOW, userIds });
      expect(result.ads).toBe(SEED_ADS.length);
      const ads = await sql<
        { id: string; placement: string; enabled: boolean; starts_at: Date; ends_at: Date }[]
      >`select id, placement, enabled, starts_at, ends_at from ads
        where created_by = ${userIds['admin-a']} order by placement, sort_order`;
      expect(ads).toHaveLength(SEED_ADS.length);
      for (const ad of ads) {
        expect(ad.enabled).toBe(true);
        expect(ad.starts_at.getTime()).toBe(NOW.getTime() - 24 * HOUR);
        expect(ad.ends_at.getTime()).toBe(NOW.getTime() + 365 * 24 * HOUR);
      }
      const stats = await sql<{ stat_date: string; impressions: number; clicks: number }[]>`
        select stat_date::text, impressions, clicks from ad_daily_stats
        where ad_id in ${sql(ads.map((ad) => ad.id))} order by stat_date, impressions`;
      expect(stats).toHaveLength(SEED_ADS.flatMap((ad) => ad.stats).length);
      // NOW는 11/1 14:03(한국 시간)이라 1일 전은 10/31, 2일 전은 10/30
      expect(new Set(stats.map((row) => row.stat_date))).toEqual(
        new Set(['2026-10-30', '2026-10-31']),
      );
    });
  });

  it('광고: 한국 자정 직후(UTC로는 전날)에 넣어도 날짜별 숫자는 한국 날짜로 들어간다 (A-110 ③)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      // NOW로 넣은 시드 광고를 지우고 한국 시간 11/1 00:30(UTC 10/31 15:30)으로 다시 넣는다
      const adminId = userIds['admin-a'];
      await sql`delete from ad_daily_stats
        where ad_id in (select id from ads where created_by = ${adminId})`;
      await sql`delete from ads where created_by = ${adminId}`;
      await insertSeedAds(sql, { now: new Date('2026-10-31T15:30:00Z'), adminId });
      const stats = await sql<{ stat_date: string }[]>`
        select distinct s.stat_date::text from ad_daily_stats s join ads a on a.id = s.ad_id
        where a.created_by = ${adminId} order by 1`;
      // 한국 날짜로 1일 전은 10/31, 2일 전은 10/30. UTC 날짜로 넣으면 10/30·10/29가 된다
      expect(stats.map((row) => row.stat_date)).toEqual(['2026-10-30', '2026-10-31']);
    });
  });

  it('시간대 매물: 바로 게시중인 것과 게시예정인 것이 있고, 서비스 할인가가 맞다 (#308, 11/22)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const result = await seedDevData(sql, { now: NOW, userIds });
      const windows = await sql<{ id: string; status: string; publish_at: Date }[]>`
        select w.id, w.status, w.publish_at from slot_windows w
        join shops s on s.id = w.shop_id join owners ow on ow.id = s.owner_id
        where ow.user_id in ${sql(Object.values(userIds))}`;
      expect(windows).toHaveLength(result.windows);
      expect(new Set(windows.map((w) => w.status))).toEqual(new Set(['published', 'scheduled']));
      for (const w of windows) {
        expect(w.status).toBe(w.publish_at <= NOW ? 'published' : 'scheduled');
      }
      const menus = await sql<{ list_price: number; discount_rate: number; sale_price: number }[]>`
        select list_price, discount_rate, sale_price from slot_window_menus
        where window_id in ${sql(windows.map((w) => w.id))}`;
      expect(menus.length).toBeGreaterThanOrEqual(windows.length);
      for (const m of menus) expect(m.sale_price).toBe(salePrice(m.list_price, m.discount_rate));
    });
  });

  it('디자이너 샵(m·n·o): 매물·시간대 서비스에 메뉴의 디자이너 이름이 그대로 들어가고, 손님 D의 결제 중·예약이 하나씩 있다 (S-110, 12/6)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const seedUsers = Object.values(userIds);
      // 앱이 올릴 때처럼 메뉴의 디자이너 이름을 복사한다(매물·시간대 서비스 모두)
      const slotMismatch = await sql`
        select sl.id from slots sl join menus m on m.id = sl.menu_id
        join shops s on s.id = sl.shop_id join owners o on o.id = s.owner_id
        where o.user_id in ${sql(seedUsers)} and (sl.designer_name is distinct from m.designer_name or sl.designer_id is distinct from m.designer_id)`;
      expect(slotMismatch).toHaveLength(0);
      const windowMismatch = await sql`
        select wm.window_id from slot_window_menus wm join menus m on m.id = wm.menu_id
        join slot_windows w on w.id = wm.window_id
        join shops s on s.id = w.shop_id join owners o on o.id = s.owner_id
        where o.user_id in ${sql(seedUsers)} and (wm.designer_name is distinct from m.designer_name or wm.designer_id is distinct from m.designer_id)`;
      expect(windowMismatch).toHaveLength(0);
      // 메뉴의 이름과 디자이너가 늘 같은 사람이다(S-414, 연결 33)
      const menuMismatch = await sql`
        select m.id from menus m left join designers d on d.id = m.designer_id
        join shops s on s.id = m.shop_id join owners o on o.id = s.owner_id
        where o.user_id in ${sql(seedUsers)} and m.designer_name is distinct from d.name`;
      expect(menuMismatch).toHaveLength(0);
      // 디자이너 이름이 있는 매물은 디자이너 샵에만 있다
      const named = await sql<{ owner: string }[]>`
        select distinct o.user_id as owner from slots sl
        join shops s on s.id = sl.shop_id join owners o on o.id = s.owner_id
        where o.user_id in ${sql(seedUsers)} and sl.designer_name is not null`;
      expect(new Set(named.map((row) => row.owner))).toEqual(
        new Set(DESIGNER_SEED_SHOP_KEYS.map((key) => userIds[`owner-${key}`])),
      );
      const [d] = await sql<{ held: number; booked: number }[]>`
        select
          (select count(*)::int from slots sl join customers c on c.id = sl.hold_customer_id
            where c.user_id = ${userIds['customer-d']}) as held,
          (select count(*)::int from reservations r join customers c on c.id = r.customer_id
            where c.user_id = ${userIds['customer-d']} and r.status = 'confirmed') as booked`;
      expect(d).toEqual({ held: 1, booked: 1 });
    });
  });

  /** DB에 있는 디자이너·매니저와 샵이 없는 시드 계정의 연결. 시드 목록과 견줄 수 있게 계정 이름으로 읽는다 */
  async function readStaff(sql: postgres.TransactionSql, userIds: Record<string, string>) {
    return sql<
      {
        key: string;
        shop: string;
        designer: string | null;
        manager: boolean;
        ended: string | null;
        endedBy: string | null;
      }[]
    >`
      select split_part(p.email, '@', 1) as key, split_part(sp.email, '@', 1) as shop,
        d.name as designer, m.is_manager as manager, m.end_reason as ended,
        split_part(ep.email, '@', 1) as "endedBy"
      from shop_members m
      join owners o on o.id = m.owner_id join profiles p on p.id = o.user_id
      join shops s on s.id = m.shop_id join owners so on so.id = s.owner_id
      join profiles sp on sp.id = so.user_id
      left join designers d on d.id = m.designer_id
      left join owners e on e.id = m.ended_by left join profiles ep on ep.id = e.user_id
      where o.user_id in ${sql(STAFF.map((s) => userIds[s.key]))}
      order by p.email`;
  }
  /** 처음 넣었을 때 있어야 하는 연결. 스스로 나간 연결은 본인이, 내보낸 연결은 원장님이 끝냈다 */
  const INITIAL_STAFF = STAFF.map(({ key, shop, designer, manager, ended }) => ({
    key,
    shop: `owner-${shop}`,
    designer: designer ?? null,
    manager: manager ?? false,
    ended: ended ?? null,
    endedBy: ended ? (ended === 'left' ? key : `owner-${shop}`) : null,
  })).sort((a, b) => (a.key < b.key ? -1 : 1));
  const shopIdOf = async (sql: postgres.TransactionSql, ownerUserId: string) => {
    const [row] = await sql<{ id: string }[]>`
      select s.id from shops s join owners o on o.id = s.owner_id where o.user_id = ${ownerUserId}`;
    return row.id;
  };

  it('디자이너·매니저 계정이 목록대로 샵에 연결되고, 샵이 없는 계정은 끝난 연결만 있다. 디자이너 직급·소개도 들어간다 (S-415, 12/22)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const result = await seedDevData(sql, { now: NOW, userIds });
      expect(result.staff).toBe(STAFF.length);
      expect([...(await readStaff(sql, userIds))]).toEqual(INITIAL_STAFF);

      const designers = await sql<{ name: string; title: string | null; intro: string | null }[]>`
        select d.name, d.title, d.intro from designers d
        join shops s on s.id = d.shop_id join owners o on o.id = s.owner_id
        where o.user_id in ${sql(Object.values(userIds))}`;
      const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
      expect([...designers].sort(byName)).toEqual(
        SEED_DESIGNERS.map(({ name, title, intro }) => ({
          name,
          title,
          intro: intro ?? null,
        })).sort(byName),
      );
    });
  });

  it('디자이너·매니저 계정만 되돌리면 그 계정이 만든 것만 지워 처음 상태로 돌아가고, 다른 시드와 팀원 데이터는 그대로다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const teammateShopId = await createOtherShop(sql);
      const before = await countSeedRows(sql, userIds);
      const shopId = await shopIdOf(sql, userIds['owner-m']);

      // 팀원이 시험하면서 바꾼 것 ① 지수가 매물을 올렸고, 원장님이 그 매물을 재등록했다
      const [menu] = await sql<{ id: string; designer_id: string }[]>`
        select id, designer_id from menus where shop_id = ${shopId} and designer_name = '지수' limit 1`;
      const addSlot = async (createdBy: string, days: number, relistedFrom: string | null) => {
        const id = crypto.randomUUID();
        const startAt = new Date(NOW.getTime() + days * 24 * HOUR);
        await sql`insert into slots ${sql({
          id,
          shop_id: shopId,
          menu_id: menu.id,
          service_type: 'cut',
          menu_name: '여성 커트',
          designer_name: '지수',
          designer_id: menu.designer_id,
          list_price: 26000,
          duration_minutes: 60,
          discount_rate: 30,
          sale_price: 18200,
          start_at: startAt,
          end_at: new Date(startAt.getTime() + HOUR),
          publish_at: new Date(startAt.getTime() - 48 * HOUR),
          status: 'scheduled',
          created_by: createdBy,
          relisted_from_slot_id: relistedFrom,
        })}`;
        return id;
      };
      const bySelf = await addSlot(userIds['designer-jisu'], 40, null);
      const byOwner = await addSlot(userIds['owner-m'], 41, bySelf);
      // ② 원장님이 민호를 내보내고 목록에서 숨겼다
      await sql`
        update shop_members set ended_at = ${NOW}, end_reason = 'removed',
          ended_by = (select id from owners where user_id = ${userIds['owner-m']})
        where ended_at is null and owner_id = (select id from owners where user_id = ${userIds['designer-minho']})`;
      await sql`update designers set hidden_at = ${NOW} where shop_id = ${shopId} and name = '민호'`;
      // ③ 샵이 없던 계정 A가 초대를 받아 서윤이 됐다
      await sql`
        insert into shop_members (shop_id, owner_id, role, designer_id, invited_by)
        select ${shopId}, (select id from owners where user_id = ${userIds['noshop-a']}), 'staff',
          (select id from designers where shop_id = ${shopId} and name = '서윤'),
          (select id from owners where user_id = ${userIds['owner-m']})`;
      expect([...(await readStaff(sql, userIds))]).not.toEqual(INITIAL_STAFF);

      expect(await resetSeedStaff(sql, { now: NOW, userIds })).toEqual({
        inserted: STAFF.length,
        skipped: [],
      });
      expect([...(await readStaff(sql, userIds))]).toEqual(INITIAL_STAFF);
      // 숨긴 민호가 새로 생기지 않고 그대로 다시 보인다
      const designers = await sql<{ name: string; hidden_at: Date | null }[]>`
        select name, hidden_at from designers where shop_id = ${shopId} order by sort_order`;
      expect([...designers]).toEqual(
        ['지수', '민호', '서윤'].map((name) => ({ name, hidden_at: null })),
      );
      // 지수가 올린 매물만 지워지고, 원장님이 재등록한 매물은 원래 매물 연결만 끊긴 채 남는다
      const slots = await sql<{ id: string; relisted_from_slot_id: string | null }[]>`
        select id, relisted_from_slot_id from slots where id in ${sql([bySelf, byOwner])}`;
      expect([...slots]).toEqual([{ id: byOwner, relisted_from_slot_id: null }]);
      expect(await countSeedRows(sql, userIds)).toEqual({ ...before, slots: before.slots + 1 });
      expect(await sql`select id from shops where id = ${teammateShopId}`).toHaveLength(1);
    });
  });

  it('연결할 디자이너에 팀원 계정이 들어와 있으면 그 연결은 건드리지 않고, 그 시드 계정은 샵 없이 둔다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const shopId = await shopIdOf(sql, userIds['owner-o']);
      // 도윤 자리를 비우고 팀원 계정이 초대로 들어왔다
      await sql`
        update shop_members set ended_at = ${NOW}, end_reason = 'left', ended_by = owner_id
        where ended_at is null and owner_id = (select id from owners where user_id = ${userIds['designer-doyun']})`;
      await createOtherShop(sql);
      const [teammate] = await sql<{ id: string }[]>`
        select o.id from owners o join profiles p on p.id = o.user_id where p.email = 'teammate@test.invalid'`;
      await sql`
        update shop_members set ended_at = greatest(joined_at, ${NOW}), end_reason = 'withdrawn', ended_by = owner_id
        where owner_id = ${teammate.id}`;
      await sql`
        insert into shop_members (shop_id, owner_id, role, designer_id, invited_by)
        select ${shopId}, ${teammate.id}, 'staff',
          (select id from designers where shop_id = ${shopId} and name = '도윤'),
          (select id from owners where user_id = ${userIds['owner-o']})`;

      const result = await resetSeedStaff(sql, { now: NOW, userIds });
      expect(result.skipped).toEqual(['designer-doyun']);
      expect((await readStaff(sql, userIds)).map((row) => row.key)).not.toContain('designer-doyun');
      expect(
        await sql`select id from shop_members where owner_id = ${teammate.id} and shop_id = ${shopId} and ended_at is null`,
      ).toHaveLength(1);
    });
  });

  it('샘플 정산 묶음은 목요일 정산 묶기 계산과 금액·기간이 같다 (11/13 결정, 11/22)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const result = await seedDevData(sql, { now: NOW, userIds });
      expect(result.settlements).toBe(SETTLEMENT_SAMPLES.length);
      const settlements = await sql<
        {
          id: string;
          shop_id: string;
          period_start: string;
          period_end: string;
          item_count: number;
          total_base_amount: number;
          total_fee_amount: number;
          penalty_deducted: number;
          payout_amount: number;
          status: string;
        }[]
      >`
        select st.id, st.shop_id, st.period_start::text, st.period_end::text, st.item_count,
          st.total_base_amount, st.total_fee_amount, st.penalty_deducted, st.payout_amount, st.status
        from settlements st join shops s on s.id = st.shop_id join owners ow on ow.id = s.owner_id
        where ow.user_id in ${sql(Object.values(userIds))}`;
      expect(settlements.map((st) => st.status).sort()).toEqual(
        SETTLEMENT_SAMPLES.map((sample) => sample.status).sort(),
      );

      for (const st of settlements) {
        // 지급일은 목요일
        const [year, month, day] = st.period_end.split('-').map(Number);
        expect(new Date(Date.UTC(year, month - 1, day)).getUTCDay()).toBe(4);

        const items = await sql<
          {
            order_id: string;
            kind: string;
            base_amount: number;
            fee_rate: number;
            fee_amount: number;
            fee_vat: number;
            payment_fee_rate: string;
            payment_fee: number;
            payment_fee_vat: number;
            payout_amount: number;
            sale_price: number;
            options_amount: number;
            skipped_options_amount: number;
            new_customer: boolean | null;
            discount_rate: number;
            penalty_rate: number | null;
            occurred_at: Date;
          }[]
        >`
          select si.order_id, si.kind, si.base_amount, si.fee_rate, si.fee_amount, si.fee_vat,
            si.payment_fee_rate, si.payment_fee, si.payment_fee_vat, si.payout_amount,
            o.sale_price, o.options_amount, r.skipped_options_amount, r.new_customer,
            sl.discount_rate, rf.penalty_rate,
            coalesce(r.cancelled_at, r.visit_recorded_at) as occurred_at
          from settlement_items si join orders o on o.id = si.order_id
          join slots sl on sl.id = o.slot_id join reservations r on r.order_id = o.id
          left join refunds rf on rf.reservation_id = r.id
          where si.settlement_id = ${st.id}`;
        const previous =
          settlements
            .filter((other) => other.shop_id === st.shop_id && other.period_end < st.period_end)
            .map((other) => other.period_end)
            .sort()
            .at(-1) ?? null;
        const draft = buildShopSettlement({
          payoutDate: st.period_end,
          previousPayoutDate: previous,
          items: items.map((item) => ({
            orderId: item.order_id,
            kind:
              item.kind === 'penalty'
                ? { kind: 'penalty' as const, penaltyRate: item.penalty_rate ?? -1 }
                : { kind: item.kind as 'sale' | 'no_show' },
            bookingAmount: item.sale_price + item.options_amount - item.skipped_options_amount,
            discountRate: item.discount_rate,
            newCustomer: item.new_customer === true,
            couponAmount: 0,
            occurredAt: item.occurred_at,
          })),
          penalties: [],
          paymentFeeRate: SETTLEMENT_SAMPLE_FEE_RATE,
        });
        expect({
          periodStart: st.period_start,
          itemCount: st.item_count,
          totalBaseAmount: st.total_base_amount,
          totalFeeAmount: st.total_fee_amount,
          penaltyDeducted: st.penalty_deducted,
          payoutAmount: st.payout_amount,
        }).toEqual({
          periodStart: draft.periodStart,
          itemCount: draft.itemCount,
          totalBaseAmount: draft.totalBaseAmount,
          totalFeeAmount: draft.totalFeeAmount,
          penaltyDeducted: draft.penaltyDeducted,
          payoutAmount: draft.payoutAmount,
        });
        for (const expected of draft.items) {
          const row = items.find((item) => item.order_id === expected.orderId);
          expect({
            kind: row?.kind,
            baseAmount: row?.base_amount,
            feeRate: row?.fee_rate,
            feeAmount: row?.fee_amount,
            feeVat: row?.fee_vat,
            paymentFeeRate: Number(row?.payment_fee_rate),
            paymentFee: row?.payment_fee,
            paymentFeeVat: row?.payment_fee_vat,
            payoutAmount: row?.payout_amount,
          }).toEqual({
            kind: expected.kind,
            baseAmount: expected.baseAmount,
            feeRate: expected.feeRate,
            feeAmount: expected.feeAmount,
            feeVat: expected.feeVat,
            paymentFeeRate: expected.paymentFeeRate,
            paymentFee: expected.paymentFee,
            paymentFeeVat: expected.paymentFeeVat,
            payoutAmount: expected.payoutAmount,
          });
        }
      }
    });
  });

  it('운영자 시드(admin-a)만 운영자 권한이 켜지고, 고객·원장님 계정은 만들지 않는다(11/14)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const rows = await sql<{ id: string; is_admin: boolean }[]>`
        select id, is_admin from profiles where id in ${sql(Object.values(userIds))}`;
      const adminOf = new Map(rows.map((row) => [row.id, row.is_admin]));
      expect(adminOf.get(userIds['admin-a'])).toBe(true);
      expect(adminOf.get(userIds['owner-a'])).toBe(false);
      expect(adminOf.get(userIds['customer-a'])).toBe(false);
      const [accounts] = await sql<{ customers: number; owners: number }[]>`
        select
          (select count(*)::int from customers where user_id = ${userIds['admin-a']}) as customers,
          (select count(*)::int from owners where user_id = ${userIds['admin-a']}) as owners`;
      expect(accounts).toEqual({ customers: 0, owners: 0 });
      // 운영자 시드는 운영자 프로필(#372)도 있다
      const adminProfiles = await sql<{ user_id: string; name: string }[]>`
        select user_id, name from admin_profiles where user_id in ${sql(Object.values(userIds))}`;
      expect(adminProfiles).toEqual([{ user_id: userIds['admin-a'], name: '샘플 운영자 A' }]);
    });
  });

  it('시드 손님은 첫 로그인 안내를 본 것으로 넣는다(넣는 시각). PR 사진·직접 확인에 안내 창이 덮이지 않게 (C-107, #643)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const customerUserIds = Object.entries(userIds)
        .filter(([account]) => account.startsWith('customer-'))
        .map(([, id]) => id);
      const rows = await sql<{ seen_at: Date | null }[]>`
        select onboarding_seen_at as seen_at from customers where user_id in ${sql(customerUserIds)}`;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((row) => row.seen_at?.toISOString() ?? null)).toEqual(
        rows.map(() => NOW.toISOString()),
      );
    });
  });

  it('원장님 A의 샵에 매물 저장 상태 6가지가 모두 있고, 재등록·홀딩·할인가가 맞다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const slots = await sql<
        {
          id: string;
          status: string;
          list_price: number;
          discount_rate: number;
          sale_price: number;
          start_at: Date;
          relisted_from_slot_id: string | null;
          hold_expires_at: Date | null;
        }[]
      >`
        select sl.* from slots sl
        join shops s on s.id = sl.shop_id
        join owners o on o.id = s.owner_id
        where o.user_id = ${userIds['owner-a']}`;

      expect(new Set(slots.map((s) => s.status))).toEqual(new Set(SLOT_STATUSES));
      // 넣는 시각(05:03 UTC)을 30분 단위로 내려서 시작 시각이 모두 :00·:30이다(#108)
      for (const s of slots)
        expect(s.start_at.getTime() % (SLOT_TIME_STEP_MINUTES * 60 * 1000)).toBe(0);
      for (const s of slots) {
        expect(s.sale_price).toBe(salePrice(s.list_price, s.discount_rate));
      }

      const relisted = slots.find((s) => s.relisted_from_slot_id);
      const cancelled = slots.find((s) => s.id === relisted?.relisted_from_slot_id);
      expect(cancelled?.status).toBe('cancelled');
      expect(cancelled?.start_at).toEqual(relisted?.start_at);

      const held = slots.filter((s) => s.hold_expires_at);
      expect(held).toHaveLength(1);
      expect(held[0].hold_expires_at).toEqual(new Date(NOW.getTime() + 10 * 60 * 1000));
    });
  });

  it('승인 대기·반려 샵이 하나씩 있고, 시흥시 샵에는 매물이 없다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      await seedDevData(sql, { now: NOW, userIds });
      const rows = await sql<
        { status: string; sigungu: string; rejection_reason: string | null; slots: number }[]
      >`
        select s.status, s.sigungu, s.rejection_reason,
          (select count(*)::int from slots where shop_id = s.id) as slots
        from shops s join owners o on o.id = s.owner_id
        where o.user_id in ${sql(Object.values(userIds))}`;

      expect(rows.filter((r) => r.status === 'pending')).toHaveLength(1);
      const rejected = rows.filter((r) => r.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0].rejection_reason).toBeTruthy();
      expect(rows.find((r) => r.sigungu === '시흥시')?.slots).toBe(0);
    });
  });

  it('예약된·완료된·취소된 매물마다 예약이 하나씩 있고, 고객 B·C 이력과 취소 환불이 맞다 (#18)', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = await createSeedUsers(sql);
      const result = await seedDevData(sql, { now: NOW, userIds });
      const rows = await sql<
        {
          customer: string;
          shop_owner: string;
          slot_status: string;
          status: string;
          visit_result: string | null;
          code: string;
          amount: number;
          band: string | null;
          penalty_rate: number | null;
          refund_amount: number | null;
          penalty_amount: number | null;
        }[]
      >`
        select p.email as customer, op.email as shop_owner, sl.status as slot_status,
          r.status, r.visit_result, r.code, o.amount,
          rf.band, rf.penalty_rate, rf.refund_amount, rf.penalty_amount
        from reservations r
        join orders o on o.id = r.order_id
        join slots sl on sl.id = r.slot_id
        join shops s on s.id = sl.shop_id
        join owners ow on ow.id = s.owner_id
        join profiles op on op.id = ow.user_id
        join customers c on c.id = r.customer_id
        join profiles p on p.id = c.user_id
        left join refunds rf on rf.reservation_id = r.id
        where c.user_id in ${sql(Object.values(userIds))}`;

      expect(rows).toHaveLength(result.reservations);
      const [{ booked }] = await sql<{ booked: number }[]>`
        select count(*)::int as booked from slots sl join shops s on s.id = sl.shop_id
        join owners ow on ow.id = s.owner_id
        where ow.user_id in ${sql(Object.values(userIds))} and sl.status in ('reserved', 'completed', 'cancelled')`;
      expect(rows).toHaveLength(booked);

      const expected = { reserved: 'confirmed', completed: 'completed', cancelled: 'cancelled' };
      for (const r of rows) {
        expect(r.status).toBe(expected[r.slot_status as keyof typeof expected]);
        expect(r.code).toMatch(/^\d{12}$/);
      }

      // 고객 A는 이력 없음, B는 원장님 A 샵 이용 이력(신규 고객 전용 매물이 안 보여야 한다)
      expect(rows.filter((r) => r.customer.startsWith('customer-a@'))).toHaveLength(0);
      expect(
        rows.some(
          (r) =>
            r.customer.startsWith('customer-b@') &&
            r.shop_owner.startsWith('owner-a@') &&
            r.status === 'completed',
        ),
      ).toBe(true);

      // 고객 C는 예정·이용 완료·취소가 하나씩
      const c = rows.filter((r) => r.customer.startsWith('customer-c@')).map((r) => r.status);
      expect(c.sort()).toEqual(['cancelled', 'completed', 'confirmed']);

      // 취소: 시작 24시간 이상 전이라 위약금 30%, 환불 + 위약금 = 결제액
      const cancelled = rows.find((r) => r.status === 'cancelled');
      expect(cancelled?.band).toBe('over_24h');
      expect(cancelled?.penalty_rate).toBe(30);
      expect((cancelled?.refund_amount ?? 0) + (cancelled?.penalty_amount ?? 0)).toBe(
        cancelled?.amount,
      );
      // 노쇼: 원장님 A 샵 매물 하나 + 샘플 정산 거래
      const noShows =
        SEED_SHOPS.flatMap(slotsOf).filter((slot) => slot.visit === 'no_show').length +
        SETTLEMENT_SAMPLES.flatMap((sample) => sample.items).filter(
          (item) => item.result === 'no_show',
        ).length;
      expect(rows.filter((r) => r.visit_result === 'no_show')).toHaveLength(noShows);
    });
  });
});

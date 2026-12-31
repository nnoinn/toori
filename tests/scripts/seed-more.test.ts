// 샘플 더 넣기(scripts/seed-more.mjs)의 계산과 내용. DB에 실제로 들어가는지는 tests/db/seed-more.test.ts가 본다

import { describe, expect, it } from 'vitest';

import { MENU_LIMITS } from '@/app/owner/(console)/settings/menu/menu';
import { SHOP_IMAGE_LIMITS } from '@/app/owner/(console)/settings/images/shop-images';
import { SHOP_PROFILE_LIMITS } from '@/app/owner/(console)/settings/shop/shop-profile';
import {
  DESIGNER_INTRO_MAX,
  DESIGNER_NAME_MAX,
  DESIGNER_TITLE_MAX,
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
  EXTRA_OPTIONS_PER_MENU,
} from '@/server/policy';

import { createBusy, openRange } from '../../scripts/seed-more.mjs';
import { MORE_PHOTOS, MORE_SHOPS } from '../../scripts/seed-more-data.mjs';

type Menu = {
  name: string;
  description?: string;
  designer?: string;
  options?: { name: string; group?: string }[];
};
type Shop = {
  key: string;
  name: string;
  description?: string;
  addressDetail?: string;
  photos: number;
  menus: Menu[];
  designers?: { name: string; title: string | null; intro: string | null }[];
};
const SHOPS = MORE_SHOPS as unknown as readonly Shop[];
const HOUR = 60 * 60 * 1000;
/** 2027-01-05(화) 0시, 한국 시간 */
const TUESDAY = Date.parse('2027-01-05T00:00:00+09:00');

describe('샘플 더 넣기', () => {
  it('영업시간 안에서만 매물을 올리고, 쉬는 날에는 올리지 않는다', () => {
    const hours = [
      { weekday: 1, closed: true },
      { weekday: 2, open: '10:30', close: '20:00' },
    ];
    expect(openRange(hours, TUESDAY)).toEqual({
      open: TUESDAY + 10.5 * HOUR,
      close: TUESDAY + 20 * HOUR,
    });
    expect(openRange(hours, TUESDAY - 24 * HOUR)).toBeNull();
    // 적지 않은 요일은 쉬는 날이고, 하나도 적지 않은 샵만 10~20시로 본다
    expect(openRange(hours, TUESDAY + 24 * HOUR)).toBeNull();
    expect(openRange([], TUESDAY)).toEqual({ open: TUESDAY + 10 * HOUR, close: TUESDAY + 20 * HOUR });
  });

  it('같은 디자이너이거나 디자이너가 빈 매물이 있는 시간은 비어 있지 않다', () => {
    const busy = createBusy([{ start: 10, end: 20, designerId: 'a' }]);
    expect(busy.isFree(15, 25, 'a')).toBe(false);
    expect(busy.isFree(15, 25, null)).toBe(false);
    expect(busy.isFree(15, 25, 'b')).toBe(true);
    // 끝나는 시각에 바로 이어지는 것은 겹치지 않는다
    expect(busy.isFree(20, 25, 'a')).toBe(true);
    busy.add(30, 40, null);
    expect(busy.isFree(35, 36, 'b')).toBe(false);
  });

  it('아주 긴 이름과 글도 원장님이 화면에서 적을 수 있는 길이 안이다', () => {
    for (const shop of SHOPS) {
      expect(shop.name.length).toBeLessThanOrEqual(SHOP_PROFILE_LIMITS.name);
      expect((shop.description ?? '').length).toBeLessThanOrEqual(SHOP_PROFILE_LIMITS.description);
      expect((shop.addressDetail ?? '').length).toBeLessThanOrEqual(SHOP_PROFILE_LIMITS.addressDetail);
      const designers = (shop.designers ?? []).map((designer) => designer.name);
      for (const { name, title, intro } of shop.designers ?? []) {
        expect(name.length).toBeLessThanOrEqual(DESIGNER_NAME_MAX);
        expect((title ?? '').length).toBeLessThanOrEqual(DESIGNER_TITLE_MAX);
        expect((intro ?? '').length).toBeLessThanOrEqual(DESIGNER_INTRO_MAX);
      }
      for (const menu of shop.menus) {
        expect(menu.name.length).toBeLessThanOrEqual(MENU_LIMITS.name);
        expect((menu.description ?? '').length).toBeLessThanOrEqual(MENU_LIMITS.description);
        if (menu.designer) expect(designers).toContain(menu.designer);
        expect((menu.options ?? []).length).toBeLessThanOrEqual(EXTRA_OPTIONS_PER_MENU);
        for (const option of menu.options ?? []) {
          expect(option.name.length).toBeLessThanOrEqual(EXTRA_OPTION_NAME_MAX);
          expect((option.group ?? '').length).toBeLessThanOrEqual(EXTRA_OPTION_GROUP_MAX);
        }
      }
    }
    const photos = [...Object.values(MORE_PHOTOS), ...SHOPS.map((shop) => shop.photos)];
    expect(Math.max(...photos)).toBe(SHOP_IMAGE_LIMITS.main + SHOP_IMAGE_LIMITS.style);
  });
});

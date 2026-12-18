// 시간대 매물의 디자이너 이름·추가 요금 옵션 복사(S-110·S-111 ①, #658)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md S-111("매물: 올릴 때 메뉴 이름·가격처럼 복사한다. 나중에 메뉴를 고쳐도 이미 올린 매물은 그대로다.
// 시간대 매물은 담은 서비스마다 복사하고, 손님이 시간대에서 예약해 만들어지는 매물에도 복사한다", "시간대 상세는 서비스마다"), #658

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, slots, slotWindowMenus } from '@/db/schema';
import type { ExtraOption } from '@/db/schema/shops';

import { createTestCustomer, createTestDesigner, createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { acquireWindowHold } from './hold-store';
import { getSlotWindow } from './queries';
import { checkWindowDraft } from './rules';
import { insertSlotWindows, readWindowShop } from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('09:00');

const OPTIONS: ExtraOption[] = [
  {
    id: '55555555-5555-4555-8555-555555555555',
    name: '어깨 아래 기장',
    amount: 5_000,
    group: '기장',
  },
  {
    id: '66666666-6666-4666-8666-666666666666',
    name: '가슴 아래 기장',
    amount: 10_000,
    group: '기장',
  },
  { id: '77777777-7777-4777-8777-777777777777', name: '클리닉 추가', amount: 20_000 },
];

describeDb('시간대 매물 옵션·디자이너 복사 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('올릴 때 메뉴 값을 시간대 서비스에, 손님이 홀딩할 때 시간대 서비스 값을 새 매물에 복사하고, 메뉴를 고쳐도 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const jisu = await createTestDesigner(tx, shop.shopId, '지수');
      const minji = await createTestDesigner(tx, shop.shopId, '민지', { sortOrder: 1 });
      await tx
        .update(menus)
        .set({ designerName: '지수', designerId: jisu, extraOptions: OPTIONS })
        .where(eq(menus.id, shop.menuId));

      // 원장님 등록과 같은 길: 메뉴 읽기 → 검사(올릴 값 만들기) → 저장
      const windowShop = await readWindowShop(tx, shop.shopId);
      expect(windowShop?.menus.find((menu) => menu.id === shop.menuId)).toMatchObject({
        designerName: '지수',
        extraOptions: OPTIONS,
      });
      const checked = checkWindowDraft({
        ranges: [{ start: at('13:00'), end: at('18:00') }],
        menus: [{ menuId: shop.menuId, discountRate: 30 }],
        shopMenus: windowShop!.menus,
        businessHours: windowShop!.businessHours,
        busy: [],
        now: NOW,
      });
      if (!checked.ok) throw new Error(`올릴 값을 만들지 못했어요: ${checked.code}`);
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: checked.windows,
        menus: checked.menus,
      });

      // 메뉴를 고쳐도 이미 올린 시간대·매물은 그대로다
      await tx
        .update(menus)
        .set({ designerName: '민지', designerId: minji, extraOptions: [] })
        .where(eq(menus.id, shop.menuId));

      const [windowMenu] = await tx
        .select({
          designerName: slotWindowMenus.designerName,
          designerId: slotWindowMenus.designerId,
          extraOptions: slotWindowMenus.extraOptions,
        })
        .from(slotWindowMenus)
        .where(eq(slotWindowMenus.windowId, window.id));
      expect(windowMenu).toEqual({
        designerName: '지수',
        designerId: jisu,
        extraOptions: OPTIONS,
      });

      // 시간대 상세: 서비스마다 옵션(적은 순서 그대로)과 디자이너 이름
      const detail = await getSlotWindow(tx, { windowId: window.id, customerId: null, now: NOW });
      expect(detail?.menus).toEqual([
        expect.objectContaining({
          menuId: shop.menuId,
          designerName: '지수',
          extraOptions: OPTIONS,
        }),
      ]);

      // 손님이 시간대에서 홀딩해 만든 매물
      const held = await acquireWindowHold(tx, {
        windowId: window.id,
        menuId: shop.menuId,
        startAt: at('14:00'),
        customerId,
        now: NOW,
      });
      if (!held.ok) throw new Error(`홀딩하지 못했어요: ${held.code}`);
      const [slot] = await tx
        .select({
          designerName: slots.designerName,
          designerId: slots.designerId,
          extraOptions: slots.extraOptions,
        })
        .from(slots)
        .where(eq(slots.id, held.slotId));
      expect(slot).toEqual({ designerName: '지수', designerId: jisu, extraOptions: OPTIONS });
    });
  });

  it('옵션이 없는 메뉴는 빈 목록, 디자이너 이름이 없으면 null로 옮긴다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const windowShop = await readWindowShop(tx, shop.shopId);
      const checked = checkWindowDraft({
        ranges: [{ start: at('13:00'), end: at('18:00') }],
        menus: [{ menuId: shop.menuId, discountRate: 30 }],
        shopMenus: windowShop!.menus,
        businessHours: windowShop!.businessHours,
        busy: [],
        now: NOW,
      });
      if (!checked.ok) throw new Error(`올릴 값을 만들지 못했어요: ${checked.code}`);
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: checked.windows,
        menus: checked.menus,
      });
      const detail = await getSlotWindow(tx, { windowId: window.id, customerId: null, now: NOW });
      expect(detail?.menus[0]).toMatchObject({ designerName: null, extraOptions: [] });
    });
  });
});

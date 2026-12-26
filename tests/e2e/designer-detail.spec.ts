import { expect, type Locator, test } from './support/zz-dialog-measure';

import { type DesignerValue, withDb } from './support/seed';

// 디자이너 프로필(C-312, DESIGNER-09) 손님 화면: 매물 상세 제목과 시간대 상세 디자이너 묶음 제목의 작은 사진·이름 버튼.
// 창 안 지금 매물(3개까지, 지금 보는 매물은 뺀다)과 [샵 프로필에서 더 보기]로 가는 샵 프로필 디자이너 거르기(DESIGNER-14)도 본다.
// 시드에는 디자이너가 없어서, 안산시 단원구 시드 매물·시간대(designer-name.spec.ts와 같은 것)에 테스트 디자이너를 넣고 본다.
// 보이는 디자이너는 누르면 프로필 창이 열리고, 숨긴 디자이너(샵을 그만둔 디자이너)는 이름만 보인다.
// E2E의 로컬 Supabase는 Storage를 꺼 두어서 사진은 넣지 않는다(기본 그림). 끝나면 매물·서비스를 되돌리고 디자이너를 지운다
const PREFIX = 'E2E ';
const JIAN = 'E2E 지안';
const ROUN = 'E2E 로운';
const HARU = 'E2E 하루';
const JIAN_INTRO = '단발 커트를 주로 해요.\n주말 오후가 여유 있어요.';

// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 이름이 남아 겹치지 않게, 매물·서비스를 먼저 비우고 지운다
test.afterEach(async () => {
  await withDb(async (sql) => {
    const named = sql`select id from designers where name like ${`${PREFIX}%`}`;
    await sql`update slots set designer_name = null, designer_id = null where designer_id in (${named})`;
    await sql`
      update slot_window_menus set designer_name = null, designer_id = null
      where designer_id in (${named})`;
    await sql`delete from designers where name like ${`${PREFIX}%`}`;
  });
});

test('매물 상세: 보이는 디자이너는 이름 옆 작은 사진과 이름을 누르면 프로필 창이 열리고, 숨긴 디자이너는 이름만 보인다', async ({
  page,
}) => {
  const slot = await lastDanwonSeedSlot();
  expect(slot, '단원구의 게시중 시드 매물').toBeDefined();
  const designerId = await insertDesigner(slot!.shopId, JIAN, { title: '실장', intro: JIAN_INTRO });
  await setSlotDesigner(slot!.id, { designerName: JIAN, designerId });
  try {
    await page.goto(`/slots/${slot!.id}`);
    // 예약 상자 제목의 메뉴 이름 옆(S-110 자리 그대로)에 사진과 이름이 한 버튼
    const title = page.getByRole('heading', { level: 2 }).filter({ hasText: JIAN });
    const trigger = title.getByRole('button', { name: JIAN });
    await expect(trigger).toBeVisible();

    // 누르면 프로필 창(PC·폰 모두 화면 가운데 창): 창 제목이 이름, 직급, 소개는 창 설명
    const profile = page.getByRole('dialog', { name: JIAN });
    await openProfile(trigger, profile);
    await expect(profile).toContainText('실장');
    await expect(profile).toHaveAccessibleDescription(
      /^단발 커트를 주로 해요\.\s*주말 오후가 여유 있어요\.$/,
    );
    await page.keyboard.press('Escape');
    await expect(profile).toBeHidden();

    // 원장님이 디자이너를 숨기면(샵을 그만둠) 매물에 남은 이름만 보이고 누를 곳이 없다
    await withDb((sql) => sql`update designers set hidden_at = now() where id = ${designerId}`);
    await page.reload();
    await expect(title).toBeVisible();
    await expect(title.getByRole('button')).toHaveCount(0);
  } finally {
    await setSlotDesigner(slot!.id, slot!.designer);
  }
});

test('시간대 상세: 보이는 디자이너 묶음 제목은 작은 사진과 이름을 누르면 프로필 창이 열리고, 숨긴 디자이너 묶음은 이름만 보인다', async ({
  page,
}) => {
  const window = await openDanwonSeedWindow();
  expect(window?.menus.length, '서비스가 2개 넘는 단원구 시드 시간대').toBeGreaterThanOrEqual(2);
  const [first, second] = window!.menus;
  const jianId = await insertDesigner(window!.shopId, JIAN, { title: '실장', intro: JIAN_INTRO });
  const rounId = await insertDesigner(window!.shopId, ROUN, { hidden: true });
  await setWindowMenuDesigner(window!.id, first.menuId, { designerName: JIAN, designerId: jianId });
  await setWindowMenuDesigner(window!.id, second.menuId, {
    designerName: ROUN,
    designerId: rounId,
  });
  try {
    await page.goto(`/windows/${window!.id}`);
    const jian = page.getByRole('group', { name: JIAN, exact: true });
    const roun = page.getByRole('group', { name: ROUN, exact: true });
    await expect(jian).toContainText(first.name);
    await expect(roun).toContainText(second.name);

    const profile = page.getByRole('dialog', { name: JIAN });
    await openProfile(jian.getByRole('button', { name: JIAN }), profile);
    await expect(profile).toContainText('실장');
    await expect(profile).toHaveAccessibleDescription(
      /^단발 커트를 주로 해요\.\s*주말 오후가 여유 있어요\.$/,
    );
    await profile.getByRole('button', { name: '닫기' }).click();
    await expect(profile).toBeHidden();

    // 숨긴 디자이너 묶음은 제목(이름)만 있고 누를 곳이 없다
    await expect(roun.getByText(ROUN, { exact: true })).toBeVisible();
    await expect(roun.getByRole('button', { name: ROUN })).toHaveCount(0);
  } finally {
    for (const menu of [first, second]) {
      await setWindowMenuDesigner(window!.id, menu.menuId, menu);
    }
  }
});

// 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있다(guide.spec.ts와 같은 문제).
// 그래서 창이 뜰 때까지 다시 누른다. 창이 이미 떠 있으면 누르지 않는다
test('디자이너 창의 지금 매물: 지금 보는 매물은 빼고 줄에 디자이너 이름 없이 3개까지, 더 있으면 [샵 프로필에서 더 보기]로 그 디자이너가 골라진 샵 프로필 지금 매물로 간다', async ({
  page,
}) => {
  const shop = await danwonSeedShopSlots();
  expect(shop, '게시중 한 시술 매물이 6개 넘는 단원구 시드 샵').toBeDefined();
  const designerId = await insertDesigner(shop!.shopId, JIAN, { title: '실장' });
  // 가장 늦게 시작하는 5개에 디자이너를 넣고 그중 맨 끝 매물을 연다(창에는 나머지 4개 중 3개 + 더 보기)
  const [current] = shop!.slots;
  for (const slot of shop!.slots)
    await setSlotDesigner(slot.id, { designerName: JIAN, designerId });
  try {
    await page.goto(`/slots/${current.id}`);
    const profile = page.getByRole('dialog', { name: JIAN });
    await openProfile(
      page.getByRole('heading', { level: 2 }).getByRole('button', { name: JIAN }),
      profile,
    );
    const rows = profile.getByRole('region', { name: '지금 매물' }).getByRole('list');
    await expect(rows.getByRole('link')).toHaveCount(3);
    // 그 디자이너의 창이라 줄에 디자이너 이름을 다시 쓰지 않는다
    await expect(rows.getByRole('link').filter({ hasText: JIAN })).toHaveCount(0);
    await expect(rows.locator(`a[href="/slots/${current.id}"]`)).toHaveCount(0);
    // 창의 소개·지금 매물 칸은 세로로 스크롤된다. 줄이 양옆으로 조금 나와도 창 안이 옆으로 넘치지 않는다(가로 막대가 없다)
    await expect.poll(() => horizontalOverflows(profile)).toEqual([]);

    await profile.getByRole('link', { name: '샵 프로필에서 더 보기' }).click();
    await expect(page).toHaveURL(new RegExp(`/shops/${shop!.shopId}\\?designer=${designerId}`));
    await expect(profile).toBeHidden();
    const filter = page.getByRole('navigation', { name: '디자이너로 거르기' });
    await expect(filter.getByRole('link', { name: JIAN })).toHaveAttribute('aria-current', 'true');
    const shopSlots = page.locator('#shop-slots li');
    await expect(shopSlots).toHaveCount(5);
    await expect(shopSlots.filter({ hasNotText: JIAN })).toHaveCount(0);

    // [전체]를 누르면 그 샵의 지금 매물이 모두(6개 넘게) 보이고, 보이는 디자이너가 한 명뿐이라 버튼 줄은 숨는다
    await filter.getByRole('link', { name: '전체', exact: true }).click();
    await expect(page).not.toHaveURL(/designer=/);
    await expect(filter).toHaveCount(0);
    await expect(async () => {
      expect(await shopSlots.count()).toBeGreaterThan(5);
    }).toPass({ timeout: 15_000 });

    // 보이는 디자이너가 두 명이 되면 평소에도 버튼 줄이 보이고 [전체]가 골라져 있다
    await insertDesigner(shop!.shopId, HARU, {});
    await page.reload();
    await expect(filter.getByRole('link', { name: '전체', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(filter.getByRole('link', { name: HARU })).toBeVisible();
  } finally {
    for (const slot of shop!.slots) await setSlotDesigner(slot.id, slot.designer);
  }
});

async function openProfile(trigger: Locator, dialog: Locator) {
  await expect(async () => {
    if (!(await dialog.isVisible())) await trigger.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 창 안에서 옆으로 스크롤되는 칸(overflow-x가 auto·scroll)마다 넘친 너비. 넘치는 칸이 없으면 빈 배열이다 */
async function horizontalOverflows(dialog: Locator) {
  return dialog.evaluate((root) =>
    [root, ...root.querySelectorAll('*')]
      .filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
      .map((el) => el.scrollWidth - el.clientWidth)
      .filter((overflow) => overflow > 0),
  );
}

/** 테스트 디자이너 한 명을 넣는다. 숨긴 디자이너면 원장님 화면에서 고를 수 있는 목록에도 없다 */
async function insertDesigner(
  shopId: string,
  name: string,
  {
    title = null,
    intro = null,
    hidden = false,
  }: {
    title?: string | null;
    intro?: string | null;
    hidden?: boolean;
  },
): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into designers (shop_id, name, title, intro, sort_order, hidden_at)
      values (${shopId}, ${name}, ${title}, ${intro}, 99, ${hidden ? sql`now()` : null})
      returning id`;
    return row.id;
  });
}

/**
 * 단원구 시드 샵의 게시중 한 시술 매물 중 가장 늦게 시작하는 것(다른 흐름이 홀딩·결제하는 앞쪽 매물과 겹치지 않게).
 * 로그인하지 않은 손님에게 보이고 아무도 홀딩하지 않은 매물이다. 지금 디자이너도 읽어 끝나면 그 값으로 되돌린다
 */
async function lastDanwonSeedSlot(): Promise<
  { id: string; shopId: string; designer: DesignerValue } | undefined
> {
  return withDb(async (sql) => {
    const [row] = await sql<
      { id: string; shopId: string; designerName: string | null; designerId: string | null }[]
    >`
      select s.id, s.shop_id as "shopId", s.designer_name as "designerName", s.designer_id as "designerId"
      from slots s
      join shops sh on sh.id = s.shop_id
      join owners o on o.id = sh.owner_id
      join auth.users u on u.id = o.user_id
      where u.email like '%@seed.test'
        and sh.status = 'approved'
        and sh.sigungu_code = '41273'
        and s.status in ('scheduled', 'published')
        and s.window_id is null
        and s.publish_at <= now()
        and s.start_at > now() + interval '1 hour'
        and (s.hold_customer_id is null or s.hold_expires_at <= now())
      order by s.start_at desc
      limit 1`;
    if (!row) return undefined;
    const { designerName, designerId, ...slot } = row;
    return { ...slot, designer: { designerName, designerId } };
  });
}

async function setSlotDesigner(slotId: string, value: DesignerValue) {
  await withDb(async (sql) => {
    await sql`
      update slots set designer_name = ${value.designerName}, designer_id = ${value.designerId}
      where id = ${slotId}`;
  });
}

type WindowMenuRow = DesignerValue & { menuId: string; name: string };

/**
 * 단원구 시드 샵의 지금 시작할 수 있는 시간대 하나와 그 서비스(보이는 순서 = 샵 메뉴 순서). 시드 시간대는 서비스가 2개다.
 * 서비스가 시간대 안에 들어가게 3시간 넘게 남은 것만 고른다. 지금 디자이너도 읽어 끝나면 그 값으로 되돌린다
 */
async function openDanwonSeedWindow(): Promise<
  { id: string; shopId: string; menus: WindowMenuRow[] } | undefined
> {
  return withDb(async (sql) => {
    const [window] = await sql<{ id: string; shopId: string }[]>`
      select w.id, w.shop_id as "shopId" from slot_windows w join shops s on s.id = w.shop_id
      where s.status = 'approved' and s.sigungu_code = '41273' and w.status = 'published'
        and w.publish_at <= now() and w.end_at > now() + interval '3 hours' and not w.new_customer_only
      order by w.start_at limit 1`;
    if (!window) return undefined;
    const menus = await sql<WindowMenuRow[]>`
      select swm.menu_id as "menuId", swm.menu_name as name,
        swm.designer_name as "designerName", swm.designer_id as "designerId"
      from slot_window_menus swm join menus m on m.id = swm.menu_id
      where swm.window_id = ${window.id}
      order by m.sort_order, swm.menu_name`;
    return { ...window, menus };
  });
}

async function setWindowMenuDesigner(windowId: string, menuId: string, value: DesignerValue) {
  await withDb(async (sql) => {
    await sql`
      update slot_window_menus set designer_name = ${value.designerName}, designer_id = ${value.designerId}
      where window_id = ${windowId} and menu_id = ${menuId}`;
  });
}

/**
 * 단원구 시드 샵 중 게시중 한 시술 매물(로그인하지 않은 손님에게 보이고 아무도 홀딩하지 않은 것)이 6개 넘는 샵과,
 * 그 샵에서 가장 늦게 시작하는 5개(다른 흐름이 홀딩·결제하는 앞쪽 매물과 겹치지 않게). 지금 디자이너도 읽어 되돌린다.
 * 보이는 디자이너가 없는 샵만 고른다(테스트가 넣는 디자이너 한 명만 보여야 버튼 줄이 숨는 것을 볼 수 있다)
 */
async function danwonSeedShopSlots(): Promise<
  { shopId: string; slots: { id: string; designer: DesignerValue }[] } | undefined
> {
  return withDb(async (sql) => {
    const rows = await sql<
      { id: string; shopId: string; designerName: string | null; designerId: string | null }[]
    >`
      with visible as (
        select s.id, s.shop_id, s.designer_name, s.designer_id, s.start_at
        from slots s
        join shops sh on sh.id = s.shop_id
        join owners o on o.id = sh.owner_id
        join auth.users u on u.id = o.user_id
        where u.email like '%@seed.test'
          and sh.status = 'approved'
          and sh.sigungu_code = '41273'
          and s.status in ('scheduled', 'published')
          and s.window_id is null
          and s.publish_at <= now()
          and s.start_at > now() + interval '1 hour'
          and (s.hold_customer_id is null or s.hold_expires_at <= now())
          and not exists (
            select 1 from designers d where d.shop_id = s.shop_id and d.hidden_at is null
          )
      ),
      busiest as (
        select shop_id from visible group by shop_id having count(*) > 5
        order by count(*) desc limit 1
      )
      select v.id, v.shop_id as "shopId", v.designer_name as "designerName", v.designer_id as "designerId"
      from visible v
      join busiest b on b.shop_id = v.shop_id
      order by v.start_at desc
      limit 5`;
    if (rows.length < 5) return undefined;
    return {
      shopId: rows[0].shopId,
      slots: rows.map(({ id, designerName, designerId }) => ({
        id,
        designer: { designerName, designerId },
      })),
    };
  });
}

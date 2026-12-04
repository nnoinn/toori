import { expect, test } from '@playwright/test';

import { withDb } from './support/seed';

// 디자이너 이름(S-110) 손님 화면. 시드에는 디자이너 이름이 없어서, 안산시 단원구 시드 매물 하나에 이름을 넣고
// (원장님이 매물을 올릴 때 메뉴에서 옮겨 적는 칸) 매물 상세와 검색 결과 카드에 적은 그대로 보이는지('디자이너'를 붙이지 않는다, 12/2),
// 디자이너 이름으로 찾아지는지 본다.
// 넣은 이름은 테스트가 끝나면 비운다
const DESIGNER = '하린';

/**
 * 단원구 시드 샵의 게시중 한 시술 매물 중 가장 늦게 시작하는 것(다른 흐름이 홀딩·결제하는 앞쪽 매물과 겹치지 않게).
 * 로그인하지 않은 손님에게 보이고(신규 고객 전용도 보인다) 아무도 홀딩하지 않은 매물이다
 */
async function lastDanwonSeedSlotId(): Promise<string | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      select s.id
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
    return row?.id;
  });
}

async function setDesignerName(slotId: string, name: string | null) {
  await withDb(async (sql) => {
    await sql`update slots set designer_name = ${name} where id = ${slotId}`;
  });
}

test('디자이너 이름이 있는 매물은 상세와 검색 결과 카드의 메뉴 이름 옆에 적은 그대로 보이고, 디자이너 이름으로 찾을 수 있다', async ({
  page,
}) => {
  const slotId = await lastDanwonSeedSlotId();
  expect(slotId, '단원구의 게시중 시드 매물').toBeDefined();
  await setDesignerName(slotId!, DESIGNER);
  try {
    // 매물 상세: 예약 상자의 메뉴 이름 옆 한 곳에만(12/4 정찬형). 시술 정보 표에는 없다
    await page.goto(`/slots/${slotId}`);
    await expect(
      page.getByRole('heading', { level: 2 }).filter({ hasText: DESIGNER }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: '시술 정보' })).not.toContainText(DESIGNER);
    await expect(page.getByText(`디자이너 ${DESIGNER}`)).toHaveCount(0);

    // 검색(C-210): 로그인 없이 단원구를 고르고 디자이너 이름으로 찾는다
    await page.goto('/');
    await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
    await page.getByRole('button', { name: '동네 고르기' }).click();
    await page
      .getByRole('region', { name: '지금 영업하는 동네' })
      .getByRole('button', { name: '안산시 단원구' })
      .click();
    const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
    await box.fill(DESIGNER);
    await box.press('Enter');
    await expect(page).toHaveURL(/\/home\/list\?q=/);

    // 이름을 넣은 그 매물만 나오고, 카드의 메뉴 이름 옆에 디자이너 이름이 보인다
    const list = page.getByRole('region', { name: '매물 목록' });
    await expect(list.getByRole('heading', { level: 1 })).toContainText(`'${DESIGNER}' 매물`);
    const card = list.locator(`a[href="/slots/${slotId}"]`);
    await expect(card).toContainText(DESIGNER);
    await expect(card).not.toContainText(`디자이너 ${DESIGNER}`);
    await expect(list.locator('a[href^="/slots/"]')).toHaveCount(1);
  } finally {
    await setDesignerName(slotId!, null);
  }
});

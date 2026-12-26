import { expect, test } from './support/zz-dialog-measure';

import { withDb } from './support/seed';

// 추가 요금 옵션(S-111 ①) 손님 화면. 시드에는 옵션이 없어서, 안산시 단원구 시드 매물 하나에 옵션을 넣고
// (원장님이 매물을 올릴 때 메뉴에서 복사하는 칸) 매물 상세의 가격 아래에 보이는지, 목록 카드에는 없는지(🟡) 본다.
// 테스트가 끝나면 넣기 전의 옵션으로 되돌린다(나중에 시드에 옵션이 생겨도 지우지 않게)
const OPTIONS = [
  {
    id: '5e110001-0000-4000-8000-000000000001',
    name: '어깨 아래 기장',
    amount: 5000,
    group: '기장',
  },
  {
    id: '5e110001-0000-4000-8000-000000000002',
    name: '가슴 아래 기장',
    amount: 10000,
    group: '기장',
  },
  { id: '5e110001-0000-4000-8000-000000000003', name: '손상모 케어', amount: 10000 },
];

/**
 * 단원구 시드 샵의 게시중 한 시술 매물 중 가장 늦게 시작하는 것과 그 샵 이름(다른 흐름이 홀딩·결제하는 앞쪽 매물과 겹치지 않게).
 * 로그인하지 않은 손님에게 보이고(신규 고객 전용도 보인다) 아무도 홀딩하지 않은 매물이다.
 * 지금 옵션(extraOptions)도 같이 읽어 테스트가 끝나면 그 값으로 되돌린다
 */
async function lastDanwonSeedSlot(): Promise<
  { id: string; shopName: string; extraOptions: typeof OPTIONS } | undefined
> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string; shopName: string; extraOptions: typeof OPTIONS }[]>`
      select s.id, sh.name as "shopName", s.extra_options as "extraOptions"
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
    return row;
  });
}

async function setExtraOptions(slotId: string, options: typeof OPTIONS) {
  await withDb(async (sql) => {
    await sql`update slots set extra_options = ${sql.json(options)} where id = ${slotId}`;
  });
}

test('추가 요금 옵션이 있는 매물은 상세의 가격 아래에 옵션이 보이고, 목록 카드에는 보이지 않는다', async ({
  page,
}) => {
  const slot = await lastDanwonSeedSlot();
  expect(slot, '단원구의 게시중 시드 매물').toBeDefined();
  await setExtraOptions(slot!.id, OPTIONS);
  try {
    // 매물 상세: 가격 바로 아래 상자. 적은 순서 그대로, 묶음 줄은 묶음 이름만(12/6 nnoinn, #711 리뷰)
    await page.goto(`/slots/${slot!.id}`);
    const box = page.getByRole('region', { name: '추가 요금 옵션' });
    await expect(box).toBeVisible();
    await expect(box.getByText('기장', { exact: true })).toBeVisible();
    // 할인 없음·하나만 고르기 안내는 매물 상세에서 뺐다(옵션을 고르는 예약 확인에서 보여 준다)
    await expect(box).not.toContainText('할인 없이 정가');
    await expect(box).not.toContainText('하나만 고를 수 있어요');
    await expect(box.getByRole('listitem')).toHaveText([
      /어깨 아래 기장\s*\+5,000원/,
      /가슴 아래 기장\s*\+10,000원/,
      /손상모 케어\s*\+10,000원/,
    ]);

    // 목록 카드에는 넣지 않는다: 로그인 없이 단원구를 고르고 그 샵 이름으로 찾으면(빠른 시간순 카드) 그 매물 카드는 있지만 옵션 글자는 없다
    await page.goto('/');
    await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
    await page.getByRole('button', { name: '동네 고르기' }).click();
    await page
      .getByRole('region', { name: '지금 영업하는 동네' })
      .getByRole('button', { name: '안산시 단원구' })
      .click();
    await expect(
      page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' }),
    ).toBeVisible();
    await page.goto(`/home/list?q=${encodeURIComponent(slot!.shopName)}&sort=imminent`);
    const list = page.getByRole('region', { name: '매물 목록' });
    await expect(list.locator(`a[href="/slots/${slot!.id}"]`)).toBeVisible();
    await expect(list.getByText('어깨 아래 기장')).toHaveCount(0);
    await expect(list.getByText('추가 요금 옵션')).toHaveCount(0);
  } finally {
    await setExtraOptions(slot!.id, slot!.extraOptions);
  }
});

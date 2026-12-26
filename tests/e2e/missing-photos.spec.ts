import { expect, test } from './support/zz-dialog-measure';

import { ownerShopId, withDb } from './support/seed';

// 사진 파일이 지워져서 안 열리는 샵 사진(manual-check 19번, #1012). 원장님이 사진을 바꾸거나 지우면 예전 파일이 없어지는데,
// 손님이 상세를 열어 두었거나 뒤로 가기로 돌아오면 그 사진을 다시 부른다. E2E의 로컬 Supabase는 Storage를 꺼 두어서
// 어떤 사진 경로도 열리지 않으므로, 디자이너 E2E와 같은 시드 샵 K(샘플 헤어 월피)에 사진 줄 하나를 넣고 샵 프로필을 연다.
// 폰의 사진 줄, PC의 사진 칸, 사진을 누르면 열리는 크게 보기를 본다. PC 사진 칸은 공통 부품 PhotoFrame이라
// 목록 카드·광고 카드의 사진 칸도 같은 방식이다(#1056)
const OWNER_EMAIL = 'owner-k@seed.test';
const PATH_MARK = 'e2e-missing-photo';

test.afterEach(async () => {
  await withDb(async (sql) => {
    await sql`delete from shop_images where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and storage_path like ${`%${PATH_MARK}%`}`;
  });
});

test('안 열리는 샵 사진은 깨진 그림 대신 사진이 없을 때의 그림으로 보이고, 크게 보기에서도 같다', async ({
  page,
}) => {
  const shopId = await withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 K의 샵').toBeDefined();
    await sql`
      insert into shop_images (shop_id, kind, storage_path, sort_order)
      values (${row.id}, 'main', ${`shops/${row.id}/${PATH_MARK}.jpg`}, 0)`;
    return row.id;
  });

  await page.goto(`/shops/${shopId}`);
  const open = page.getByRole('button', { name: '사진 1 크게 보기' });
  await expect(open).toBeVisible();
  if (test.info().project.name === 'phone') {
    // 폰의 사진 줄(옆으로 밀어 넘기는 사진)
    const strip = page.getByRole('list', { name: '스타일 이미지' });
    await expect(strip.locator('img')).toHaveCount(0);
    await expect(strip.locator('svg.lucide-image')).toBeVisible();
  } else {
    // PC의 사진 칸(큰 사진 1장 + 작은 사진 4장)에서 그 사진의 칸
    const tile = page.getByRole('listitem').filter({ has: open });
    await expect(tile.locator('img')).toHaveCount(0);
    await expect(tile.locator('svg.lucide-image')).toBeVisible();
  }

  await open.click();
  const viewer = page.getByRole('dialog', { name: /사진 크게 보기$/ });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('img')).toHaveCount(0);
  await expect(viewer.locator('svg.lucide-image')).toBeVisible();
});

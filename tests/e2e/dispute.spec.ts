import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 이의제기 접수(C-507, DISPUTE-02). 시드 손님 B가 원장님 A 샵에서 이용한 예약(시작 26시간 전, 방문 처리함) 상세에서 접수한다.
// 기한·종류 규칙은 단위 테스트(rules.test.ts, dispute.test.ts)가 보고, 여기서는 화면이 끝까지 이어지는지 본다.
// 접수한 이의제기는 끝나면 지운다(남으면 정산이 멈춘 예약이 된다)
const CUSTOMER = 'customer-b';
const CUSTOMER_EMAIL = `${CUSTOMER}@seed.test`;
const CONTENT = 'E2E 이의제기: 서비스를 끝까지 받지 못했어요';

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('내 예약 상세에서 이의제기를 접수하면 접수한 때와 종류, 확인 중인 것이 보이고 다시 접수할 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const reservationId = await visitedReservationId();
  await page.goto(`/reservations/${reservationId}`);

  const section = page.getByRole('region', { name: '이의제기' });
  await expect(section).toContainText('까지 접수할 수 있어요.');

  // 화면이 막 열려 아직 동작하기 전에 누르면 창이 열리지 않을 때가 있어서 열릴 때까지 다시 누른다
  const dialog = page.getByRole('dialog', { name: '이의제기' });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await section.getByRole('button', { name: '이의제기' }).click({ timeout: 1000 });
    }
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();

  // 종류를 고르기 전에는 막혀 있고, 내용이 빈칸이면 적으라고 알려 준다
  const submit = dialog.getByRole('button', { name: '접수하기' });
  await expect(submit).toBeDisabled();
  await dialog.getByRole('radio', { name: '서비스를 받는 중에 문제가 있었어요' }).check();
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText('내용을 적어 주세요');
  await dialog.getByRole('textbox', { name: '내용' }).fill(`  ${CONTENT}  `);
  await submit.click();

  // 접수했다고 알려 주고, 닫으면 새로 고치지 않아도 접수한 상태로 바뀐다
  const done = page.getByRole('dialog', { name: '접수했어요' });
  await expect(done).toBeVisible();
  expect(await disputesOf(reservationId)).toEqual([
    { type: 'after_start', content: CONTENT, status: 'open', channel: 'app' },
  ]);
  // 아래 [닫기]. 오른쪽 위 X도 이름이 닫기라 첫 번째를 누른다
  await done.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(done).toBeHidden();
  await expect(section).toContainText('에 접수했어요.');
  await expect(section).toContainText('종류: 서비스를 받는 중에 문제가 있었어요');
  await expect(section).toContainText('확인하고 있어요');
  await expect(section.getByRole('button', { name: '이의제기' })).toHaveCount(0);

  await page.reload();
  await expect(section).toContainText('에 접수했어요.');
  await expect(section.getByRole('button', { name: '이의제기' })).toHaveCount(0);
});

/** 시드 손님 B가 원장님 A 샵에서 이용한, 접수 기한이 남은 예약(option-refund-request.spec.ts와 같은 예약) */
function visitedReservationId(): Promise<string> {
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      select r.id from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where s.shop_id = (${ownerShopId(sql, 'owner-a@seed.test')}) and u.email = ${CUSTOMER_EMAIL}
        and r.status = 'completed' and r.visit_result = 'visited' and r.voided_at is null
        and s.start_at between now() - interval '48 hours' and now()`;
    expect(rows, '원장님 A 샵에서 시작이 48시간 안에 지난 손님 B 이용 완료 예약').toHaveLength(1);
    return rows[0].id;
  });
}

function disputesOf(reservationId: string) {
  return withDb(async (sql) => [
    ...(await sql<{ type: string; content: string; status: string; channel: string }[]>`
      select type, content, status, channel from disputes where reservation_id = ${reservationId}`),
  ]);
}

/** 이 테스트가 접수한 것만 지운다. 실패해서 다시 돌 때와 폰 크기 실행이 같은 예약을 처음 상태로 다시 쓴다 */
async function cleanUp() {
  await withDb((sql) => sql`delete from disputes where content = ${CONTENT}`);
}

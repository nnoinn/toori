// 마이그레이션 0039(같은 시간 판단을 디자이너 이름 → 디자이너(designer_id), S-414, #793)가 있던 데이터를 어떻게 옮기는지
// 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(DESIGNER-05).
// 0038까지만 적용한 DB를 따로 만들어 ① 뒤에 생길 수 있는 어긋난 줄을 넣고, 0039를 적용한 뒤 묶음이 그대로인지 본다.
// 그때의 표에 넣어야 해서 Drizzle 스키마 대신 SQL을 쓴다

import { randomUUID } from 'node:crypto';

import type postgres from 'postgres';
import { expect, it } from 'vitest';

import { withMigrationDb } from '../../tests/db/prepare-db';
import { describeDb } from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** 이름과 디자이너가 들어가는 네 표의 한 줄 */
type Row = { source: string; id: string; shopId: string; name: string | null; by: string | null };

async function addShop(sql: postgres.Sql) {
  const [userId, ownerId, shopId] = [randomUUID(), randomUUID(), randomUUID()];
  await sql`insert into auth.users (id) values (${userId})`;
  await sql`insert into profiles (id) values (${userId})`;
  await sql`insert into owners (id, user_id, name, phone) values (${ownerId}, ${userId}, '테스트 원장', '000-0000-0000')`;
  await sql`
    insert into shops (
      id, owner_id, name, category, phone, road_address, sido, sigungu, sigungu_code, location,
      business_name, representative_name, business_registration_number, opened_on, business_doc_path
    ) values (
      ${shopId}, ${ownerId}, '테스트 미용실', 'hair', '000-0000-0000', '경기 안산시 단원구 테스트로 1',
      '경기', '안산시 단원구', '41273', st_geogfromtext('SRID=4326;POINT(126.8308 37.3219)'),
      '테스트 미용실', '테스트 원장', '000-00-00000', '2026-01-01', 'test/business-doc.pdf'
    )`;

  const designer = async (name: string, hidden: boolean, createdAt: string) => {
    const id = randomUUID();
    await sql`
      insert into designers (id, shop_id, name, sort_order, hidden_at, created_at)
      values (${id}, ${shopId}, ${name}, 0, ${hidden ? at('00:00') : null}, ${new Date(createdAt)})`;
    return id;
  };
  let order = 0;
  const menu = async (name: string | null, by: string | null) => {
    const id = randomUUID();
    await sql`
      insert into menus (
        id, shop_id, service_type, name, list_price, duration_minutes, sort_order, designer_name, designer_id
      ) values (${id}, ${shopId}, 'cut', '커트', 20000, 60, ${(order += 1)}, ${name}, ${by})`;
    return id;
  };
  const slot = async (menuId: string, hour: number, name: string | null, by: string | null) => {
    const start = at(`${String(hour).padStart(2, '0')}:00`);
    await sql`
      insert into slots (
        shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate, sale_price,
        start_at, end_at, publish_at, status, created_by, designer_name, designer_id
      ) values (
        ${shopId}, ${menuId}, 'cut', '커트', 20000, 60, 30, 14000,
        ${start}, ${new Date(start.getTime() + 60 * 60_000)}, ${at('00:00')}, 'published', ${userId}, ${name}, ${by}
      )`;
  };
  const window = async () => {
    const id = randomUUID();
    await sql`
      insert into slot_windows (id, shop_id, start_at, end_at, publish_at, status, created_by)
      values (${id}, ${shopId}, ${at('15:00')}, ${at('18:00')}, ${at('00:00')}, 'published', ${userId})`;
    return id;
  };
  const windowMenu = (
    windowId: string,
    menuId: string,
    name: string | null,
    by: string | null,
  ) => sql`
    insert into slot_window_menus (
      window_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate, sale_price,
      designer_name, designer_id
    ) values (${windowId}, ${menuId}, 'cut', '커트', 20000, 60, 30, 14000, ${name}, ${by})`;
  const block = (windowId: string, name: string | null, by: string | null) => sql`
    insert into slot_window_blocks (window_id, start_at, end_at, created_by, designer_name, designer_id)
    values (${windowId}, ${at('15:00')}, ${at('16:00')}, ${userId}, ${name}, ${by})`;
  return { shopId, designer, menu, slot, window, windowMenu, block };
}

const readRows = (sql: postgres.Sql) => sql<Row[]>`
  select 'menus' as source, id, shop_id as "shopId", designer_name as name, designer_id as by from menus
  union all
  select 'slots', id, shop_id, designer_name, designer_id from slots
  union all
  select 'slot_window_menus', wm.id, w.shop_id, wm.designer_name, wm.designer_id
  from slot_window_menus wm join slot_windows w on w.id = wm.window_id
  union all
  select 'slot_window_blocks', b.id, w.shop_id, b.designer_name, b.designer_id
  from slot_window_blocks b join slot_windows w on w.id = b.window_id
  order by 1, 2`;

/** 같은 샵의 모든 짝에서 같은 묶음인지(값이 같거나 한쪽이 빔). 값은 이름이나 디자이너다 */
function groups(rows: readonly Row[], key: 'name' | 'by') {
  return rows.flatMap((a) =>
    rows
      .filter((b) => a.shopId === b.shopId && a.id !== b.id)
      .map((b) => ({
        pair: `${a.source} ${a.id} ↔ ${b.source} ${b.id}`,
        same: a[key] === null || b[key] === null || a[key] === b[key],
      })),
  );
}

describeDb('마이그레이션 0039: 같은 시간 판단을 디자이너로 (실제 DB)', () => {
  it('① 뒤에 어긋난 줄이 있어도, 바꾸기 전 이름으로 본 묶음과 바꾼 뒤 디자이너로 본 묶음이 모든 짝에서 같다(DESIGNER-05)', async () => {
    await withMigrationDb('0039_designer_judge', async (sql, applyIt) => {
      const a = await addShop(sql);
      // 같은 이름의 숨긴 디자이너가 먼저 있었다. 이름이 같은 줄은 모두 보이는 쪽(지수)을 가리켜야 한다
      const oldJisu = await a.designer('지수', true, '2026-10-01T00:00:00+09:00');
      const jisu = await a.designer('지수', false, '2026-10-02T00:00:00+09:00');
      const minho = await a.designer('민호', false, '2026-10-03T00:00:00+09:00');
      const menus = [
        await a.menu('지수', jisu),
        await a.menu('지수', null), // 이름만 저장된 메뉴
        await a.menu('민호', jisu), // 이름만 바뀌고 디자이너는 예전 것인 메뉴
        await a.menu('지수', oldJisu), // 같은 이름인데 숨긴 디자이너를 가리키는 메뉴
        await a.menu(null, minho), // 이름을 비웠는데 디자이너가 남은 메뉴
        await a.menu(null, null),
      ];
      await a.slot(menus[0], 9, '지수', oldJisu);
      await a.slot(menus[0], 10, '지수', null);
      await a.slot(menus[0], 11, '민호', minho);
      await a.slot(menus[0], 12, null, jisu);
      await a.slot(menus[0], 13, '하늘', null); // 디자이너가 없던 이름(매물에만 있다)
      const window = await a.window();
      await a.windowMenu(window, menus[0], '지수', oldJisu);
      await a.windowMenu(window, menus[2], '민호', jisu);
      await a.windowMenu(window, menus[5], null, minho);
      await a.block(window, '지수', null);
      await a.block(window, '도윤', null); // 디자이너가 없던 이름(막은 시간에만 있다)
      await a.block(window, null, jisu);
      // 다른 샵의 지수는 다른 사람이다
      const b = await addShop(sql);
      const otherMenu = await b.menu('지수', null);
      await b.slot(otherMenu, 9, '지수', null);

      const before = [...(await readRows(sql))];
      const byName = groups(before, 'name');
      // 넣은 데이터가 정말 어긋나 있었는지: 그대로 디자이너로 보면 묶음이 달라진다
      expect(groups(before, 'by')).not.toEqual(byName);

      await applyIt();

      const after = [...(await readRows(sql))];
      expect(after.map(({ source, id, name }) => ({ source, id, name }))).toEqual(
        before.map(({ source, id, name }) => ({ source, id, name })),
      );
      expect(groups(after, 'by')).toEqual(byName);

      // 이름이 든 줄은 모두 그 샵의 그 이름 디자이너를 가리키고, 빈 줄은 '정하지 않음'이다
      const designers = await sql<{ id: string; shopId: string; name: string }[]>`
        select id, shop_id as "shopId", name from designers`;
      const byId = new Map(designers.map((designer) => [designer.id, designer]));
      for (const row of after) {
        expect(row.by === null, JSON.stringify(row)).toBe(row.name === null);
        if (row.by !== null) {
          expect(byId.get(row.by), JSON.stringify(row)).toMatchObject({
            shopId: row.shopId,
            name: row.name,
          });
        }
      }
      const jisuRows = after.filter((row) => row.shopId === a.shopId && row.name === '지수');
      expect(new Set(jisuRows.map((row) => row.by))).toEqual(new Set([jisu]));

      // 옮기기 함수는 할 일이 끝나 지운다(이름을 바꾼 뒤 다시 부르면 예전 이름으로 새 디자이너를 만든다)
      const [left] = await sql`
        select count(*)::int as count from pg_proc where proname = 'designers_backfill_from_names'`;
      expect(left.count).toBe(0);
    });
  }, 120_000);
});

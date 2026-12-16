// 디자이너 이름으로 디자이너 목록(designers)의 줄을 찾거나 만든다 (S-414, 연결 33). 서버에서만 부른다.
// 메뉴 화면은 아직 디자이너 이름을 직접 적는다(고르기로 바꾸는 것은 #795). 그때까지 적은 이름을 목록과 이어서 designer_id를 같이 저장한다.
// 매물·시간대 서비스는 메뉴의 designer_id를 복사하므로 이 파일을 부르지 않는다.

import 'server-only';

import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers } from '@/db/schema';
import { lockShopRow } from '@/server/slots/same-time';

type Db = ReturnType<typeof getDb>;
type DbWriter = Pick<Db, 'select' | 'insert' | 'update' | 'execute'>;

type Found = { id: string; hidden: boolean };

/**
 * 그 샵에서 이름마다 이을 디자이너. 보이는 디자이너 먼저, 없으면 먼저 만든 숨긴 디자이너(0035의 옮기기와 같은 순서).
 * 목록에 없는 이름은 결과에 없다. 이름은 앞뒤 공백을 뺀 값이다(DB check와 같은 기준).
 * 트랜잭션 안에서 부른다. 찾은 디자이너 줄을 잠가서(공유), 저장이 끝날 때까지 설정 > 디자이너에서 이름을 바꾸지 못한다
 */
export async function findDesignersByName(
  db: Pick<Db, 'select'>,
  shopId: string,
  names: readonly string[],
): Promise<Map<string, Found>> {
  const found = new Map<string, Found>();
  if (names.length === 0) return found;
  const rows = await db
    .select({ id: designers.id, name: designers.name, hiddenAt: designers.hiddenAt })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), inArray(designers.name, [...names])))
    .orderBy(sql`${designers.hiddenAt} is not null`, asc(designers.createdAt), asc(designers.id))
    .for('share');
  for (const { id, name, hiddenAt } of rows) {
    if (!found.has(name)) found.set(name, { id, hidden: hiddenAt !== null });
  }
  return found;
}

/**
 * 메뉴에 적은 이름을 디자이너로 잇는다. 이름 → 디자이너 id를 돌려준다.
 * - 보이는 디자이너가 있으면 그 디자이너
 * - 숨긴 디자이너만 있으면 그 디자이너를 다시 보이게 한다(목록 맨 뒤). 새로 만들면 같은 사람의 지난 매물과 갈라진다
 * - 없으면 이름만 있는 디자이너를 목록 맨 뒤에 만든다(사진·소개는 나중에 설정 > 디자이너에서)
 * 트랜잭션 안에서 부른다. 같은 샵의 메뉴를 두 창에서 동시에 저장해도 한 명만 생기게 샵 줄을 잠근다
 */
export async function ensureDesignersByName(
  tx: DbWriter,
  shopId: string,
  names: readonly (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(names.filter((name) => name !== null))];
  const ids = new Map<string, string>();
  if (wanted.length === 0) return ids;

  await lockShopRow(tx, shopId);
  const found = await findDesignersByName(tx, shopId, wanted);
  const [last] = await tx
    .select({ sortOrder: max(designers.sortOrder) })
    .from(designers)
    .where(eq(designers.shopId, shopId));
  let next = (last?.sortOrder ?? -1) + 1;

  for (const name of wanted) {
    const designer = found.get(name);
    if (designer && !designer.hidden) {
      ids.set(name, designer.id);
    } else if (designer) {
      await tx
        .update(designers)
        .set({ hiddenAt: null, sortOrder: next++ })
        .where(eq(designers.id, designer.id));
      ids.set(name, designer.id);
    } else {
      ids.set(name, await insertNamed(tx, shopId, name, next++));
    }
  }
  return ids;
}

/** 이름만 있는 디자이너를 만든다. 설정 > 디자이너 화면이 그사이 같은 이름을 먼저 만들었으면 그 디자이너를 쓴다 */
async function insertNamed(
  tx: DbWriter,
  shopId: string,
  name: string,
  sortOrder: number,
): Promise<string> {
  const [created] = await tx
    .insert(designers)
    .values({ shopId, name, sortOrder })
    .onConflictDoNothing()
    .returning({ id: designers.id });
  if (created) return created.id;
  const existing = (await findDesignersByName(tx, shopId, [name])).get(name);
  if (!existing) throw new Error('디자이너를 만들지 못했어요');
  return existing.id;
}

// 메뉴에 적은 이름을 디자이너 목록과 잇기(S-414, 연결 33) (실제 DB).

import { asc, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { designers } from '@/db/schema';

import { createTestDesigner, createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { ensureDesignersByName, findDesignersByName } from './by-name';

afterAll(closeTestDb);

const HIDDEN_AT = new Date('2026-12-01T00:00:00Z');

/** 그 샵의 디자이너를 순서대로 [이름, 숨김] */
const listOf = async (tx: TestTx, shopId: string) =>
  (
    await tx
      .select()
      .from(designers)
      .where(eq(designers.shopId, shopId))
      .orderBy(asc(designers.sortOrder))
  ).map((row) => [row.name, row.hiddenAt !== null]);

describeDb('디자이너를 이름으로 찾거나 만들기 (실제 DB)', () => {
  it('목록에 있는 이름은 그 디자이너를 쓰고, 없는 이름은 목록 맨 뒤에 하나만 만든다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지', { sortOrder: 3 });

      const ids = await ensureDesignersByName(tx, shopId, ['서연', null, '민지', '서연', '지수']);
      expect([...ids.keys()].toSorted()).toEqual(['민지', '서연', '지수']);
      expect(ids.get('민지')).toBe(minji);
      expect(await listOf(tx, shopId)).toEqual([
        ['민지', false],
        ['서연', false],
        ['지수', false],
      ]);

      // 다시 저장해도 늘지 않는다
      expect(await ensureDesignersByName(tx, shopId, ['지수', '서연'])).toEqual(
        new Map([
          ['지수', ids.get('지수')],
          ['서연', ids.get('서연')],
        ]),
      );
      expect(await listOf(tx, shopId)).toHaveLength(3);
    });
  });

  it('숨긴 디자이너와 같은 이름이면 새로 만들지 않고 그 디자이너를 다시 보이게 해 맨 뒤에 둔다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const hidden = await createTestDesigner(tx, shopId, '민지', {
        sortOrder: 0,
        hiddenAt: HIDDEN_AT,
      });
      await createTestDesigner(tx, shopId, '서연', { sortOrder: 1 });

      expect((await ensureDesignersByName(tx, shopId, ['민지'])).get('민지')).toBe(hidden);
      expect(await listOf(tx, shopId)).toEqual([
        ['서연', false],
        ['민지', false],
      ]);
    });
  });

  it('같은 이름이 보이는 디자이너와 숨긴 디자이너에 다 있으면 보이는 디자이너를 쓰고 숨긴 것은 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      await createTestDesigner(tx, shopId, '민지', { sortOrder: 0, hiddenAt: HIDDEN_AT });
      const visible = await createTestDesigner(tx, shopId, '민지', { sortOrder: 1 });

      expect((await ensureDesignersByName(tx, shopId, ['민지'])).get('민지')).toBe(visible);
      expect(await listOf(tx, shopId)).toEqual([
        ['민지', true],
        ['민지', false],
      ]);
    });
  });

  it('다른 샵의 같은 이름은 쓰지 않는다(DESIGNER-11)', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      const theirs = await createTestDesigner(tx, other.shopId, '민지');

      expect(await findDesignersByName(tx, mine.shopId, ['민지'])).toEqual(new Map());
      const id = (await ensureDesignersByName(tx, mine.shopId, ['민지'])).get('민지');
      expect(id).not.toBe(theirs);
      expect(await listOf(tx, mine.shopId)).toEqual([['민지', false]]);
      expect(await listOf(tx, other.shopId)).toEqual([['민지', false]]);
    });
  });
});

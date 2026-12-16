// S-210 시간대 부분 마감 표(마이그레이션 0029, #616·#707)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 한 줄 = 시간대 하나 × 디자이너 하나(비우면 전체) × 이어진 시간 하나. 같은 시간을 두 번 막아도 받는다
// - 디자이너 이름은 메뉴·매물·시간대 서비스와 같은 규칙(비었거나 앞뒤 공백 없는 이름)이고, 끝은 시작보다 뒤다
// - 시간대와 마감한 원장님은 꼭 있어야 하고 실제 줄을 가리킨다
// 시간대 안인지·30분 단위인지·판매 전인지는 저장 함수가 본다(DB가 보지 않는다)

import { randomUUID } from 'node:crypto';

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { slotWindowBlocks, slotWindows } from '@/db/schema';

import { createTestShop, designerNamed } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

/** 승인된 샵에 12~18시 게시중 시간대 하나 */
async function windowOf(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at('12:00'),
      endAt: at('18:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  return { windowId: window.id, ownerUserId: shop.createdBy, shopId: shop.shopId };
}

describeDb('시간대 부분 마감 표 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('디자이너 하나 또는 전체(이름 빔)로 이어진 시간을 막고, 같은 시간을 두 번 막아도 받는다', async () => {
    await withRollback(async (tx) => {
      const { windowId, ownerUserId, shopId } = await windowOf(tx);
      const block = async (designerName: string | null, start: string, end: string) => ({
        windowId,
        ...(await designerNamed(tx, shopId, designerName)),
        startAt: at(start),
        endAt: at(end),
        createdBy: ownerUserId,
      });
      await tx
        .insert(slotWindowBlocks)
        .values([
          await block('지수', '13:00', '14:30'),
          await block('지수', '13:00', '14:30'),
          await block('김민지 실장', '13:30', '15:00'),
          await block(null, '16:00', '17:00'),
        ]);

      const rows = await tx
        .select({
          designerName: slotWindowBlocks.designerName,
          startAt: slotWindowBlocks.startAt,
          endAt: slotWindowBlocks.endAt,
          createdBy: slotWindowBlocks.createdBy,
          createdAt: slotWindowBlocks.createdAt,
        })
        .from(slotWindowBlocks)
        .where(eq(slotWindowBlocks.windowId, windowId))
        .orderBy(slotWindowBlocks.startAt, slotWindowBlocks.designerName);
      expect(
        rows.map((row) => ({
          designerName: row.designerName,
          startAt: row.startAt,
          endAt: row.endAt,
          createdBy: row.createdBy,
        })),
      ).toEqual([
        { designerName: '지수', startAt: at('13:00'), endAt: at('14:30'), createdBy: ownerUserId },
        { designerName: '지수', startAt: at('13:00'), endAt: at('14:30'), createdBy: ownerUserId },
        {
          designerName: '김민지 실장',
          startAt: at('13:30'),
          endAt: at('15:00'),
          createdBy: ownerUserId,
        },
        { designerName: null, startAt: at('16:00'), endAt: at('17:00'), createdBy: ownerUserId },
      ]);
      expect(rows.every((row) => row.createdAt instanceof Date)).toBe(true);
    });
  });

  /** 이 시간대에 막은 시간 한 줄을 넣는 함수(failure에 넘긴다) */
  const insertBlock =
    (windowId: string, ownerUserId: string) =>
    (designerName: string | null, start: string, end: string) =>
    (t: TestTx) =>
      t.insert(slotWindowBlocks).values({
        windowId,
        designerName,
        startAt: at(start),
        endAt: at(end),
        createdBy: ownerUserId,
      });

  it('디자이너 이름은 비었거나 앞뒤 공백 없는 이름이다(메뉴·매물과 같은 규칙)', async () => {
    await withRollback(async (tx) => {
      const { windowId, ownerUserId } = await windowOf(tx);
      const insert = insertBlock(windowId, ownerUserId);
      for (const bad of ['', ' 지수', '지수 ']) {
        expect(await failure(tx, insert(bad, '13:00', '14:00')), bad).toMatchObject({
          code: '23514',
          constraint_name: 'slot_window_blocks_designer_name_check',
        });
      }
      expect(await failure(tx, insert('김민지 실장', '13:00', '14:00'))).toBeUndefined();
    });
  });

  it('막은 시간의 끝은 시작보다 뒤다', async () => {
    await withRollback(async (tx) => {
      const { windowId, ownerUserId } = await windowOf(tx);
      const insert = insertBlock(windowId, ownerUserId);
      for (const [start, end] of [
        ['14:00', '14:00'],
        ['14:30', '14:00'],
      ]) {
        expect(await failure(tx, insert('지수', start, end)), `${start}~${end}`).toMatchObject({
          code: '23514',
          constraint_name: 'slot_window_blocks_time_order_check',
        });
      }
      expect(await failure(tx, insert('지수', '13:00', '13:30'))).toBeUndefined();
    });
  });

  it('막은 시간대와 마감한 원장님은 꼭 있어야 하고 실제 줄을 가리킨다', async () => {
    await withRollback(async (tx) => {
      const { windowId, ownerUserId } = await windowOf(tx);
      const insert = (values: { windowId: string; createdBy: string }) => (t: TestTx) =>
        t.insert(slotWindowBlocks).values({
          ...values,
          designerName: null,
          startAt: at('13:00'),
          endAt: at('14:00'),
        });

      expect(
        await failure(tx, insert({ windowId: randomUUID(), createdBy: ownerUserId })),
      ).toMatchObject({
        code: '23503',
        constraint_name: 'slot_window_blocks_window_id_slot_windows_id_fk',
      });
      expect(await failure(tx, insert({ windowId, createdBy: randomUUID() }))).toMatchObject({
        code: '23503',
        constraint_name: 'slot_window_blocks_created_by_profiles_id_fk',
      });
      // 막은 기록이 있는 시간대는 지울 수 없다(기록을 남긴다)
      await tx.insert(slotWindowBlocks).values({
        windowId,
        designerName: '지수',
        startAt: at('13:00'),
        endAt: at('14:00'),
        createdBy: ownerUserId,
      });
      expect(
        await failure(tx, (t) => t.delete(slotWindows).where(eq(slotWindows.id, windowId))),
      ).toMatchObject({
        code: '23503',
        constraint_name: 'slot_window_blocks_window_id_slot_windows_id_fk',
      });
    });
  });
});

// 조건 알림(C-604, 연결 26 #750) 저장·읽기. 서버에서만 부른다. 화면은 alert-conditions.ts의 함수를 쓴다.
// 모든 쓰기는 고객 id로 좁혀서, 남의 조건은 없는 조건과 똑같이 찾지 못한다.

import 'server-only';

import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { alertConditions, customers } from '@/db/schema';
import type { DiscountRate, ShopCategory } from '@/server/policy';

import type { AlertCondition, AlertTimeRange, ParsedAlertCondition } from './alert-condition-rules';

type Db = ReturnType<typeof getDb>;
type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

const COLUMNS = {
  id: alertConditions.id,
  weekdays: alertConditions.weekdays,
  timeRanges: alertConditions.timeRanges,
  minSalePrice: alertConditions.minSalePrice,
  maxSalePrice: alertConditions.maxSalePrice,
  sigunguCode: alertConditions.sigunguCode,
  category: alertConditions.category,
  minDiscountRate: alertConditions.minDiscountRate,
  createdAt: alertConditions.createdAt,
  updatedAt: alertConditions.updatedAt,
};

type Row = {
  id: string;
  weekdays: number[];
  timeRanges: string[];
  minSalePrice: number | null;
  maxSalePrice: number | null;
  sigunguCode: string | null;
  category: string | null;
  minDiscountRate: number | null;
  createdAt: Date;
  updatedAt: Date;
};

// 업종·할인율·시간대는 DB 검사(check)가 목록 값만 받는다
function toCondition(row: Row): AlertCondition {
  return {
    ...row,
    timeRanges: row.timeRanges as AlertTimeRange[],
    category: row.category as ShopCategory | null,
    minDiscountRate: row.minDiscountRate as DiscountRate | null,
  };
}

/** 이 고객의 조건 알림. 만든 순서 */
export async function readAlertConditions(
  db: Pick<Db, 'select'>,
  customerId: string,
): Promise<AlertCondition[]> {
  const rows = await db
    .select(COLUMNS)
    .from(alertConditions)
    .where(eq(alertConditions.customerId, customerId))
    .orderBy(asc(alertConditions.createdAt), asc(alertConditions.id));
  return rows.map(toCondition);
}

/** 여러 고객의 조건 알림(조건 알림 보내기 C-604 ②가 쓴다). 고객 id → 만든 순서의 조건 */
export async function readAlertConditionsByCustomer(
  db: Pick<Db, 'select'>,
  customerIds: readonly string[],
): Promise<Map<string, AlertCondition[]>> {
  const result = new Map<string, AlertCondition[]>();
  if (customerIds.length === 0) return result;
  const rows = await db
    .select({ customerId: alertConditions.customerId, ...COLUMNS })
    .from(alertConditions)
    .where(inArray(alertConditions.customerId, [...new Set(customerIds)]))
    .orderBy(asc(alertConditions.createdAt), asc(alertConditions.id));
  for (const { customerId, ...row } of rows) {
    result.set(customerId, [...(result.get(customerId) ?? []), toCondition(row)]);
  }
  return result;
}

export type InsertOutcome =
  | { ok: true; condition: AlertCondition }
  | { ok: false; code: 'TOO_MANY_CONDITIONS' | 'NO_CUSTOMER_ACCOUNT' };

/**
 * 조건 알림을 하나 더한다. 이미 max개면 더하지 않는다. 트랜잭션 안에서 부른다.
 * 두 화면에서 동시에 눌러도 max개를 넘지 않게 고객 줄을 잠그고 센다(탈퇴도 이 줄을 잠근다, #154)
 */
export async function insertAlertCondition(
  tx: Tx,
  customerId: string,
  input: ParsedAlertCondition,
  max: number,
): Promise<InsertOutcome> {
  const [active] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.withdrawnAt)))
    .for('update');
  // 잠금을 기다리는 사이 탈퇴했으면 더하지 않는다
  if (!active) return { ok: false, code: 'NO_CUSTOMER_ACCOUNT' };

  const [{ value: existing }] = await tx
    .select({ value: count() })
    .from(alertConditions)
    .where(eq(alertConditions.customerId, customerId));
  if (existing >= max) return { ok: false, code: 'TOO_MANY_CONDITIONS' };

  const [row] = await tx
    .insert(alertConditions)
    .values({ customerId, ...input, minSalePrice: null })
    .returning(COLUMNS);
  return { ok: true, condition: toCondition(row) };
}

/** 내 조건 알림 하나를 고친다(고친 시각은 updatedAt 열이 스스로 바꾼다). 없거나 남의 조건이면 null */
export async function updateAlertConditionRow(
  tx: Tx,
  customerId: string,
  conditionId: string,
  input: ParsedAlertCondition,
): Promise<AlertCondition | null> {
  const [row] = await tx
    .update(alertConditions)
    .set({ ...input, minSalePrice: undefined })
    .where(and(eq(alertConditions.id, conditionId), eq(alertConditions.customerId, customerId)))
    .returning(COLUMNS);
  return row ? toCondition(row) : null;
}

/** 내 조건 알림 하나를 지운다. 지웠으면 true, 없거나 남의 조건이면 false */
export async function deleteAlertConditionRow(
  tx: Tx,
  customerId: string,
  conditionId: string,
): Promise<boolean> {
  const rows = await tx
    .delete(alertConditions)
    .where(and(eq(alertConditions.id, conditionId), eq(alertConditions.customerId, customerId)))
    .returning({ id: alertConditions.id });
  return rows.length > 0;
}

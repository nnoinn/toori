// 등록증 가리기 대기를 정기 작업이 다시 하고 끝낼 때의 DB 읽기·쓰기 (A-115 '가리기 대기', AIREVIEW-12, #907). 서버에서만 부른다.
// 순서는 business-doc-wait-run.ts, 대기를 받고 막는 쪽은 business-doc-wait-store.ts에 있다.
//   - 샵과 대기 줄을 같이 바꿀 때는 샵 줄을 먼저 잠근다(승인·운영자 저장과 같은 순서, review-store.ts)
//   - AI를 부르는 동안에는 아무것도 잠그지 않는다. 그 사이 새 등록증이 올라올 수 있어서, 바꿀 때마다 파일(path)이 그대로인지 다시 본다
//   - 파일은 여기서 지우지 않는다. 저장이 끝난 뒤 부르는 쪽이 지운다
//   - 탈퇴한 샵의 파일은 AI에 보내지 않는다. 30일 안에 돌아올 수 있어 줄은 두고, 7일이 지나면 다른 샵과 같이 원본을 지운다

import 'server-only';

import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { businessDocWaits, owners, shops } from '@/db/schema';
import type { BusinessDocWaitReason } from '@/db/schema/shops';
import { addHours } from '@/lib/time';
import { BUSINESS_DOC_WAIT_DAYS } from '@/server/policy';
import { markBusinessDocDeleted } from '@/server/storage/business-doc-file';

import { nextDocTryAt } from './business-doc-wait-rules';

type Db = ReturnType<typeof getDb>;
type Tx = Pick<Db, 'select' | 'update' | 'delete'>;
type DbReader = Pick<Db, 'select'>;
type DbTransaction = Pick<Db, 'transaction'>;

/** 기다리는 파일 하나 */
export type WaitingDoc = { shopId: string; path: string };

/** 이번에 다시 볼 파일. attempts는 이번 것까지 센 횟수다 */
export type ClaimedDoc = WaitingDoc & { ownerId: string; uploadedAt: Date; attempts: number };

const waitOf = (doc: WaitingDoc) =>
  and(eq(businessDocWaits.shopId, doc.shopId), eq(businessDocWaits.path, doc.path));

/** 경로가 있는 줄만. 표의 제약이 대기 중인 줄에는 경로가 있게 한다 */
const withPath = <T extends { path: string | null }>(rows: T[]) =>
  rows.flatMap((row) => (row.path === null ? [] : [{ ...row, path: row.path }]));

/** 승인 전 샵인데 샵의 등록증과 경로가 다른 줄. 그 뒤에 다른 등록증을 저장해서 이제 쓰이지 않는 파일이다 */
const isStale = and(
  inArray(shops.status, ['pending', 'rejected']),
  sql`${shops.businessDocPath} is distinct from ${businessDocWaits.path}`,
);

/** 이제 쓰이지 않는 파일을 기다리는 줄 */
export async function readStaleDocWaits(db: DbReader, limit: number): Promise<WaitingDoc[]> {
  const rows = await db
    .select({ shopId: businessDocWaits.shopId, path: businessDocWaits.path })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .where(and(isNotNull(businessDocWaits.path), isStale))
    .orderBy(asc(businessDocWaits.uploadedAt))
    .limit(limit);
  return withPath(rows);
}

/** 기한(올린 뒤 BUSINESS_DOC_WAIT_DAYS일)이 지나도 가리지 못한 줄 */
export async function readExpiredDocWaits(
  db: DbReader,
  now: Date,
  limit: number,
): Promise<WaitingDoc[]> {
  const rows = await db
    .select({ shopId: businessDocWaits.shopId, path: businessDocWaits.path })
    .from(businessDocWaits)
    .where(
      and(
        isNull(businessDocWaits.gaveUpAt),
        lte(businessDocWaits.uploadedAt, addHours(now, -BUSINESS_DOC_WAIT_DAYS * 24)),
      ),
    )
    .orderBy(asc(businessDocWaits.uploadedAt))
    .limit(limit);
  return withPath(rows);
}

/** 한도 때문에 기다리는 줄(오래된 것부터). 다음에 할 때가 아니어도 한도가 다시 생기면 바로 하려고 본다 */
export async function readLimitedDocWaits(
  db: DbReader,
  limit: number,
): Promise<(WaitingDoc & { ownerId: string })[]> {
  const rows = await db
    .select({
      shopId: businessDocWaits.shopId,
      path: businessDocWaits.path,
      ownerId: shops.ownerId,
    })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .where(
      and(
        isNull(businessDocWaits.gaveUpAt),
        eq(businessDocWaits.reason, 'ai_limit'),
        ne(shops.status, 'withdrawn'),
      ),
    )
    .orderBy(asc(businessDocWaits.uploadedAt))
    .limit(limit);
  return withPath(rows);
}

/**
 * 다시 볼 파일 하나를 고르고, AI를 부르기 전에 횟수와 다음에 할 시각을 먼저 저장한다. 할 것이 없으면 null.
 * 작업이 중간에 멈춰도 바로 되풀이하지 않고, 두 번 겹쳐 돌아도 같은 파일을 같이 보지 않는다.
 * doc을 주면 때가 되지 않았어도 그 파일을 고르고, 없으면 때가 된 것 중 가장 오래 기다린 것을 고른다
 */
export async function claimDocWait(
  db: DbTransaction,
  input: { now: Date; doc?: WaitingDoc },
): Promise<ClaimedDoc | null> {
  const { now, doc } = input;
  return db.transaction(async (tx) => {
    const [row] = withPath(
      await tx
        .select({
          shopId: businessDocWaits.shopId,
          path: businessDocWaits.path,
          ownerId: shops.ownerId,
          uploadedAt: businessDocWaits.uploadedAt,
          attempts: businessDocWaits.attempts,
        })
        .from(businessDocWaits)
        .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
        .where(
          and(
            isNull(businessDocWaits.gaveUpAt),
            ne(shops.status, 'withdrawn'),
            doc ? waitOf(doc) : lte(businessDocWaits.nextTryAt, now),
          ),
        )
        .orderBy(asc(businessDocWaits.nextTryAt))
        .limit(1)
        .for('update', { of: businessDocWaits, skipLocked: true }),
    );
    if (!row) return null;
    const attempts = row.attempts + 1;
    await tx
      .update(businessDocWaits)
      .set({
        attempts,
        nextTryAt: nextDocTryAt({
          reason: 'ai_unavailable',
          uploadedAt: row.uploadedAt,
          attempts,
          now,
        }),
      })
      .where(waitOf(row));
    return { ...row, attempts };
  });
}

/**
 * 이번에도 확인하지 못한 이유와 다음에 할 시각을 저장한다. 그 사이 새 등록증으로 바뀌었으면 그 줄은 그대로 둔다.
 * 한도에 걸린 것은 AI를 부르지 않은 것이라 횟수에서 뺀다
 */
export async function postponeDocWait(
  db: Pick<Db, 'update'>,
  doc: ClaimedDoc,
  input: { reason: Exclude<BusinessDocWaitReason, 'reviewing'>; now: Date },
): Promise<void> {
  const { reason, now } = input;
  const attempts = reason === 'ai_limit' ? doc.attempts - 1 : doc.attempts;
  await db
    .update(businessDocWaits)
    .set({
      reason,
      attempts,
      nextTryAt: nextDocTryAt({ reason, uploadedAt: doc.uploadedAt, attempts, now }),
    })
    .where(waitOf(doc));
}

/** 샵 줄을 잠그고 읽은 뒤, 이 파일을 아직 기다리는지 본다. 아니면 null */
async function lockWaitingShop(tx: Tx, doc: WaitingDoc) {
  const [shop] = await tx
    .select({ status: shops.status, businessDocPath: shops.businessDocPath })
    .from(shops)
    .where(eq(shops.id, doc.shopId))
    .for('update');
  const [wait] = await tx
    .select({ shopId: businessDocWaits.shopId })
    .from(businessDocWaits)
    .where(waitOf(doc))
    .for('update');
  return shop && wait ? shop : null;
}

/**
 * 확인이 끝난 등록증(newPath)을 샵의 등록증으로 저장하고 대기를 끝낸다. 승인된 샵은 예전 등록증에서 이때 바뀐다.
 * 그 사이 새 등록증을 올렸거나 샵이 다른 등록증을 쓰게 됐으면 아무것도 바꾸지 않고 false
 */
export async function finishDocWait(
  db: DbTransaction,
  doc: WaitingDoc,
  newPath: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const shop = await lockWaitingShop(tx, doc);
    if (!shop || (shop.businessDocPath !== doc.path && shop.status !== 'approved')) return false;
    await tx.update(shops).set({ businessDocPath: newPath }).where(eq(shops.id, doc.shopId));
    await tx.delete(businessDocWaits).where(waitOf(doc));
    return true;
  });
}

/**
 * 가리기를 그만둔다: 줄에 그만둔 시각을 남기고, 샵의 지금 등록증이면 '지움'으로 표시한다(새 등록증을 올릴 때까지 승인되지 않는다).
 * 승인된 샵은 예전 등록증을 그대로 쓴다. 줄은 새 등록증을 받을 때까지 남아서 운영자가 '다시 받아야 한다'는 것을 안다.
 * 그 사이 새 등록증으로 바뀌었으면 아무것도 바꾸지 않고 false. 파일은 부르는 쪽이 지운다
 */
export async function giveUpDocWait(
  db: DbTransaction,
  doc: WaitingDoc,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockWaitingShop(tx, doc))) return false;
    await tx
      .update(businessDocWaits)
      .set({ path: null, nextTryAt: null, gaveUpAt: now })
      .where(waitOf(doc));
    await markBusinessDocDeleted(tx, doc.shopId, doc.path);
    return true;
  });
}

/** 이제 쓰이지 않는 파일을 기다리던 줄을 지운다. 그 사이 샵이 이 파일을 쓰게 됐거나 승인됐으면 그대로 두고 false */
export async function dropStaleDocWait(db: DbTransaction, doc: WaitingDoc): Promise<boolean> {
  return db.transaction(async (tx) => {
    const shop = await lockWaitingShop(tx, doc);
    const stale =
      shop !== null &&
      (shop.status === 'pending' || shop.status === 'rejected') &&
      shop.businessDocPath !== doc.path;
    if (!stale) return false;
    await tx.delete(businessDocWaits).where(waitOf(doc));
    return true;
  });
}

/** 다시 발급해 달라고 알릴 샵. approved면 원장님이 등록증을 고칠 수 없어 투리 카카오톡 채널로 받는다 */
export type DocReissue = {
  shopId: string;
  ownerUserId: string;
  approved: boolean;
  uploadedAt: Date;
};

/**
 * since 뒤에 그만둔 샵. 탈퇴한 샵은 뺀다. 알림을 남기다 실패해도 다음 실행이 다시 보내게, 그만둔 직후 몇 번은 같은 샵이 또 나온다
 * (같은 알림은 한 번만 간다)
 */
export async function readDocReissues(db: DbReader, since: Date): Promise<DocReissue[]> {
  const rows = await db
    .select({
      shopId: shops.id,
      ownerUserId: owners.userId,
      status: shops.status,
      uploadedAt: businessDocWaits.uploadedAt,
    })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(and(gte(businessDocWaits.gaveUpAt, since), ne(shops.status, 'withdrawn')));
  return rows.map(({ status, ...row }) => ({ ...row, approved: status === 'approved' }));
}

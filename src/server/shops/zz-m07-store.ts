// 등록증 가리기 대기 줄 읽기·쓰기 (A-115 '가리기 대기', AIREVIEW-12, #907). 서버에서만 부른다.
// 샵마다 한 줄(business_doc_waits)이고, 주민등록번호 뒷자리를 아직 확인하지 못한 새 등록증의 원본 경로를 둔다.
//   - 승인 전 샵: shops.business_doc_path가 이 경로와 같다. 같은 동안에는 누구도 열지 못하고 승인하지 못한다(docIsWaiting)
//   - 승인된 샵: shops에는 예전 등록증이 그대로 있고, 가린 뒤에 바꾼다
//   - 승인 전 샵인데 경로가 다르면 그 뒤에 다른 등록증을 저장한 낡은 줄이다. 승인할 때 지운다(clearShopDocWait).
//     남겨 두면 승인된 샵의 새 등록증으로 잘못 보게 된다
// 권한은 부르는 쪽이 확인한다.

import 'server-only';

import { and, eq, exists, isNull, ne, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { businessDocWaits, shops } from '@/db/schema';
import type { BusinessDocWaitReason } from '@/db/schema/shops';
import { deletedDocOriginalPath } from '@/server/storage/paths';

import { docWaitDeadline, nextDocTryAt } from './business-doc-wait-rules';

type Db = ReturnType<typeof getDb>;

/** 샵의 지금 등록증이 아직 가리지 않은 원본인지. shops를 읽거나 바꾸는 문장의 조건·칸으로 쓴다 */
export function docIsWaiting(db: Pick<Db, 'select'>) {
  // 하위 질의는 쿼리 빌더로 만든다(고르는 칸의 sql 글자 안에서는 열 이름에 표 이름이 붙지 않는다)
  return exists(
    db
      .select({ one: sql`1` })
      .from(businessDocWaits)
      .where(
        and(
          eq(businessDocWaits.shopId, shops.id),
          eq(businessDocWaits.path, shops.businessDocPath),
        ),
      ),
  );
}

/**
 * 지금 기다리는 대기 줄인지. shops와 같이 읽는 문장의 조건으로 쓴다(운영자 대시보드·한도 경고, PR ③).
 * 그만둔 줄, 탈퇴한 샵, 승인 전 샵의 낡은 줄(그 뒤 다른 등록증을 저장함)은 뺀다.
 * 승인된 샵은 샵에 예전 등록증이 있고 대기 줄은 새 등록증이라 경로가 달라도 기다리는 중이다
 */
export function docWaitIsOpen() {
  return and(
    isNull(businessDocWaits.gaveUpAt),
    ne(shops.status, 'withdrawn'),
    or(eq(shops.status, 'approved'), eq(businessDocWaits.path, shops.businessDocPath)),
  );
}

/** 샵 하나의 '가리기 대기' 상태. 운영자 샵 상세와 원장님 사업자 정보 화면이 같이 쓴다 */
export type ShopDocWait =
  /**
   * 새 등록증의 주민등록번호 뒷자리를 아직 가리지 못해 기다린다. deadline이 지나면 정기 작업이 원본을 지운다.
   * keepsOldDoc이면 승인된 샵이라 가릴 때까지 예전 등록증을 쓰고, 아니면 가릴 때까지 등록증을 열거나 승인할 수 없다
   */
  | {
      state: 'waiting';
      reason: BusinessDocWaitReason;
      uploadedAt: Date;
      deadline: Date;
      keepsOldDoc: boolean;
    }
  /** 끝내 가리지 못해 새 등록증을 지웠다. 새 등록증을 받을 때까지 이 상태다(원장님에게 다시 발급 알림이 갔다) */
  | { state: 'gave_up'; gaveUpAt: Date };

/** 이 샵의 '가리기 대기' 상태. 기다리는 등록증이 없거나 탈퇴한 샵이면 null. 권한은 부르는 쪽이 확인한다 */
export async function readShopDocWait(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<ShopDocWait | null> {
  const [row] = await db
    .select({
      status: shops.status,
      path: businessDocWaits.path,
      reason: businessDocWaits.reason,
      uploadedAt: businessDocWaits.uploadedAt,
      gaveUpAt: businessDocWaits.gaveUpAt,
      shopDocPath: shops.businessDocPath,
    })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .where(and(eq(businessDocWaits.shopId, shopId), ne(shops.status, 'withdrawn')));
  if (!row) return null;
  const approved = row.status === 'approved';
  if (row.gaveUpAt) {
    // 승인 전 샵은 그만둘 때 등록증이 '지움'이 된다. 원장님이 그 뒤 새 등록증을 저장해도 줄은 승인할 때까지 남아서,
    // 등록증이 아직 '지움'일 때만 다시 받아야 하는 것으로 본다(#940 리뷰). 승인된 샵은 예전 등록증을 그대로 쓴다
    if (!approved && deletedDocOriginalPath(row.shopDocPath ?? '') === null) return null;
    return { state: 'gave_up', gaveUpAt: row.gaveUpAt };
  }
  // 승인 전 샵이 그 뒤 다른 등록증을 저장한 낡은 줄이면 기다리는 것이 없다(docWaitIsOpen과 같은 기준)
  if (!approved && row.path !== row.shopDocPath) return null;
  return {
    state: 'waiting',
    reason: row.reason,
    uploadedAt: row.uploadedAt,
    deadline: docWaitDeadline(new Date(0)) && row.uploadedAt,
    keepsOldDoc: approved,
  };
}

/** 이 샵의 지금 등록증이 아직 가리지 않은 원본인지. 승인을 정할 때는 샵 줄을 잠근 뒤에 부른다 */
export async function isShopDocWaiting(db: Pick<Db, 'select'>, shopId: string): Promise<boolean> {
  const rows = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), docIsWaiting(db)));
  return rows.length > 0;
}

/**
 * 새 등록증(path)을 저장하는 트랜잭션에서 부른다. wait가 있으면 그 파일을 대기로 두고, null(가렸거나 가릴 것이 없음)이면 대기 줄을 지운다.
 * 샵마다 대기 파일은 마지막 하나라서, 앞서 기다리던 다른 파일이 있으면 그 경로를 돌려준다.
 * 그 파일은 이제 쓰이지 않으니 부른 쪽이 트랜잭션이 끝난 뒤 바로 지운다(뒷자리가 보일 수 있는 원본)
 */
export async function recordBusinessDocIntake(
  tx: Pick<Db, 'select' | 'insert' | 'delete'>,
  input: { shopId: string; path: string; wait: BusinessDocWaitReason | null; now: Date },
): Promise<string | null> {
  const { shopId, path, wait, now } = input;
  const [before] = await tx
    .select({ path: businessDocWaits.path })
    .from(businessDocWaits)
    .where(eq(businessDocWaits.shopId, shopId))
    .for('update');
  if (wait === null) {
    await clearShopDocWait(tx, shopId);
  } else {
    const row = {
      path,
      reason: wait,
      uploadedAt: now,
      attempts: 0,
      nextTryAt: nextDocTryAt({ reason: wait, uploadedAt: now, attempts: 0, now }),
      gaveUpAt: null,
    };
    await tx
      .insert(businessDocWaits)
      .values({ shopId, ...row })
      .onConflictDoUpdate({ target: businessDocWaits.shopId, set: row });
  }
  return before?.path && before.path !== path ? before.path : null;
}

/** 이 샵이 이 파일을 기다리는 줄 */
const waitOf = (input: { shopId: string; path: string }) =>
  and(eq(businessDocWaits.shopId, input.shopId), eq(businessDocWaits.path, input.path));

/**
 * AI 입점 심사가 뒷자리를 확인하지 못했을 때 대기를 이어 간다: 이유와 다음에 할 시각을 바꾼다. 원본은 그대로 둔다.
 * 그 파일을 기다리는 줄이 없으면(다른 등록증으로 바뀜, 대기를 쓰지 않는 저장) 아무것도 바꾸지 않고 false
 */
export async function holdReviewedDoc(
  db: Pick<Db, 'transaction'>,
  input: {
    shopId: string;
    path: string;
    reason: Exclude<BusinessDocWaitReason, 'reviewing'>;
    now: Date;
  },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ uploadedAt: businessDocWaits.uploadedAt, attempts: businessDocWaits.attempts })
      .from(businessDocWaits)
      .where(waitOf(input))
      .for('update');
    if (!row) return false;
    await tx
      .update(businessDocWaits)
      .set({
        reason: input.reason,
        nextTryAt: nextDocTryAt({ reason: input.reason, ...row, now: input.now }),
      })
      .where(waitOf(input));
    return true;
  });
}

/** 이 파일의 대기를 끝낸다(가렸거나, 가릴 것이 없거나, 파일을 지움). 그 사이 다른 파일로 바뀌었으면 그 줄은 그대로 둔다 */
export async function clearDocWait(
  db: Pick<Db, 'delete'>,
  input: { shopId: string; path: string },
): Promise<void> {
  await db.delete(businessDocWaits).where(waitOf(input));
}

/** 샵의 대기 줄을 파일과 상관없이 지운다(그만둔 줄 포함) */
export async function clearShopDocWait(db: Pick<Db, 'delete'>, shopId: string): Promise<void> {
  await db.delete(businessDocWaits).where(eq(businessDocWaits.shopId, shopId));
}

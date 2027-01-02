// 탈퇴 30일 뒤 개인정보 지우기 저장과 조회 (#154 본문 4장, 0023). 서버에서만 부른다. withdrawal-erase.ts가 부른다.
// 지우는 것: 고객 이름·닉네임("탈퇴한 회원")·휴대폰, 예약마다 남긴 예약자 이름("탈퇴한 회원")·휴대폰(#1248), 원장님 이름("탈퇴한 회원")·휴대폰, 사업자등록증·샵 사진, 정산 계좌번호·예금주,
// 샵 소개·메뉴 설명, 디자이너 사진·소개(S-414), AI 입점 심사에서 읽은 값과 걸린 이유의 값(코드만 남긴다, A-115). 두 계정이 모두 탈퇴하고 30일이 지나면 로그인 이메일도.
// 남기는 것(5년): 주문·예약·결제·환불, 정산, 상호·대표자명·사업자등록번호·샵 주소, 정산 계좌의 은행·뒷자리, 같은 사람 표시.
// 디자이너 이름도 남긴다(지난 예약에 보이는 이름, #793)

import 'server-only';

import { and, asc, eq, exists, isNotNull, isNull, lte, not, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  accountWithdrawals,
  businessDocWaits,
  customers,
  designers,
  menus,
  orders,
  owners,
  payoutAccounts,
  profiles,
  shopImages,
  shopReviews,
  shops,
} from '@/db/schema';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;
type Tx = Pick<ReturnType<typeof getDb>, 'select' | 'update' | 'delete'>;

/** 지운 이름 칸에 넣는 글자(#154 본문 4장) */
export const ERASED_NAME = '탈퇴한 회원';

/** 지울 차례인 탈퇴 기록 하나 */
export type DueWithdrawal = {
  id: string;
  userId: string;
  accountType: 'customer' | 'owner';
  customerId: string | null;
  ownerId: string | null;
};

/** 되살리지도 지우지도 않았고 before 전에 탈퇴한 기록. 오래된 것부터 limit개 */
export async function readDueWithdrawals(
  db: DbReader,
  input: { before: Date; limit: number },
): Promise<DueWithdrawal[]> {
  const rows = await db
    .select({
      id: accountWithdrawals.id,
      userId: accountWithdrawals.userId,
      accountType: accountWithdrawals.accountType,
      customerId: accountWithdrawals.customerId,
      ownerId: accountWithdrawals.ownerId,
    })
    .from(accountWithdrawals)
    .where(
      and(
        isNull(accountWithdrawals.restoredAt),
        isNull(accountWithdrawals.erasedAt),
        lte(accountWithdrawals.withdrawnAt, input.before),
      ),
    )
    .orderBy(asc(accountWithdrawals.withdrawnAt), asc(accountWithdrawals.id))
    .limit(input.limit);
  // account_type은 DB 제약으로 customer·owner만 들어간다
  return rows.map((row) => ({ ...row, accountType: row.accountType as 'customer' | 'owner' }));
}

/**
 * 탈퇴 기록이 아직 끝나지 않았으면 잠그고 로그인 이메일을 읽는다. 그 사이 되살렸거나 지웠으면 null.
 * 되살리기(lockOpenWithdrawal)도 같은 줄을 잠가서 겹치지 않는다
 */
export async function lockDueWithdrawal(
  tx: Tx,
  withdrawalId: string,
): Promise<{ email: string | null } | null> {
  const [row] = await tx
    .select({ email: profiles.email })
    .from(accountWithdrawals)
    .innerJoin(profiles, eq(profiles.id, accountWithdrawals.userId))
    .where(
      and(
        eq(accountWithdrawals.id, withdrawalId),
        isNull(accountWithdrawals.restoredAt),
        isNull(accountWithdrawals.erasedAt),
      ),
    )
    .for('update', { of: accountWithdrawals });
  return row ?? null;
}

async function finish(tx: Tx, withdrawalId: string, now: Date) {
  await tx
    .update(accountWithdrawals)
    .set({ erasedAt: now })
    .where(eq(accountWithdrawals.id, withdrawalId));
}

/** 고객 계정의 개인정보를 지우고 탈퇴 기록을 끝낸다. lockDueWithdrawal로 잠근 뒤 부른다 */
export async function eraseCustomerData(
  tx: Tx,
  input: { withdrawalId: string; customerId: string; now: Date },
): Promise<void> {
  const [erased] = await tx
    .update(customers)
    .set({ name: ERASED_NAME, nickname: ERASED_NAME, phone: null })
    .where(and(eq(customers.id, input.customerId), isNotNull(customers.withdrawnAt)))
    .returning({ id: customers.id });
  // 예약자(#1248)는 다른 사람의 이름·번호일 수도 있다. 비어 있던 옛 주문은 계정의 이름("탈퇴한 회원")이 보여서 그대로 둔다
  if (erased) {
    await tx
      .update(orders)
      .set({ bookerName: ERASED_NAME, bookerPhone: null })
      .where(and(eq(orders.customerId, erased.id), isNotNull(orders.bookerName)));
  }
  await finish(tx, input.withdrawalId, input.now);
}

/**
 * 원장님 계정과 샵의 개인정보를 지우고 탈퇴 기록을 끝낸다. 저장소에서 지울 파일 경로를 돌려준다:
 * businessDocPaths는 등록증·가리기를 기다리던 등록증, shopImagePaths는 샵 사진·디자이너 사진(같은 버킷).
 * 파일은 트랜잭션이 끝난 뒤 부른 쪽이 지운다. lockDueWithdrawal로 잠근 뒤 부른다
 */
export async function eraseOwnerData(
  tx: Tx,
  input: { withdrawalId: string; ownerId: string; now: Date },
): Promise<{ businessDocPaths: string[]; shopImagePaths: string[] }> {
  const { ownerId } = input;
  await tx
    .update(owners)
    .set({ name: ERASED_NAME, phone: null })
    .where(and(eq(owners.id, ownerId), isNotNull(owners.withdrawnAt)));

  const ownShops = await tx
    .select({ id: shops.id, businessDocPath: shops.businessDocPath })
    .from(shops)
    .where(and(eq(shops.ownerId, ownerId), eq(shops.status, 'withdrawn')));
  const businessDocPaths: string[] = [];
  const shopImagePaths: string[] = [];
  for (const shop of ownShops) {
    // 가리기를 기다리던 새 등록증(A-115, #907). 승인 전 샵은 지금 등록증과 같은 파일이다
    const waits = await tx
      .delete(businessDocWaits)
      .where(eq(businessDocWaits.shopId, shop.id))
      .returning({ path: businessDocWaits.path });
    const docs = [shop.businessDocPath, ...waits.map((wait) => wait.path)];
    businessDocPaths.push(...new Set(docs.filter((path) => path !== null)));
    await tx
      .update(shops)
      .set({ businessDocPath: null, description: null })
      .where(eq(shops.id, shop.id));
    await tx
      .update(payoutAccounts)
      .set({ accountNumberEncrypted: null, accountHolder: null })
      .where(eq(payoutAccounts.shopId, shop.id));
    await tx.update(menus).set({ description: null }).where(eq(menus.shopId, shop.id));
    // AI 입점 심사(A-115): 읽은 값을 지우고 걸린 이유는 코드만 차례대로 남긴다(무엇에 자주 걸리는지 보려는 것, 코드에는 개인정보가 없다)
    await tx
      .update(shopReviews)
      .set({
        readValues: null,
        issues: sql`coalesce((
          select jsonb_agg(jsonb_build_object('code', issue.value ->> 'code') order by issue.ord)
          from jsonb_array_elements(${shopReviews.issues}) with ordinality as issue(value, ord)
        ), '[]'::jsonb)`,
        erasedAt: input.now,
      })
      .where(and(eq(shopReviews.shopId, shop.id), isNull(shopReviews.erasedAt)));
    const images = await tx
      .delete(shopImages)
      .where(eq(shopImages.shopId, shop.id))
      .returning({ path: shopImages.storagePath });
    shopImagePaths.push(...images.map((image) => image.path));
    // 디자이너(S-414): 숨긴 디자이너도 사진 파일을 지우고 사진·소개를 비운다. 이름은 지난 예약에 보여서 남긴다
    const photos = await tx
      .select({ path: designers.photoPath })
      .from(designers)
      .where(eq(designers.shopId, shop.id));
    shopImagePaths.push(...photos.flatMap((photo) => photo.path ?? []));
    await tx
      .update(designers)
      .set({ photoPath: null, intro: null })
      .where(eq(designers.shopId, shop.id));
  }
  await finish(tx, input.withdrawalId, input.now);
  return { businessDocPaths, shopImagePaths };
}

/**
 * 로그인 정보를 지울 사람: 탈퇴 기록이 있고, 탈퇴하지 않은 고객·원장님 계정이 없고, 끝나지 않은(30일이 안 됐거나 아직 지우지 않은)
 * 탈퇴 기록도 없고, 아직 이메일이 남은 사람. 운영자는 뺀다. limit명
 */
export async function readProfilesToForget(
  db: DbReader,
  input: { limit: number },
): Promise<{ userId: string }[]> {
  const one = { one: sql`1` };
  const withdrawals = (open: boolean) =>
    db
      .select(one)
      .from(accountWithdrawals)
      .where(
        and(
          eq(accountWithdrawals.userId, profiles.id),
          open
            ? and(isNull(accountWithdrawals.restoredAt), isNull(accountWithdrawals.erasedAt))
            : undefined,
        ),
      );
  const activeCustomer = db
    .select(one)
    .from(customers)
    .where(and(eq(customers.userId, profiles.id), isNull(customers.withdrawnAt)));
  const activeOwner = db
    .select(one)
    .from(owners)
    .where(and(eq(owners.userId, profiles.id), isNull(owners.withdrawnAt)));
  return db
    .select({ userId: profiles.id })
    .from(profiles)
    .where(
      and(
        isNotNull(profiles.email),
        eq(profiles.isAdmin, false),
        exists(withdrawals(false)),
        not(exists(withdrawals(true))),
        not(exists(activeCustomer)),
        not(exists(activeOwner)),
      ),
    )
    .orderBy(asc(profiles.id))
    .limit(input.limit);
}

/** 로그인 정보를 지운 뒤 이메일을 비운다(같은 사람 표시는 남긴다) */
export async function forgetProfileEmail(
  db: Pick<ReturnType<typeof getDb>, 'update'>,
  userId: string,
): Promise<void> {
  await db.update(profiles).set({ email: null }).where(eq(profiles.id, userId));
}

/**
 * erasedBefore 전에 개인정보를 지운 샵의 폴더({shopId}/…)에 아직 남은 사진 파일의 경로(#1023 서-11).
 * 지울 때 DB의 경로를 같이 비워서, 저장소에서 지우지 못한 파일은 폴더 이름의 샵 id로 찾는다.
 * 지운 계정은 되살릴 수 없어서 그 폴더의 파일은 모두 지워도 된다. 파일 목록은 storage.objects에서 읽기만 한다
 */
export async function readLeftoverShopFiles(
  db: Pick<ReturnType<typeof getDb>, 'execute'>,
  input: { erasedBefore: Date },
): Promise<string[]> {
  const rows = await db.execute<{ name: string }>(sql`
    select stored.name
    from storage.objects as stored
    where stored.bucket_id = ${STORAGE_BUCKETS.shopImages}
      and split_part(stored.name, '/', 1) in (
        select ${shops.id}::text
        from ${shops}
        inner join ${accountWithdrawals} on ${accountWithdrawals.ownerId} = ${shops.ownerId}
        where ${shops.status} = 'withdrawn'
          and ${accountWithdrawals.erasedAt} < ${input.erasedBefore.toISOString()}::timestamptz
      )
    order by stored.name`);
  return rows.map((row) => row.name);
}

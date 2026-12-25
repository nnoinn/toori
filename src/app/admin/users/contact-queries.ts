// 운영자 [번호 보기](#360 4번)가 읽는 연락처. 서버 함수(contact-actions.ts)에서만 부른다.

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, owners, profiles, shopMembers, shops } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 고객의 이메일·휴대폰 번호. 없는 고객이면 null */
export async function selectCustomerContact(
  db: DbReader,
  customerId: string,
): Promise<{ email: string | null; phone: string | null } | null> {
  const [row] = await db
    .select({ email: profiles.email, phone: customers.phone })
    .from(customers)
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(eq(customers.id, customerId));
  return row ?? null;
}

/** 원장님 쪽 계정(원장님·디자이너·매니저·샵 없음)의 이메일·휴대폰 번호. 없는 계정이면 null. 탈퇴하고 30일이 지나 지운 값은 null(#154) */
export async function selectOwnerContact(
  db: DbReader,
  ownerId: string,
): Promise<{ email: string | null; phone: string | null } | null> {
  const [row] = await db
    .select({ email: profiles.email, phone: owners.phone })
    .from(owners)
    .innerJoin(profiles, eq(profiles.id, owners.userId))
    .where(eq(owners.id, ownerId));
  return row ?? null;
}

/** 샵 원장님의 id와 휴대폰 번호(입점 심사 화면의 연락처). 없는 샵이면 null. 탈퇴하고 30일이 지나 지운 번호는 null(#154) */
export async function selectShopOwnerContact(
  db: DbReader,
  shopId: string,
): Promise<{ ownerId: string; phone: string | null } | null> {
  const [row] = await db
    .select({ ownerId: owners.id, phone: owners.phone })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(eq(shops.id, shopId));
  return row ?? null;
}

/**
 * 샵에 연결된(끝난 연결 포함) 서브관리자의 계정 id와 휴대폰 번호(샵 상세 '연결된 계정', S-415). 그 샵의 연결이 아니면 null.
 * 원장님은 selectShopOwnerContact로 본다
 */
export async function selectShopMemberContact(
  db: DbReader,
  input: { shopId: string; memberId: string },
): Promise<{ ownerId: string; phone: string | null } | null> {
  const [row] = await db
    .select({ ownerId: owners.id, phone: owners.phone })
    .from(shopMembers)
    .innerJoin(owners, eq(owners.id, shopMembers.ownerId))
    .where(
      and(
        eq(shopMembers.id, input.memberId),
        eq(shopMembers.shopId, input.shopId),
        eq(shopMembers.role, 'staff'),
      ),
    );
  return row ?? null;
}

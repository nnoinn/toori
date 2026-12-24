// 지금 원장님 쪽 계정의 이름·휴대폰 번호 (S-415, 연결 34 ④ #898). 서버에서만 부른다.
// 샵 없는 계정(나왔거나 내보내진 디자이너·매니저)이 입점 신청할 때 가입 화면에 미리 채운다. 손님·다른 원장님 것은 읽지 않는다.

import 'server-only';

import { eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { owners } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';

import { getCurrentAccount } from './current-account';
import { AUTH_ERRORS } from './require';

export type OwnerProfile = { name: string; phone: string };

/** 로그인한 본인의 원장님 쪽 이름·번호. 원장님 쪽 계정이 아직 없으면 null. 고객 모드면 WRONG_MODE */
export async function readOwnerProfile(): Promise<Result<OwnerProfile | null>> {
  const account = await getCurrentAccount();
  if (!account) return fail('UNAUTHENTICATED', AUTH_ERRORS.UNAUTHENTICATED);
  if (account.mode !== 'owner') return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_OWNER);
  if (!account.ownerId) return ok(null);
  const [row] = await getDb()
    .select({ name: owners.name, phone: owners.phone })
    .from(owners)
    .where(eq(owners.id, account.ownerId));
  // 번호는 탈퇴하고 30일이 지난 계정만 비어 있다(owners_phone_check). 지금 계정이면 늘 있다
  return ok(row?.phone ? { name: row.name, phone: row.phone } : null);
}

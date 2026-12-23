'use server';

// 회원 목록의 [나머지까지 모두 고르기](A-109 ③, 12/23 nnoinn). 화면에 다 보이지 않는 사람까지 골라 알림을 보낼 때 쓴다.
// 이름이 나가므로 운영자만 부를 수 있고, 회원 검색과 똑같이 열람 기록을 남긴다

import { getDb } from '@/db';
import { recordAdminAccess } from '@/server/admin/access-log';
import { requireAdmin } from '@/server/auth';
import type { TargetAudience } from '@/server/target-notify/rules';

import { toSearchQuery } from '../lookup';
import { selectUserPicks, type UserPick } from './queries';

/** 검색에 맞는 회원 모두. 운영자가 아니면 null */
export async function pickAllUsers(
  audience: TargetAudience,
  query: string,
): Promise<UserPick[] | null> {
  const auth = await requireAdmin();
  if (!auth.ok) return null;
  const target = audience === 'owner' ? 'owner' : 'customer';
  const search = toSearchQuery(typeof query === 'string' ? query : undefined);
  await recordAdminAccess(auth.data.userId, {
    action: 'search',
    targetType: 'list',
    path: `/admin/users?tab=${target}s`,
    query: search,
  });
  return selectUserPicks(getDb(), target, search);
}

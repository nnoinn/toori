'use server';

// 회원 목록 머리 줄의 '모두 고르기' 체크 칸(A-109 ③, 12/23 nnoinn). 다른 쪽에 있는 사람까지 골라 알림을 보낼 때 쓴다.
// 이름이 나가므로 운영자만 부를 수 있고, 회원 검색과 똑같이 열람 기록을 남긴다

import { getDb } from '@/db';
import { recordAdminAccess } from '@/server/admin/access-log';
import { requireAdmin } from '@/server/auth';
import type { TargetAudience } from '@/server/target-notify/rules';

import { toUserSearch, type UserSearch, usersHref } from './format';
import { selectUserPicks, type UserPick } from './queries';

/** 지금 목록의 검색어와 거르기에 맞는 회원 모두. 목록과 같은 조건이라 화면에 나오지 않는 사람은 고르지 않는다. 운영자가 아니면 null */
export async function pickAllUsers(
  audience: TargetAudience,
  search: UserSearch,
): Promise<UserPick[] | null> {
  const auth = await requireAdmin();
  if (!auth.ok) return null;
  const target = audience === 'owner' ? 'owner' : 'customer';
  const tab = target === 'owner' ? 'owners' : 'customers';
  // 브라우저가 보낸 값이라 주소 값처럼 다시 확인해서 쓴다
  const { query, ...filters } = toUserSearch(tab, readTexts(search));
  await recordAdminAccess(auth.data.userId, {
    action: 'search',
    targetType: 'list',
    path: usersHref({ tab, ...filters }),
    query,
  });
  return selectUserPicks(getDb(), target, { query, ...filters });
}

/** 글자가 아닌 값은 버린다 */
function readTexts(search: UserSearch | null | undefined) {
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  return {
    q: text(search?.query),
    from: text(search?.from),
    to: text(search?.to),
    account: text(search?.account),
    shop: text(search?.shop),
    region: text(search?.region),
  };
}

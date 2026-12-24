// 운영자 화면 위 등록증 한도 경고 한 줄의 글자(A-115 '가리기 대기', #907 12/22 nnoinn). 서버에서만 부른다.
// 운영자 모드의 관리자이고 한도 때문에 기다리는 새 등록증이 있을 때만 글자를 준다. 그리는 것은 doc-wait-warning.tsx가 한다.

import 'server-only';

import { getDb } from '@/db';
import { getCurrentAccount } from '@/server/auth';

import { docWaitLimitWarning } from './shops/doc-wait-format';
import { countDocWaits } from './shops/doc-wait-queries';

/** 보여 줄 경고 글자. 보여 줄 것이 없거나 운영자가 아니면 null. 경고 때문에 운영자 화면이 깨지면 안 되어서, 조회가 실패해도 null */
export async function readDocWaitWarning(): Promise<string | null> {
  const account = await getCurrentAccount();
  if (account?.mode !== 'admin' || !account.isAdmin) return null;
  try {
    const limited = (await countDocWaits(getDb())).ai_limit;
    return limited > 0 ? docWaitLimitWarning(limited) : null;
  } catch (error) {
    console.error(
      '[admin] 등록증 한도 경고 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

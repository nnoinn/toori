'use server';

// 광고 보인 수 (A-110, 연결 27 #751). 공통 UI AdBanner·useAdImpression이 부른다. 로그인 없이 부른다.
// 누가 봤는지는 남기지 않고, 지금 보일 광고만 오늘(한국 날짜) 줄에 1씩 더한다. 한 화면에서 같은 광고는 화면이 한 번만 보낸다.

import { getDb } from '@/db';
import { ok, type Result } from '@/lib/result';

import { normalizeImpressionIds } from './rules';
import { addAdImpressions } from './store';

/** 화면에 보인 광고 id들(한 번에 20개까지, 넘치면 앞의 20개만)의 보인 수를 1씩 더한다. 실제로 센 광고 수를 돌려준다 */
export async function recordAdImpressions(adIds: string[]): Promise<Result<{ counted: number }>> {
  const ids = normalizeImpressionIds(adIds);
  if (ids.length === 0) return ok({ counted: 0 });
  const counted = await addAdImpressions(getDb(), { adIds: ids, now: new Date() });
  return ok({ counted });
}

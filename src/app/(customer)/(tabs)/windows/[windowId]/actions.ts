'use server';

// 시간대 상세가 다른 손님이 결제 중이라 빠져 있는 시각이 풀렸는지만 가볍게 묻는 것(#1012, hold-watcher.tsx).
// 화면은 주소(/api/holds/window)로 묻는다.
// 화면이 넘기는 값은 여기서 다시 확인하고, 고객 계정은 서버가 쿠키로 정한다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { getCurrentAccount } from '@/server/auth';

import type { HoldCheck } from '../../hold-watch';
import { selectBlockingSlots } from './queries';

const CHECK_FAILED = '확인하지 못했어요. 잠시 후 다시 시도해 주세요';

const inputSchema = z.object({
  windowId: z.uuid(),
  /** 화면을 그릴 때 다른 손님이 결제 중이던 매물 */
  payingSlotIds: z.array(z.uuid()),
});

/**
 * 화면을 그릴 때 결제 중이던 매물이 하나라도 풀렸으면 changed(그 시각을 다시 고를 수 있다), 아직 결제 중이면 waiting,
 * 모두 예약됐으면 over(이미 빠져 있는 시각이라 화면에서 바뀔 것이 없다). 그사이 새로 결제를 시작한 시각은 보지 않는다.
 * 그 시각은 화면에 아직 보이고, 누르면 지금처럼 안내한다. 누구나 부른다(비로그인 포함)
 */
export async function checkWindowHolds(input: unknown): Promise<Result<HoldCheck>> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', CHECK_FAILED);
  const { windowId, payingSlotIds } = parsed.data;
  try {
    const [account, now] = await Promise.all([getCurrentAccount(), getRequestNow()]);
    // 고객 모드로 로그인한 고객만. 원장님 모드로 둘러보면 비로그인처럼(page.tsx와 같다)
    const customerId = account?.mode === 'customer' ? account.customerId : null;
    const blocking = await selectBlockingSlots(getDb(), { windowId, customerId, now });
    const paying = new Map(blocking.map((slot) => [slot.slotId, slot.paying]));
    if (payingSlotIds.some((slotId) => !paying.has(slotId))) return ok('changed');
    return ok(payingSlotIds.some((slotId) => paying.get(slotId)) ? 'waiting' : 'over');
  } catch (error) {
    console.error('[checkWindowHolds]', error);
    return fail('LOAD_FAILED', CHECK_FAILED);
  }
}

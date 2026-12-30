'use server';

// 매물 상세가 다른 손님이 결제 중인 동안 풀렸는지만 가볍게 묻는 것(#1012, hold-watcher.tsx). 화면은 주소(/api/holds/slot)로 묻는다.
// 매물 번호는 여기서 다시 확인하고, 고객 계정은 서버가 쿠키로 정한다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { getCurrentAccount } from '@/server/auth';

import type { HoldCheck } from '../../hold-watch';
import { selectSlotAvailability } from './queries';

const CHECK_FAILED = '확인하지 못했어요. 잠시 후 다시 시도해 주세요';

/**
 * 다른 손님이 결제 중이던 매물이 아직 그대로인지(waiting), 풀렸거나 예약할 수 없게 됐는지(changed).
 * 누구나 부른다(비로그인 포함). 매물 상세에서 볼 수 있는 것보다 더 알려 주지 않는다
 */
export async function checkSlotHold(slotId: unknown): Promise<Result<HoldCheck>> {
  const parsed = z.uuid().safeParse(slotId);
  if (!parsed.success) return fail('INVALID_INPUT', CHECK_FAILED);
  try {
    const [account, now] = await Promise.all([getCurrentAccount(), getRequestNow()]);
    // 고객 모드로 로그인한 고객만. 원장님 모드로 둘러보면 비로그인처럼(page.tsx와 같다)
    const customerId = account?.mode === 'customer' ? account.customerId : null;
    const query = { slotId: parsed.data, customerId, now };
    const availability = await selectSlotAvailability(getDb(), query);
    return ok(availability === 'onHold' ? 'waiting' : 'changed');
  } catch (error) {
    console.error('[checkSlotHold]', error);
    return fail('LOAD_FAILED', CHECK_FAILED);
  }
}

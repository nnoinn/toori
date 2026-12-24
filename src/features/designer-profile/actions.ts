'use server';
// 디자이너 프로필 창을 열 때 부르는 서버 함수(C-312 '지금 올라온 매물').
// 창을 여는 손님은 일부라 페이지가 미리 싣지 않고, 열 때 불러서 홀딩·마감이 지금 상태로 보인다.
// 화면이 넘기는 값(디자이너·지금 보는 매물)은 여기서 다시 확인하고, 고객 계정은 서버가 쿠키로 정한다.
import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { getCurrentAccount } from '@/server/auth';

import { selectDesignerSlots, type DesignerSlots } from './designer-slots';

const LOAD_FAILED = '매물을 불러오지 못했어요';

const inputSchema = z.object({
  designerId: z.uuid(),
  /** 지금 보고 있는 매물(slot:아이디)·시간대(window:아이디). 샵 프로필에서 열면 null */
  exceptKey: z
    .string()
    .regex(/^(slot|window):[0-9a-f-]{36}$/)
    .nullable(),
});

/** 누구나 부른다(비로그인 포함). 숨긴 디자이너·보이지 않는 샵이면 빈 목록 */
export async function loadDesignerSlots(
  input: unknown,
): Promise<Result<DesignerSlots & { serverNow: string }>> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', LOAD_FAILED);
  try {
    const [account, now] = await Promise.all([getCurrentAccount(), getRequestNow()]);
    // 고객 모드로 로그인한 고객만. 원장님 모드로 둘러보면 비로그인처럼(목록과 같다)
    const customerId = account?.mode === 'customer' ? account.customerId : null;
    const slots = await selectDesignerSlots(getDb(), { ...parsed.data, customerId, now });
    return ok({ ...slots, serverNow: now.toISOString() });
  } catch (error) {
    console.error('[loadDesignerSlots]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}

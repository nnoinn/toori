'use server';

// 운영자의 고객 이름 고치기 (#1248, OPS-63). 운영자 화면 /admin/users/customers/[customerId]의 [이름 고치기]에서 부른다. 운영자만(requireAdmin).
// 손님은 자기 이름을 직접 고치지 않고, 개명 같은 일은 문의로 받아 운영자가 고친다(12/31 nnoinn).
// 사유가 필수이고(#373 공통 규칙), 누가 언제 왜 고쳤는지 처리 기록에 남긴다. 처리 기록은 지울 수 없어서 이름은 남기지 않는다.
// 계정의 이름만 고친다. 이미 한 예약의 예약자 이름은 그 예약에 남긴 값이라 바뀌지 않는다.

import { z } from 'zod';

import { getDb } from '@/db';
import { fail, ok, type Result } from '@/lib/result';
import { requireAdmin } from '@/server/auth';
import { customerNameSchema } from '@/server/auth/customer-name';

import { customerNameFail } from './customer-name-errors';
import { reasonHasName } from './customer-name-rules';
import { saveCustomerName } from './customer-name-store';
import { toAdminReason } from './reason';

const targetSchema = z.object({ customerId: z.uuid(), seenName: z.string() });

/** 고객 이름을 고친다({ customerId, seenName: 화면에 보인 지금 이름, name: 새 이름, reason: 사유 }) */
export async function changeCustomerName(input: {
  customerId: string;
  seenName: string;
  name: string;
  reason: string;
}): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const target = targetSchema.safeParse(input);
  if (!target.success) return customerNameFail('CUSTOMER_NOT_FOUND');
  const { customerId, seenName } = target.data;
  // 가입할 때와 같은 이름 규칙(보이지 않는 글자와 앞뒤 공백을 빼고 1~30자)
  const name = customerNameSchema.safeParse(input.name);
  if (!name.success) return fail('INVALID_NAME', name.error.issues[0].message);
  if (name.data === seenName) return customerNameFail('SAME_NAME');
  const reason = toAdminReason(input.reason);
  if (!reason.ok) return customerNameFail(reason.problem);
  if (reasonHasName(reason.reason, [seenName, name.data])) {
    return customerNameFail('NAME_IN_REASON');
  }

  const result = await saveCustomerName(getDb(), {
    adminId: auth.data.userId,
    customerId,
    seenName,
    name: name.data,
    reason: reason.reason,
  });
  return result === 'saved' ? ok(null) : customerNameFail(result);
}

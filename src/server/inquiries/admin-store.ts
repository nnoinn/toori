// 운영자 문의 답변(A-116) 저장. 서버에서만 부른다. 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { inquiries } from '@/db/schema';

type Db = ReturnType<typeof getDb>;

/**
 * 접수됨(open)인 문의에 답변을 한 번 남긴다. 남겼으면 true.
 * 이미 답변한 문의는 건드리지 않는다(답변은 한 번, 🟡). 두 운영자가 동시에 답해도 한 사람만 남는다
 */
export async function markInquiryAnswered(
  db: Pick<Db, 'update'>,
  input: { inquiryId: string; answer: string; adminId: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(inquiries)
    .set({
      status: 'answered',
      answer: input.answer,
      answeredBy: input.adminId,
      answeredAt: input.now,
    })
    .where(and(eq(inquiries.id, input.inquiryId), eq(inquiries.status, 'open')))
    .returning({ id: inquiries.id });
  return rows.length > 0;
}

/** 문의가 있는지(답변을 남기지 못했을 때 없는 문의인지, 이미 답변한 문의인지 가른다) */
export async function inquiryExists(db: Pick<Db, 'select'>, inquiryId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: inquiries.id })
    .from(inquiries)
    .where(eq(inquiries.id, inquiryId));
  return Boolean(row);
}

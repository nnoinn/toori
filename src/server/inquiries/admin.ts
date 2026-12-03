'use server';

// 운영자 문의 답변 (A-116, 3단계 3-B). 운영자 화면 /admin/inquiries/{문의 id}에서 부른다. 운영자만(requireAdmin).
// 🟡 답변은 한 번이다(고치거나 더하지 않고, 더 물을 것은 새 문의로, #702). 답변하면 운영자 처리 기록을 남기고,
// 문의한 계정에 알림함·푸시로 알린다(누르면 고객 /me/inquiries/{id}, 원장님 /owner/inquiries/{id}, #719).

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { notifyInquiryAnswered } from '@/server/notifications/alerts';
import { INQUIRY_ANSWER_MAX } from '@/server/policy/inquiries';

import { inquiryAnswerFail, type InquiryAnswerResult } from './admin-errors';
import { inquiryExists, markInquiryAnswered } from './admin-store';

const idSchema = z.uuid();

/**
 * 문의에 답변한다. 답변은 앞뒤 빈칸을 빼고 1~2,000자.
 * 실패: ANSWER_REQUIRED·ANSWER_TOO_LONG, INQUIRY_NOT_FOUND, ALREADY_ANSWERED(이미 답변함). 운영자가 아니면 requireAdmin 그대로
 */
export async function answerInquiry(input: {
  inquiryId: string;
  answer: string;
}): Promise<InquiryAnswerResult<{ answeredAt: Date }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(input?.inquiryId);
  if (!id.success) return inquiryAnswerFail('INQUIRY_NOT_FOUND');
  const answer = typeof input?.answer === 'string' ? input.answer.trim() : '';
  if (answer === '') return inquiryAnswerFail('ANSWER_REQUIRED');
  if (Array.from(answer).length > INQUIRY_ANSWER_MAX) return inquiryAnswerFail('ANSWER_TOO_LONG');

  const db = getDb();
  const now = await getRequestNow();
  const answered = await db.transaction(async (tx) => {
    const saved = await markInquiryAnswered(tx, {
      inquiryId: id.data,
      answer,
      adminId: auth.data.userId,
      now,
    });
    if (saved) {
      // 답변 내용은 처리 기록에 넣지 않는다(문의 상세에서 본다)
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: 'inquiry.answer',
        targetType: 'inquiry',
        targetId: id.data,
        memo: null,
      });
    }
    return saved;
  });
  if (!answered) {
    return inquiryAnswerFail(
      (await inquiryExists(db, id.data)) ? 'ALREADY_ANSWERED' : 'INQUIRY_NOT_FOUND',
    );
  }
  notifyInquiryAnswered(db, id.data);
  return { ok: true, data: { answeredAt: now } };
}

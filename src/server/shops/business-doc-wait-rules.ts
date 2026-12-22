// 등록증 가리기 대기(A-115, #907)에서 다음에 다시 할 시각. 계산만 한다(DB를 보지 않는다).

import type { BusinessDocWaitReason } from '@/db/schema/shops';
import { addHours, addMinutes, kstToUtc, utcToKst } from '@/lib/time';
import {
  BUSINESS_DOC_REVIEW_WAIT_MINUTES,
  BUSINESS_DOC_WAIT_DAYS,
  BUSINESS_DOC_WAIT_RETRY_HOURS,
} from '@/server/policy';

/** 원본을 더 두지 않고 지우는 시각(대기로 받은 때부터 BUSINESS_DOC_WAIT_DAYS) */
export function docWaitDeadline(uploadedAt: Date): Date {
  return addHours(uploadedAt, BUSINESS_DOC_WAIT_DAYS * 24);
}

/** 다음 달 1일 0시(한국 시간). AI 한도는 한국 시간으로 달마다 새로 센다(AI_LIMITS) */
function startOfNextKstMonth(now: Date): Date {
  const { year, month } = utcToKst(now);
  // 12월이면 kstToUtc가 다음 해 1월로 넘긴다
  return kstToUtc({ year, month: month + 1, day: 1, hour: 0, minute: 0 });
}

/**
 * 다음에 다시 할 시각. attempts는 정기 작업이 지금까지 다시 해 본 횟수다(처음 받을 때는 0).
 * AI 오류는 이미 지난 때를 건너뛴다. 정기 작업이 오래 멈췄다가 다시 돌 때 남은 기회를 10분마다 이어서 쓰지 않게 한다.
 * 어떤 이유든 기한(docWaitDeadline)보다 늦지 않다. 기한에는 정기 작업이 원본을 지운다
 */
export function nextDocTryAt(input: {
  reason: BusinessDocWaitReason;
  uploadedAt: Date;
  attempts: number;
  now: Date;
}): Date {
  const { reason, uploadedAt, attempts, now } = input;
  const deadline = docWaitDeadline(uploadedAt);
  const next = () => {
    if (reason === 'reviewing') return addMinutes(uploadedAt, BUSINESS_DOC_REVIEW_WAIT_MINUTES);
    if (reason === 'ai_limit') return startOfNextKstMonth(now);
    const times = BUSINESS_DOC_WAIT_RETRY_HOURS.slice(attempts).map((h) => addHours(uploadedAt, h));
    return times.find((time) => time > now) ?? deadline;
  };
  return new Date(Math.min(next().getTime(), deadline.getTime()));
}

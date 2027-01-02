// 원장님에게 보내는 수수료 등급 알림의 날짜와 문구 (X-210, S-506, #1203). 계산만 한다(DB 없음).
// 운영자가 등급을 주거나 바꾸거나 끝냈을 때의 문구(gradeChangeText)도 여기에 있고, 보내는 것은 alerts.ts의 notifyFeeGradeChanged다(A-118, #1204).

import type { FeeGrade } from '@/db/schema/fee-grades';
import { addHours, kstToUtc, utcToKst } from '@/lib/time';
import { isFeeLaunched, PLATFORM_FEE_LAUNCH_DATE, standardFeeRangeLabel } from '@/server/policy';

const DAY_HOURS = 24;

/**
 * 파트너가 된 날(런칭 전에 된 샵은 런칭일)부터 며칠 안에 알리는지. 알림함이 90일 지난 알림을 지우면(NOTIFICATION_INBOX_DAYS)
 * 한 번만 보내는 기록(dedupe_key)도 사라져서, 기한 없이 보내면 90일 뒤에 다시 가기 때문이다. 그보다 짧아야 한다
 */
export const PARTNER_NOTICE_DAYS = 30;

/** 끝나는 날(마지막 날)의 며칠 전에 알리는지(S-506) */
export const ENDING_NOTICE_DAYS = 7;

/** 런칭일 0시(한국 시간) */
export function launchStartsAt(launchDate: string): Date {
  const [year, month, day] = launchDate.split('-').map(Number);
  return kstToUtc({ year, month, day, hour: 0, minute: 0 });
}

/** 파트너 알림을 보낼 기록: 이 시각 뒤에 만든 것. 런칭하고 PARTNER_NOTICE_DAYS 안이면 런칭 전에 만든 것도 모두(null) */
export function partnerNoticeCreatedAfter(now: Date, launchDate: string): Date | null {
  const since = addHours(now, -PARTNER_NOTICE_DAYS * DAY_HOURS);
  return launchStartsAt(launchDate) > since ? null : since;
}

/**
 * 끝나는 알림을 보낼 등급: 끝나는 때(ends_at, 마지막 날의 다음 날 0시)가 이 시각까지인 것.
 * 마지막 날의 7일 전 날 0시부터 보낸다(예: 1월 31일에 끝나면 1월 24일 오후 1시 작업이 보낸다)
 */
export function endingNoticeEndsBy(now: Date): Date {
  return addHours(now, (ENDING_NOTICE_DAYS + 1) * DAY_HOURS);
}

/** 같은 등급 기록에는 한 번만 보낸다(알림의 dedupe_key) */
export const partnerNoticeKey = (gradeId: string) => `fee_grade.partner:${gradeId}`;
export const endingNoticeKey = (gradeId: string) => `fee_grade.ending:${gradeId}`;

type NoticeText = { title: string; body: string; url: string };

/** 등급과 혜택은 내 계정에 보여 준다(S-506, #1205) */
export const FEE_GRADE_NOTICE_URL = '/owner/account';

export const PARTNER_NOTICE_TEXT: NoticeText = {
  title: '파트너가 됐어요',
  body: '플랫폼 수수료를 계속 받지 않아요. 결제 수수료는 따로 있어요.',
  url: FEE_GRADE_NOTICE_URL,
};

/** 예: "우수 혜택이 1월 31일에 끝나요". endsAt은 마지막 날의 다음 날 0시라 하루 전 날짜를 적는다 */
export function endingNoticeText(endsAt: Date): NoticeText {
  const { month, day } = utcToKst(addHours(endsAt, -DAY_HOURS));
  return {
    title: `우수 혜택이 ${month}월 ${day}일에 끝나요`,
    body: `그 뒤 확정되는 예약부터 플랫폼 수수료가 할인율에 따라 ${standardFeeRangeLabel()}예요. 이미 확정된 예약은 그대로예요.`,
    url: FEE_GRADE_NOTICE_URL,
  };
}

/** 운영자가 바꾼 등급. endsAt은 새로 준 우수가 끝나는 때(마지막 날의 다음 날 0시)이고, 나머지는 null */
export type FeeGradeChange = { before: FeeGrade; after: FeeGrade; endsAt: Date | null };

/** 마지막 날. 올해가 아니면 연도도 적는다. 예: "1월 31일", "2028년 1월 31일" */
function lastDayLabel(endsAt: Date, now: Date): string {
  const { year, month, day } = utcToKst(addHours(endsAt, -DAY_HOURS));
  const date = `${month}월 ${day}일`;
  return year === utcToKst(now).year ? date : `${year}년 ${date}`;
}

/**
 * 운영자가 등급을 주거나 바꾸거나 끝냈을 때(A-118) 원장님에게 보일 제목과 문장. 끝낸 사유와 문의 안내는 alerts.ts가 붙인다.
 * 런칭 전에는 등급과 상관없이 플랫폼 수수료가 없어서, 끝낸 뒤의 수수료를 '정식 출시 뒤'부터라고 알린다
 */
export function gradeChangeText(
  { before, after, endsAt }: FeeGradeChange,
  { now, launchDate = PLATFORM_FEE_LAUNCH_DATE }: { now: Date; launchDate?: string | null },
): { title: string; sentences: string[] } {
  if (after === 'standard') {
    const from = isFeeLaunched(now, launchDate)
      ? '지금부터 확정되는 예약은'
      : '정식 출시 뒤 확정되는 예약부터';
    return {
      title: before === 'partner' ? '파트너가 끝났어요' : '우수 혜택이 끝났어요',
      sentences: [
        `${from} 플랫폼 수수료가 할인율에 따라 ${standardFeeRangeLabel()}예요`,
        '이미 확정된 예약은 그대로예요',
      ],
    };
  }
  const paymentFee = '결제 수수료는 따로 있어요';
  if (endsAt === null) {
    return {
      title: PARTNER_NOTICE_TEXT.title,
      sentences: ['플랫폼 수수료를 계속 받지 않아요', paymentFee],
    };
  }
  const lastDay = lastDayLabel(endsAt, now);
  return {
    title:
      before === 'excellent' ? '우수 혜택이 끝나는 날이 바뀌었어요' : '우수 혜택을 받게 됐어요',
    sentences: [`${lastDay}까지 플랫폼 수수료를 받지 않아요`, paymentFee],
  };
}

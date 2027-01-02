// 예약 작업 화면(#373 ⑥)의 이름표와 표시 모양. 화면 코드에서만 쓴다.

import { CRON_JOBS, type CronJob } from '@/db/schema';
import { isFailedStep } from '@/server/cron/failed-step';
import { isPaused } from '@/server/cron/paused';
import type {
  BusinessDocWaitsRunSummary,
  ConditionAlertsRunSummary,
  PaymentsSweepSummary,
  RemindersSummary,
  SettlementBatchSummary,
  SlotDigestRunSummary,
  WeeklySuggestRunSummary,
} from '@/server/cron/summaries';
import { CRON_STALE_MINUTES } from '@/server/policy/cron';
import { INQUIRY_KEEP_YEARS } from '@/server/policy/inquiries';

import type { CronJobState, CronRunOutcome } from './status';

export const JOBS_PATH = '/admin/jobs';

export const CRON_JOB_LABELS: Record<CronJob, string> = {
  'payments-sweep': '결제 정리',
  reminders: '리마인드',
  'settlement-batch': '정산 묶기',
  'slot-digest': '새 매물 알림',
  'weekly-suggest': '주간 매물 권유',
  'condition-alerts': '조건 알림',
  'business-doc-waits': '등록증 다시 가리기',
};

/** 언제 도는지(src/db/cron/*.sql, 한국 시간) */
export const CRON_JOB_SCHEDULES: Record<CronJob, string> = {
  'payments-sweep': '10분마다',
  reminders: '5분마다',
  'settlement-batch': '매일 0시 30분',
  'slot-digest': '매일 오후 1시',
  'weekly-suggest': '매주 월요일 오전 10시',
  'condition-alerts': '5분마다',
  'business-doc-waits': '10분마다',
};

export const CRON_STATE_LABELS: Record<CronJobState, string> = {
  ok: '정상',
  failing: '실패 중',
  stale: '늦음',
  no_record: '기록 없음',
};

export const CRON_OUTCOME_LABELS: Record<CronRunOutcome, string> = {
  ok: '성공',
  failed: '실패',
  running: '도는 중',
  stopped: '중간에 멈춤',
};

/** 늦음 기준 안내. 예: "30분", "26시간" */
export function staleLimitLabel(job: CronJob): string {
  const minutes = CRON_STALE_MINUTES[job];
  return minutes % 60 === 0 ? `${minutes / 60}시간` : `${minutes}분`;
}

/** 주소 값의 작업. 모르는 값이면 null */
export function toCronJob(value: string | undefined): CronJob | null {
  return CRON_JOBS.find((job) => job === value) ?? null;
}

/** 걸린 시간. 1초 미만은 "1초 미만" */
export function durationLabel(startedAt: Date, finishedAt: Date | null): string {
  if (!finishedAt) return '-';
  const seconds = Math.floor((finishedAt.getTime() - startedAt.getTime()) / 1000);
  if (seconds < 1) return '1초 미만';
  if (seconds < 60) return `${seconds}초`;
  return `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}

// ── 처리 개수 ──
// 작업이 돌려준 결과(src/server/cron/summaries.ts)를 값마다 한국어 이름으로 보여 준다. 0인 값은 뺀다.
// 이름표는 결과 타입의 키에 묶여 있어서 작업이 새 값을 돌려주면 이름표를 붙이기 전까지 타입 검사에서 걸린다.
// 기록은 DB에 남은 값이라 모양이 다를 수 있다: 예전 기록에 없는 값은 0으로 보고, 이름표에 없는 값은 이름 그대로 붙이고,
// 개수가 아닌 값이 있으면 기록 전체를 글자 그대로 보여 준다(화면이 깨지지 않게).
// 여러 일을 묶은 작업에서 하지 못한 일(failed-step.ts)은 개수 대신 "하지 못함"으로 보여 주고, 이유는 '실패 이유' 칸에 일 이름과 같이 쓴다

/** 처리 개수의 한 칸. failed: 작업 안에서 실패한 개수라 빨간색으로 보여 준다 */
export type SummaryPart = { text: string; failed: boolean };
/** 처리 개수의 한 줄: 작업 안의 일 하나(예: 주문, 리마인드). 일이 하나뿐이면 title이 없다 */
export type SummaryLine = { title: string | null; parts: SummaryPart[] };
/** 처리 개수 칸: 기록 없음(실패·도는 중) / 처리할 것 없음 / 줄 / 모양을 모르는 기록(글자 그대로) */
export type SummaryView =
  | { kind: 'none' }
  | { kind: 'idle' }
  | { kind: 'lines'; lines: SummaryLine[] }
  | { kind: 'raw'; text: string };

type CountLabel = { label: string; unit: string; failed: boolean };
type CountLabels<T> = { [K in keyof T]-?: CountLabel };
type Groups<T> = {
  [K in keyof T]-?: { title: string; read: (value: unknown) => SummaryPart[] | null };
};

const count = (label: string, unit: string): CountLabel => ({ label, unit, failed: false });
const failure = (label: string, unit: string): CountLabel => ({ label, unit, failed: true });

function part({ label, unit, failed }: CountLabel, n: number): SummaryPart {
  return { text: `${label} ${n.toLocaleString('ko-KR')}${unit}`, failed };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 개수 묶음 하나. handled는 따로 보여 주는 값이라 이름 그대로 붙이지 않는다. 개수 묶음이 아니면 null */
function countParts<T>(
  group: unknown,
  labels: CountLabels<T>,
  handled: string[] = [],
): SummaryPart[] | null {
  if (!isRecord(group)) return null;
  const parts: SummaryPart[] = [];
  const entries = Object.entries(labels) as [string, CountLabel][];
  for (const [key, label] of entries) {
    const n = group[key];
    if (n === undefined || n === null) continue;
    if (typeof n !== 'number') return null;
    if (n > 0) parts.push(part(label, n));
  }
  for (const [key, value] of Object.entries(group)) {
    if (key in labels || handled.includes(key) || value === 0 || value === null) continue;
    parts.push({ text: `${key} ${JSON.stringify(value)}`, failed: false });
  }
  return parts;
}

/** 개수 하나(묶음이 아닌 값) */
function singleCount(value: unknown, label: CountLabel): SummaryPart[] | null {
  if (typeof value !== 'number') return null;
  return value > 0 ? [part(label, value)] : [];
}

/** 일마다 한 줄. 예전 기록에 없는 일은 빼고, 이름표에 없는 일은 이름 그대로 한 줄 */
function groupLines<T>(summary: unknown, groups: Groups<T>): SummaryView {
  if (!isRecord(summary)) return rawView(summary);
  const lines: SummaryLine[] = [];
  const entries = Object.entries(groups) as [string, Groups<T>[keyof T]][];
  for (const [key, { title, read }] of entries) {
    if (summary[key] === undefined) continue;
    const parts = isFailedStep(summary[key])
      ? [{ text: '하지 못함', failed: true }]
      : read(summary[key]);
    if (!parts) return rawView(summary);
    if (parts.length > 0) lines.push({ title, parts });
  }
  for (const [key, value] of Object.entries(summary)) {
    if (key in groups || value === 0 || value === null) continue;
    lines.push({ title: key, parts: [{ text: JSON.stringify(value), failed: false }] });
  }
  return lines.length > 0 ? { kind: 'lines', lines } : { kind: 'idle' };
}

function rawView(summary: unknown): SummaryView {
  return { kind: 'raw', text: JSON.stringify(summary) };
}

/** 지우기 네 가지가 같이 쓴다(CRON_CLEANUP_SECONDS). 실패가 아니라 다음 날 이어서 하는 것이다 */
const POSTPONED = count('시간이 모자라 다음 날로 미룸', '건');

const ORDER_LABELS: CountLabels<NonNullable<PaymentsSweepSummary['orders']>> = {
  checked: count('확인', '건'),
  confirmed: count('예약 확정', '건'),
  autoCancelled: count('자동 취소', '건'),
  // 손님 결제가 실패·취소로 끝난 주문이다. 작업이 실패한 것이 아니다
  failed: count('결제 실패로 끝남', '건'),
  abandoned: count('결제하지 않음', '건'),
  left: count('다음에 다시', '건'),
};

const CANCEL_LABELS: CountLabels<NonNullable<PaymentsSweepSummary['cancels']>> = {
  checked: count('확인', '건'),
  finished: count('환불 끝냄', '건'),
  cleared: count('진행 중 표시 지움', '건'),
  left: count('다음에 다시', '건'),
};

const RECONCILE_LABELS: CountLabels<NonNullable<PaymentsSweepSummary['reconcile']>> = {
  checked: count('확인', '건'),
  confirmed: count('놓친 결제로 예약 확정', '건'),
  autoCancelled: count('놓친 결제 돌려줌', '건'),
  cancelRecorded: count('놓친 취소 기록', '건'),
  review: count('금액 확인 목록에 올림', '건'),
  noOrder: count('우리 주문 없음', '건'),
  unresolved: failure('개발 담당 확인 필요', '건'),
  left: count('다음 날 다시', '건'),
  postponed: count('시간이 모자라 10분 뒤 다시', '건'),
};

const REMINDER_LABELS: CountLabels<RemindersSummary['reminders']> = {
  due: count('보낼 차례', '건'),
  failed: failure('알림함에 넣기 실패', '건'),
  left: count('다음 차례로 넘김', '건'),
  pushSent: count('푸시 보냄', '건'),
  pushFailed: failure('푸시 보내지 못함', '건'),
  pushLeft: count('푸시는 다음 차례로 넘김', '건'),
};

const MISSED_ALERT_LABELS: CountLabels<RemindersSummary['missedAlerts']> = {
  due: count('찾음', '건'),
  failed: failure('보내기 실패', '건'),
};

const PUSH_QUEUE_LABELS: CountLabels<RemindersSummary['pushQueue']> = {
  sent: count('보냄', '명'),
  failed: failure('보내지 못함', '명'),
  quiet: count('밤 시간이라 보내지 않음', '명'),
  left: count('다음 차례로 넘김', '명'),
};

const RATING_PROMPT_LABELS: CountLabels<RemindersSummary['ratingPrompts']> = {
  due: count('보낼 차례', '건'),
  failed: failure('보내기 실패', '건'),
};

const VISIT_PROMPT_LABELS: CountLabels<RemindersSummary['visitPrompts']> = {
  due: count('보낼 차례', '건'),
  failed: failure('보내기 실패', '건'),
};

const PARTNER_LABELS: CountLabels<RemindersSummary['partners']> = {
  granted: count('파트너로 기록', '곳'),
  failed: failure('기록 실패', '곳'),
};

const AUTO_VISIT_LABELS: CountLabels<RemindersSummary['autoVisits']> = {
  due: count('처리할 차례', '건'),
  recorded: count('방문 완료로 처리', '건'),
  skipped: count('그사이 바뀌어 건너뜀', '건'),
  failed: failure('처리 실패', '건'),
};

const AGREED_CANCEL_LABELS: CountLabels<RemindersSummary['agreedCancels']> = {
  expired: count('만료', '건'),
  closed: count('예약이 바뀌어 끝냄', '건'),
  failed: failure('만료 알림 실패', '건'),
};

const OPTION_REFUND_LABELS: CountLabels<RemindersSummary['optionRefunds']> = {
  due: count('답 기한 지남', '건'),
  escalated: count('운영자 확인으로 넘김', '건'),
  skipped: count('그사이 바뀌어 건너뜀', '건'),
  failed: failure('넘기기 실패', '건'),
  notifyFailed: failure('알림 실패', '건'),
};

const DIGEST_LABELS: CountLabels<Omit<SlotDigestRunSummary['digest'], 'skipped'>> = {
  customers: count('받을 수 있는 고객', '명'),
  sent: count('알림함에 넣음', '명'),
  failed: failure('넣기 실패', '명'),
  left: count('다음 차례로 넘김', '명'),
  expired: count('기간 지난 알림 지움', '개'),
};

const BUSINESS_DOC_LABELS: CountLabels<
  Extract<SlotDigestRunSummary['businessDocs'], { checked: number }>
> = {
  checked: count('확인', '개'),
  deleted: count('지움', '개'),
  failed: failure('지우기 실패', '개'),
  postponed: POSTPONED,
};

const SHOP_IMAGE_LABELS: CountLabels<
  Extract<SlotDigestRunSummary['shopImages'], { deleted: number }>
> = {
  deleted: count('지움', '개'),
  failed: failure('지우기 실패', '개'),
  postponed: POSTPONED,
};

/** 등록증과 샵·디자이너 사진 지우기가 같이 쓴다. 파일 목록을 읽지 못했으면 개수 대신 그 사실만 남아 있다 */
function readCleanup<T>(value: unknown, labels: CountLabels<T>): SummaryPart[] | null {
  return isRecord(value) && value.error === 'unavailable'
    ? [{ text: '목록을 읽지 못함(다음 날 다시)', failed: true }]
    : countParts(value, labels);
}

const CONSENT_RECHECK_LABELS: CountLabels<SlotDigestRunSummary['consentRecheck']> = {
  due: count('보낼 차례', '건'),
  sent: count('알림함에 넣음', '건'),
  failed: failure('넣기 실패', '건'),
  left: count('다음 차례로 넘김', '건'),
};

const FEE_GRADE_NOTICE_LABELS: CountLabels<SlotDigestRunSummary['feeGradeNotices']> = {
  due: count('보낼 차례', '건'),
  sent: count('알림함에 넣음', '건'),
  failed: failure('넣기 실패', '건'),
  left: count('다음 차례로 넘김', '건'),
};

const WITHDRAWAL_ERASE_LABELS: CountLabels<SlotDigestRunSummary['withdrawalErase']> = {
  erased: count('개인정보 지움', '건'),
  forgotten: count('로그인 정보 지움', '명'),
  leftoverFiles: count('전에 못 지운 파일 지움', '개'),
  failed: failure('지우기 실패', '건'),
  filesFailed: failure('파일 지우기 실패', '개'),
  forgetFailed: failure('로그인 정보 지우기 실패', '명'),
  leftoverUnread: failure('전에 못 지운 파일 목록을 읽지 못함', '번'),
  postponed: POSTPONED,
};

const INQUIRY_LABELS: CountLabels<SlotDigestRunSummary['inquiries']> = {
  unsentPhotos: count('보내지 않은 사진 지움', '장'),
  inquiries: count(`${INQUIRY_KEEP_YEARS}년 지난 문의 지움`, '건'),
  unsentPhotosFailed: failure('보내지 않은 사진 지우기 실패', '장'),
  inquiriesFailed: failure('문의 지우기 실패', '건'),
  unread: failure('목록을 읽지 못함', '번'),
  postponed: POSTPONED,
};

type SettlementDone = Extract<SettlementBatchSummary, { status: 'done' }>;
const SETTLEMENT_LABELS: CountLabels<
  Omit<SettlementDone, 'status' | 'payoutDate' | 'catchUp' | 'lastShopId'>
> = {
  shops: count('묶은 샵', '곳'),
  items: count('거래', '건'),
  zeroPayouts: count('0원이라 지급 요청 없음', '곳'),
  skipped: count('이미 묶여 건너뜀', '곳'),
  held: count('운영자 보류로 뺀 거래', '건'),
  failed: failure('저장 실패', '곳'),
  left: count('다음 차례로 넘김', '곳'),
};

const PAYMENTS_SWEEP_GROUPS: Groups<PaymentsSweepSummary> = {
  paused: {
    title: '서비스 점검',
    read: (value) =>
      value === true ? [{ text: '주문·취소 정리를 쉬었어요', failed: false }] : null,
  },
  orders: { title: '주문', read: (value) => countParts(value, ORDER_LABELS) },
  cancels: { title: '진행 중 취소·무효', read: (value) => countParts(value, CANCEL_LABELS) },
  windowHolds: {
    title: '시간대 칸',
    read: (value) => singleCount(value, count('결제 없이 끝나 닫음', '개')),
  },
  reconcile: {
    title: '포트원과 맞춰 보기',
    read: (value) => countParts(value, RECONCILE_LABELS),
  },
};

/** 리마인드·새 매물 알림·주간 매물 권유 작업이 같이 쓴다 */
const PUSH_QUEUE_GROUP = {
  title: '여러 사람에게 보내는 푸시',
  read: (value: unknown) => countParts(value, PUSH_QUEUE_LABELS),
};

const REMINDERS_GROUPS: Groups<RemindersSummary> = {
  reminders: { title: '리마인드', read: (value) => countParts(value, REMINDER_LABELS) },
  agreedCancels: {
    title: '합의 후 취소 요청',
    read: (value) => countParts(value, AGREED_CANCEL_LABELS),
  },
  optionRefunds: {
    title: '옵션 환불 신청',
    read: (value) => countParts(value, OPTION_REFUND_LABELS),
  },
  missedAlerts: {
    title: '빠진 예약 알림',
    read: (value) => countParts(value, MISSED_ALERT_LABELS),
  },
  pushQueue: PUSH_QUEUE_GROUP,
  ratingPrompts: { title: '별점 묻기', read: (value) => countParts(value, RATING_PROMPT_LABELS) },
  visitPrompts: {
    title: '방문 처리 알림',
    read: (value) => countParts(value, VISIT_PROMPT_LABELS),
  },
  autoVisits: { title: '방문 자동 처리', read: (value) => countParts(value, AUTO_VISIT_LABELS) },
  partners: { title: '수수료 등급', read: (value) => countParts(value, PARTNER_LABELS) },
};

const SLOT_DIGEST_GROUPS: Groups<SlotDigestRunSummary> = {
  digest: {
    title: '새 매물 알림',
    read: (value) => {
      const parts = countParts(value, DIGEST_LABELS, ['skipped']);
      if (!parts || !isRecord(value) || value.skipped !== 'quiet_hours') return parts;
      return [{ text: '밤 시간이라 보내지 않음', failed: false }, ...parts];
    },
  },
  businessDocs: {
    title: '사업자등록증',
    read: (value) => readCleanup(value, BUSINESS_DOC_LABELS),
  },
  consentRecheck: {
    title: '동의 2년 확인 알림',
    read: (value) => countParts(value, CONSENT_RECHECK_LABELS),
  },
  feeGradeNotices: {
    title: '수수료 등급 알림',
    read: (value) => countParts(value, FEE_GRADE_NOTICE_LABELS),
  },
  pushQueue: PUSH_QUEUE_GROUP,
  withdrawalErase: {
    title: '탈퇴 30일 지우기',
    read: (value) => countParts(value, WITHDRAWAL_ERASE_LABELS),
  },
  inquiries: { title: '문의 정리', read: (value) => countParts(value, INQUIRY_LABELS) },
  shopImages: {
    title: '안 쓰는 샵·디자이너 사진',
    read: (value) => readCleanup(value, SHOP_IMAGE_LABELS),
  },
};

const WEEKLY_SUGGEST_LABELS: CountLabels<Omit<WeeklySuggestRunSummary['suggest'], 'lastShopId'>> = {
  shops: count('받을 수 있는 샵', '곳'),
  sent: count('알림함에 넣음', '곳'),
  // 이번 주 매물을 이미 올렸거나 권할 날짜가 없는 샵이다. 작업이 실패한 것이 아니다
  nothingToSuggest: count('권할 날짜 없음', '곳'),
  failed: failure('넣기 실패', '곳'),
  left: count('다음 차례로 넘김', '곳'),
};

const WEEKLY_SUGGEST_GROUPS: Groups<WeeklySuggestRunSummary> = {
  suggest: {
    title: '주간 매물 권유',
    // 마지막으로 본 샵(lastShopId)은 다음 차례가 이어서 하려고 적는 값이라 보여 주지 않는다
    read: (value) => countParts(value, WEEKLY_SUGGEST_LABELS, ['lastShopId']),
  },
  pushQueue: PUSH_QUEUE_GROUP,
};

/** 개수 한 줄(일이 하나뿐인 작업) */
function singleLineView<T>(summary: unknown, labels: CountLabels<T>): SummaryView {
  const parts = countParts(summary, labels);
  if (!parts) return rawView(summary);
  return parts.length > 0 ? { kind: 'lines', lines: [{ title: null, parts }] } : { kind: 'idle' };
}

const CONDITION_ALERT_LABELS: CountLabels<ConditionAlertsRunSummary> = {
  items: count('본 매물', '개'),
  customers: count('받을 수 있는 손님', '명'),
  sent: count('바로 보냄', '건'),
  morning: count('아침 모음 보냄', '건'),
  failed: failure('보내기 실패', '건'),
};

const BUSINESS_DOC_WAIT_LABELS: CountLabels<BusinessDocWaitsRunSummary> = {
  tried: count('다시 확인', '개'),
  finished: count('확인 끝', '개'),
  waiting: count('더 기다림', '개'),
  // 가리지 못해 파일을 지우고 원장님에게 다시 발급해 달라고 알린 것이다. 작업이 실패한 것이 아니다
  gaveUp: count('다시 받아야 함', '개'),
  dropped: count('안 쓰는 파일 지움', '개'),
  failed: failure('처리 실패', '건'),
};

/** 지급일 "2026-11-26" → "11월 26일". 모양이 다르면 그대로 */
function payoutDateLabel(value: unknown): string {
  const text = String(value);
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(text);
  return match ? `${Number(match[1])}월 ${Number(match[2])}일` : text;
}

function settlementView(summary: unknown): SummaryView {
  if (!isRecord(summary)) return rawView(summary);
  const only = (text: string): SummaryView => ({
    kind: 'lines',
    lines: [{ title: null, parts: [{ text, failed: false }] }],
  });
  if (summary.status === 'not_payout_day') return only('지급일이 아니에요');
  const date = payoutDateLabel(summary.payoutDate);
  if (summary.status === 'payment_fee_rate_missing') {
    return only(`${date} 지급일이지만 결제 수수료율이 정해지지 않아 묶지 않았어요`);
  }
  if (summary.status !== 'done') return rawView(summary);
  // 마지막으로 본 샵(lastShopId)은 다음 차례가 이어서 묶으려고 적는 값이라 보여 주지 않는다
  const handled = ['status', 'payoutDate', 'catchUp', 'lastShopId'];
  const parts = countParts(summary, SETTLEMENT_LABELS, handled);
  if (!parts) return rawView(summary);
  const title = `${date} 지급일${summary.catchUp === true ? '(따라잡기)' : ''}`;
  return {
    kind: 'lines',
    lines: [
      { title, parts: parts.length > 0 ? parts : [{ text: '묶을 거래 없음', failed: false }] },
    ],
  };
}

/** 여러 일을 묶은 작업의 일 이름 */
const STEP_TITLES: Partial<Record<CronJob, Record<string, { title: string }>>> = {
  'payments-sweep': PAYMENTS_SWEEP_GROUPS,
  reminders: REMINDERS_GROUPS,
  'slot-digest': SLOT_DIGEST_GROUPS,
  'weekly-suggest': WEEKLY_SUGGEST_GROUPS,
};

/** 실패 이유 칸의 줄. 일부만 하지 못한 실행이면 일마다 이름을 붙이고, 아니면 기록된 이유 그대로다. 실패가 아니면 빈 배열 */
export function failureReasons(
  job: CronJob,
  run: { summary: unknown; error: string | null },
): string[] {
  const steps = isRecord(run.summary) ? Object.entries(run.summary) : [];
  const reasons = steps.flatMap(([key, value]) =>
    isFailedStep(value) ? [`${STEP_TITLES[job]?.[key]?.title ?? key}: ${value.stepError}`] : [],
  );
  if (reasons.length > 0) return reasons;
  return run.error ? [run.error] : [];
}

/** 처리 개수 칸. 실패했거나 도는 중이라 결과가 없으면 none */
export function summaryView(job: CronJob, summary: unknown): SummaryView {
  if (summary === null || summary === undefined) return { kind: 'none' };
  if (isPaused(summary)) {
    const parts = [{ text: '서비스 점검 중이라 쉬었어요', failed: false }];
    return { kind: 'lines', lines: [{ title: null, parts }] };
  }
  switch (job) {
    case 'payments-sweep':
      return groupLines(summary, PAYMENTS_SWEEP_GROUPS);
    case 'reminders':
      return groupLines(summary, REMINDERS_GROUPS);
    case 'settlement-batch':
      return settlementView(summary);
    case 'slot-digest':
      return groupLines(summary, SLOT_DIGEST_GROUPS);
    case 'weekly-suggest':
      // 일을 나누기 전 기록(12/27까지)은 개수가 바로 들어 있다
      return isRecord(summary) && !('suggest' in summary)
        ? singleLineView(summary, WEEKLY_SUGGEST_LABELS)
        : groupLines(summary, WEEKLY_SUGGEST_GROUPS);
    case 'condition-alerts':
      return singleLineView(summary, CONDITION_ALERT_LABELS);
    case 'business-doc-waits':
      return singleLineView(summary, BUSINESS_DOC_WAIT_LABELS);
  }
}

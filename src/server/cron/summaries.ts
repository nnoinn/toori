// 예약 작업 7개가 실행 기록(cron_runs.summary)에 남기는 처리 개수의 모양(타입만). #373 ⑥
// 작업 주소(src/app/api/cron/*/route.ts)가 이 타입으로 결과를 돌려주고, 운영자 예약 작업 화면(src/app/admin/jobs/format.ts)이 값마다 이름을 붙인다.
// 전체 점검(A-117) 중에 쉰 실행은 모두 CronPaused(paused.ts)다.
// 여러 일을 묶은 작업(결제 정리·리마인드·새 매물 알림·주간 매물 권유)이 일부만 실패하면 그 일 자리에는 처리 개수 대신 FailedStep(failed-step.ts)이 남는다.
// 작업 결과에 값을 더하면 여기를 고치고, 화면 이름표도 더한다(빠뜨리면 타입 검사에서 걸린다)

import type { WithdrawalEraseSummary } from '@/server/accounts/withdrawal-erase';
import type { PartnerGrantSummary } from '@/server/fee-grades';
import type { InquiryCleanup } from '@/server/inquiries/cleanup';
import type {
  ConditionAlertSummary,
  ConsentRecheckSummary,
  DigestSummary,
  FeeGradeNoticeSummary,
  MissedAlertSummary,
  RatingPromptSummary,
  PushQueueSummary,
  ReminderSummary,
  WeeklySuggestSummary,
} from '@/server/notifications';
import type { ReconcileSummary, SweepSummary } from '@/server/payments';
import type { AgreedCancelSweepSummary, OptionRefundEscalationSummary } from '@/server/refunds';
import type { CancelSweepSummary } from '@/server/refunds/sweep-cancels';
import type { SettlementBatchResult } from '@/server/settlements/batch';
import type { DocWaitRunSummary } from '@/server/shops/business-doc-wait-run';
import type { BusinessDocCleanup } from '@/server/storage/business-doc-cleanup';
import type { ShopImageCleanup } from '@/server/storage/shop-image-cleanup';
import type { AutoVisitSummary, VisitPromptSummary } from '@/server/visits';

/** 결제 정리(10분마다): 진행 중으로 남은 취소·무효, 오래된 주문, 결제 없이 끝난 시간대 칸, 포트원 결제 목록 맞춰 보기(하루 한 번) 순서로 한다 */
export type PaymentsSweepSummary = {
  /** '결제만 멈춤'(A-117) 중이라 포트원을 부르는 일을 쉬었으면 true이고, 이때 orders·cancels·reconcile은 없다 */
  paused?: true;
  orders?: SweepSummary;
  cancels?: CancelSweepSummary;
  windowHolds: number;
  /** 포트원 결제 목록과 우리 주문 맞춰 보기(#1088). 새벽 4시가 지나고 하루 한 번만 해서, 하지 않은 실행에는 없다 */
  reconcile?: ReconcileSummary;
};

/** 리마인드(5분마다): 합의 후 취소 요청 정리, 옵션 환불 신청 넘기기, 방문 자동 처리, 빠진 예약 알림, 예약 리마인드, 별점 묻기, 방문 처리 알림, 파트너 기록, 푸시 이어서 보내기 순서로 한다 */
export type RemindersSummary = {
  reminders: ReminderSummary;
  agreedCancels: AgreedCancelSweepSummary;
  /** 원장님이 24시간 안에 답하지 않은 옵션 환불 신청을 운영자 확인으로 넘기기(S-111 ③, #825) */
  optionRefunds: OptionRefundEscalationSummary;
  /** 이용 만족도 별점 묻기(C-508, #691) */
  ratingPrompts: RatingPromptSummary;
  /** 서비스가 끝난 예약의 원장님에게 방문 처리 알림(S-405 ②, #829) */
  visitPrompts: VisitPromptSummary;
  /** 시작 24시간 뒤에도 처리하지 않은 예약을 방문 완료로 자동 처리(S-405 ②, #829) */
  autoVisits: AutoVisitSummary;
  /** 저장은 됐는데 보내지 못한 예약 확정·취소 알림 보내기(#1023 서-13) */
  missedAlerts: MissedAlertSummary;
  /** 첫 매물이 게시된 샵을 파트너로 기록하기(X-210, #1203) */
  partners: PartnerGrantSummary;
  /** 여러 사람에게 보내는 알림 중 차례를 기다리는 푸시 이어서 보내기(#1023 서-18) */
  pushQueue: PushQueueSummary;
};

/** 새 매물 알림(매일 오후 1시): 사업자등록증 정리, 탈퇴 30일 뒤 지우기, 문의 정리, 쓰이지 않는 샵·디자이너 사진 지우기, 새 매물 알림, 동의 2년 확인, 수수료 등급 알림, 푸시 보내기 순서로 한다 */
export type SlotDigestRunSummary = {
  digest: DigestSummary;
  businessDocs: BusinessDocCleanup;
  consentRecheck: ConsentRecheckSummary;
  withdrawalErase: WithdrawalEraseSummary;
  /** 보내지 않은 문의 사진과 3년 지난 문의 지우기(A-116, #703) */
  inquiries: InquiryCleanup;
  /** 파트너가 됐을 때와 우수가 끝나기 7일 전 알림(X-210, #1203) */
  feeGradeNotices: FeeGradeNoticeSummary;
  /** 쓰이지 않는 샵·디자이너 사진 지우기(AUTH-37) */
  shopImages: ShopImageCleanup;
  /** 새 매물 알림·동의 확인처럼 여러 사람에게 보내는 알림의 푸시 보내기(#1023 서-18) */
  pushQueue: PushQueueSummary;
};

/** 정산 묶기(매일 0시 30분)는 묶기 결과 그대로 */
export type SettlementBatchSummary = SettlementBatchResult;

/** 주간 매물 권유(매주 월요일 오전 10시, S-411): 권유를 알림함에 넣기, 푸시 보내기 순서로 한다 */
export type WeeklySuggestRunSummary = {
  suggest: WeeklySuggestSummary;
  pushQueue: PushQueueSummary;
};

/** 조건 알림(5분마다, C-604)은 보내기 결과 그대로 */
export type ConditionAlertsRunSummary = ConditionAlertSummary;

/** 등록증 다시 가리기(10분마다, A-115 '가리기 대기')는 실행 결과 그대로 */
export type BusinessDocWaitsRunSummary = DocWaitRunSummary;

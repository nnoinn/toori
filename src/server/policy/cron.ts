// 예약 작업 상태(#373 ⑥, #433, 11/16) 정책 값. 화면과 서버가 같이 쓴다.

import type { CronJob } from '@/db/schema/logs';

/**
 * 마지막 성공이 이보다 오래되면 운영자 화면에 경고한다(분). 주기의 서너 배쯤이고, 하루 한 번 도는 작업은 26시간이다.
 * 작업이 아예 불리지 않은 경우(등록 빠뜨림, 주소 오류)도 여기서 잡힌다
 * 투리 밖의 Healthchecks.io도 같은 기준으로 메일을 보낸다(OPS-45). 바꾸거나 작업을 더하면 Healthchecks.io의 등록과 기술 가이드 8장 '예약 작업 지켜보기' 표도 고친다
 */
export const CRON_STALE_MINUTES: Record<CronJob, number> = {
  'payments-sweep': 30,
  reminders: 15,
  'settlement-batch': 26 * 60,
  'slot-digest': 26 * 60,
  // 일주일에 한 번(월요일 오전 10시)이라 8일
  'weekly-suggest': 8 * 24 * 60,
  // 리마인드처럼 5분마다(#750)
  'condition-alerts': 15,
  // 결제 정리처럼 10분마다(#907)
  'business-doc-waits': 30,
};

/** 예약 작업이 끝났다는 신호(OPS-45)를 기다리는 시간. 넘으면 신호만 포기한다. 작업 시간(60초)에 걸리지 않게 짧게 둔다 */
export const CRON_HEARTBEAT_TIMEOUT_MS = 3000;

/** 이만큼 이어서 실패하면 경고한다 */
export const CRON_FAILURE_ALERT_COUNT = 3;

/** 시작하고 이만큼 지나도 끝나지 않은 실행은 중간에 멈춘 것(실패)으로 본다(분). 작업 주소는 최대 60초, 등록증 다시 가리기는 300초까지 돈다 */
export const CRON_RUN_TIMEOUT_MINUTES = 10;

/**
 * 여러 일을 묶은 작업(결제 정리·리마인드·새 매물 알림)이 일 하나를 기다리는 시간(초). 지나면 그 일이 끝나기 전에 다음 일도 시작한다.
 * 일이 여덟 개여도 마지막 일이 42초에 시작해서 CRON_STEPS_END_SECONDS 전에 일할 시간이 남게 정했다(#1023 서-8·서-13·서-18)
 */
export const CRON_STEP_WAIT_SECONDS = 6;

/** 묶은 일을 모두 기다리는 시간(초). 지나면 끝나지 않은 일을 실패로 남기고 끝낸다. 작업 시간(60초)이 다 돼서 기록 없이 끊기지 않게 짧게 둔다 */
export const CRON_STEPS_END_SECONDS = 50;

/** 하루 한 번 작업이 지우기에 쓰는 시간(초). 지나면 남은 것은 다음 날 지운다. 뒤에 하는 새 매물 알림의 시간을 남긴다(#1023 서-9) */
export const CRON_CLEANUP_SECONDS = 25;

/**
 * 하루 한 번 작업이 시작하고 이만큼(초) 지나면 알림을 더 넣거나 보내지 않는다(#1023 서-18). CRON_STEPS_END_SECONDS 전에 하던 묶음을 끝낼 시간을 남긴다.
 * 남은 것은 5분마다 도는 리마인드 작업이 같은 날 안에 이어서 한다
 */
export const DIGEST_CRON_SECONDS = 35;

/** 주간 매물 권유 작업도 시작하고 이만큼(초) 지나면 멈춘다(#1023 서-18). 남은 샵은 5분마다 도는 리마인드 작업이 같은 주 안에 이어서 한다 */
export const WEEKLY_SUGGEST_CRON_SECONDS = 35;

/** 주간 매물 권유 작업이 월요일에 도는 시각(한국 시간, 시). 예약(src/db/cron/weekly-suggest.sql)과 같아야 한다. 그날 돌지 않았는지 볼 때 쓴다(NOTI-30) */
export const WEEKLY_SUGGEST_HOUR = 10;

/**
 * 리마인드 작업이 시작하고 이만큼(초) 지나면 예약 리마인드를 더 넣거나 보내지 않는다(#1023 서-18). 때가 지나면 소용없는 알림이라
 * 다른 푸시(PUSH_QUEUE_CRON_SECONDS)보다 오래 보낸다. CRON_STEPS_END_SECONDS 전에 하던 묶음(푸시 하나에 길어도 5초)을 끝낼 시간을 남긴다
 */
export const REMINDER_CRON_SECONDS = 40;

/**
 * 정산 묶기가 시작하고 이만큼(초) 지나면 다음 샵을 시작하지 않는다(#1023 서-20). 남은 샵은 5분마다 도는 리마인드 작업이 이어서 묶는다.
 * 뒤에 다른 일이 없어서 길게 두고, 작업 시간(60초) 전에 하던 샵 하나를 끝낼 시간을 남긴다
 */
export const SETTLEMENT_CRON_SECONDS = 45;

/** 실행 기록 보관 일수. 각 작업이 끝날 때 자기 기록 중 이보다 오래된 것을 지운다 */
export const CRON_RUN_KEEP_DAYS = 30;

/**
 * 포트원 결제 목록과 우리 주문을 맞춰 보는 시각(한국 시간, 시). 이 시각이 지나고 처음 도는 결제 정리 작업이 하루 한 번 한다(#1088 12/25 nnoinn).
 * 하지 못했으면 10분 뒤 다음 실행이 다시 한다
 */
export const PAYMENT_RECONCILE_HOUR = 4;

/** 맞춰 볼 결제의 기간(일). 하루를 통째로 못 해도 다음 날 잡히게 하루보다 길게 둔다 */
export const PAYMENT_RECONCILE_DAYS = 3;

/** 맞춰 보기에 쓰는 시간(초). 지나면 남은 것은 10분 뒤 다음 실행이 한다. 결제 정리의 마지막 일이라 CRON_STEPS_END_SECONDS 전에 끝나게 둔다 */
export const PAYMENT_RECONCILE_SECONDS = 20;

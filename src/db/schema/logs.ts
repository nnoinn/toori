// 기록 테이블 (docs/schema-v1.md 4장 location_use_logs, cron_runs).
// 위치정보법: 위치정보 이용 사실 확인자료를 자동으로 기록하고 6개월 이상 보관한다. 좌표는 저장하지 않는다.

import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { owners, profiles } from './accounts';
import { createdAt, inValues, timestamptz } from './types';

/** 위치를 쓴 목적: 내 주변 매물 / 지도 */
export const LOCATION_USE_PURPOSES = ['nearby_search', 'map'] as const;
export type LocationUsePurpose = (typeof LOCATION_USE_PURPOSES)[number];

/** 위치정보 이용 기록. "언제, 누가, 무엇에 위치를 썼는지"만 남긴다(logLocationUse, #47) */
export const locationUseLogs = pgTable(
  'location_use_logs',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 로그인하지 않았으면 비운다
    userId: uuid().references(() => profiles.id),
    purpose: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('location_use_logs_purpose_check', inValues(t.purpose, LOCATION_USE_PURPOSES)),
    // 6개월 지난 기록 정리용
    index('location_use_logs_created_at_idx').on(t.createdAt),
  ],
).enableRLS();

/**
 * 예약 작업(src/db/cron/*.sql, 주소 src/app/api/cron/*): 결제 정리 / 리마인드 / 정산 묶기 / 새 매물 알림 /
 * 주간 매물 권유(S-411, 매주 월요일 오전 10시, #626)
 */
export const CRON_JOBS = [
  'payments-sweep',
  'reminders',
  'settlement-batch',
  'slot-digest',
  'weekly-suggest',
  // 조건 알림(C-604): 게시 시각이 지난 미리 올린 매물을 5분마다 맞춰 보낸다(#750 12/6 nnoinn, 0032)
  'condition-alerts',
] as const;
export type CronJob = (typeof CRON_JOBS)[number];

/**
 * DB는 받지만 아직 만들지 않은 예약 작업. 등록증 다시 가리기(A-115 '가리기 대기', 10분마다, #907, 0042).
 * CRON_JOBS에 먼저 넣으면 작업을 등록할 때까지 운영자 화면 위에 '기록 없음' 경고가 계속 뜬다.
 * 작업을 만드는 PR에서 CRON_JOBS 맨 뒤로 옮기고 이 값을 지운다(제약의 이름 순서가 같아서 마이그레이션이 생기지 않는다)
 */
const UPCOMING_CRON_JOBS = ['business-doc-waits'] as const;

/**
 * 예약 작업 실행 기록 (#373 ⑥, #433). 작업 주소가 시작할 때 한 줄을 넣고 끝날 때 결과를 채운다.
 * 끝난 시각이 비어 있으면 도는 중이거나 중간에 멈춘 것이다. 운영자 화면이 마지막 성공·연속 실패를 보고 경고한다.
 * 30일이 지난 기록은 각 작업이 끝날 때 자기 기록을 지운다(리마인드가 5분마다라 하루 288줄)
 */
export const cronRuns = pgTable(
  'cron_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    job: text().notNull(),
    startedAt: timestamptz().notNull(),
    finishedAt: timestamptz(),
    // 성공 여부. 끝난 시각과 같이 채운다
    ok: boolean(),
    // 처리 개수(예: {"checked":3,"confirmed":1})
    summary: jsonb(),
    // 실패 이유: 오류 이름과 메시지만(값이 들어가는 detail은 남기지 않는다)
    error: text(),
  },
  (t) => [
    check('cron_runs_job_check', inValues(t.job, [...CRON_JOBS, ...UPCOMING_CRON_JOBS])),
    check('cron_runs_finished_check', sql`(${t.finishedAt} is null) = (${t.ok} is null)`),
    // 작업마다 최근 실행 보기, 30일 지난 기록 지우기
    index('cron_runs_job_started_at_idx').on(t.job, t.startedAt.desc()),
  ],
).enableRLS();

/** AI를 부른 목적: 메뉴판 사진 읽기(S-109) / 사업자등록증 읽기(A-115) */
export const AI_CALL_PURPOSES = ['menu_photo', 'business_doc'] as const;
export type AiCallPurpose = (typeof AI_CALL_PURPOSES)[number];

/**
 * AI 호출 기록(연결 30, #660 12/7 승인, 0034). AI API를 실제로 부를 때마다 한 줄 남긴다(다시 부르기도 따로 한 줄).
 * 키가 없거나 한도에 걸려 부르지 않은 것은 남기지 않는다. 월 한도(모든 원장님 합계)는 목적·이번 달(한국 시간) 줄 수로,
 * 원장님 한 명의 하루·한 달 한도는 그 원장님의 줄 수로 센다(정책값 src/server/policy/ai.ts).
 * 개인정보가 없어서 탈퇴 정리에서 지우지 않는다
 */
export const aiCalls = pgTable(
  'ai_calls',
  {
    id: uuid().primaryKey().defaultRandom(),
    purpose: text().$type<AiCallPurpose>().notNull(),
    // 부르게 한 원장님(메뉴판 읽기, 입점 신청)
    ownerId: uuid()
      .notNull()
      .references(() => owners.id),
    // 부른 모델
    model: text().notNull(),
    ok: boolean().notNull(),
    // 실패 코드(예: AI_UNREADABLE, AI_UNAVAILABLE). 성공이면 비어 있다
    error: text(),
    // 쓴 토큰. API 오류로 받지 못하면 0
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check('ai_calls_purpose_check', inValues(t.purpose, AI_CALL_PURPOSES)),
    // 실패면 실패 코드가 있고, 성공이면 비어 있다
    check('ai_calls_error_check', sql`${t.ok} = (${t.error} is null)`),
    check('ai_calls_tokens_check', sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0`),
    // 모든 원장님 합계 월 한도
    index('ai_calls_purpose_created_at_idx').on(t.purpose, t.createdAt),
    // 원장님 한 명의 하루·한 달 한도
    index('ai_calls_owner_id_created_at_idx').on(t.ownerId, t.createdAt),
  ],
).enableRLS();

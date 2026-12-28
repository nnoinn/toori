// AI(Claude API) 파일 읽기 정책 (연결 30, S-109 메뉴판 사진·A-115 입점 심사, 12/7 nnoinn #660).
// 비용 안전장치(기술 가이드 2장 'AI 비용 안전장치')의 숫자를 여기에만 둔다. 공통 함수 readFilesWithAi(src/server/ai/read-files.ts)가 쓴다.

import type { AiCallPurpose } from '@/db/schema/logs';

import type { ShopCategory } from './catalog';

/** 쓸 수 있는 모델. Opus는 쓰지 않는다(기술 가이드 2장) */
export const AI_MODELS = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
} as const;
export type AiModelName = keyof typeof AI_MODELS;
export type AiModel = (typeof AI_MODELS)[AiModelName];

/**
 * 운영(Production)에서 목적마다 쓸 모델. 바꾸려면 이 줄만 고친다.
 * 🟡 둘 다 Haiku 5.5로 시작하고, 시험해서 틀리면 Sonnet 5.5로 바꾼다(12/7 nnoinn, A-115)
 */
export const AI_MODEL_BY_PURPOSE: Record<AiCallPurpose, AiModel> = {
  menu_photo: AI_MODELS.haiku,
  business_doc: AI_MODELS.haiku,
};

/**
 * 운영에서 첫 결과가 걸렸을 때 한 번 더 읽을 모델(2차 확인). null이면 다시 읽지 않는다. 바꾸려면 이 줄만 고친다.
 * 등록증은 Haiku가 읽은 값 때문에 걸린 신청만 Sonnet으로 한 번 더 읽고 그 결과로 판단한다(12/15 nnoinn, A-115, #857).
 * 메뉴판은 Haiku 결과에 메뉴 줄이 없거나, 가격이 빈 줄이나 흐려서 확실하지 않은 줄이 있으면 Sonnet으로 한 번 더 읽는다(12/16 nnoinn, S-109, #869)
 */
export const AI_RECHECK_MODEL_BY_PURPOSE: Record<AiCallPurpose, AiModel | null> = {
  menu_photo: AI_MODELS.sonnet,
  business_doc: AI_MODELS.sonnet,
};

/** 운영이 아니면(미리보기·로컬·테스트) 목적과 상관없이 이 모델만 쓴다(가장 싼 모델, 기술 가이드 2장) */
export const AI_TEST_MODEL: AiModel = AI_MODELS.haiku;

/**
 * 생각하는 정도. 사진·문서에서 글자를 옮겨 적는 일이라 가장 낮게 둔다(토큰이 적게 든다).
 * 시험에서 틀리면 모델을 바꾸기 전에 이것부터 올려 본다
 */
export const AI_EFFORT = 'low' as const;

/** 한 번에 보내는 파일 수. 넘으면 부르지 않고 AI_LIMIT(#756) */
export const AI_MAX_FILES = 5;

/**
 * 답 한 번의 최대 토큰(생각 포함). 넘으면 답이 잘려서 읽지 못한 것이 된다.
 * 메뉴판은 한 장에서 메뉴를 50줄(MENU_PHOTO_LIMITS.rows)까지 받아 줄마다 100토큰쯤 잡고, 등록증은 값이 일곱 개다
 */
export const AI_MAX_TOKENS: Record<AiCallPurpose, number> = {
  menu_photo: 8000,
  business_doc: 4000,
};

/** 한 번 부를 때 기다리는 시간(밀리초). 넘으면 다시 부르기(최대 1번)로 넘어간다 */
export const AI_TIMEOUT_MS = 60_000;

/** 실패하면 다시 부르는 횟수. 저절로 여러 번 부르지 않는다(최대 1번, 기술 가이드 2장) */
export const AI_MAX_RETRIES = 1;

/**
 * 한도(12/7 nnoinn, #660). 이번 달·오늘은 한국 시간으로 센다. 넘으면 부르지 않고 AI_LIMIT.
 * - 모든 원장님 합계 한 달: 메뉴판 5,000번·등록증 10,000번(12/17 nnoinn, 2,000번에서 올림)
 * - 원장님 한 명: 메뉴판 하루 20번·한 달 100번, 등록증 한 달 50번(등록증은 하루 한도가 없다)
 * 다시 부르기와 2차 확인(AI_RECHECK_MODEL_BY_PURPOSE)도 부를 때마다 한 번으로 센다(ai_calls에 줄마다 남는다)
 */
export const AI_LIMITS: Record<
  AiCallPurpose,
  { monthTotal: number; ownerMonth: number; ownerDay: number | null }
> = {
  menu_photo: { monthTotal: 5000, ownerMonth: 100, ownerDay: 20 },
  business_doc: { monthTotal: 10000, ownerMonth: 50, ownerDay: null },
};

/**
 * AI 입점 심사(A-115)의 업종 판단. 등록증 업태·종목을 아래 차례로 본다(12/15 nnoinn, #857).
 * 1. 원장님이 고른 업종의 KEYWORDS가 하나라도 들어 있거나 NAMES와 똑같이 적힌 업태·종목이 있으면 맞는 업종.
 *    '미용업'·'종합미용업'은 두 업종 모두에 맞는다. 다른 업종의 말만 있으면 '고른 업종과 다름'(category_mismatch, 12/25 nnoinn, #1023)
 * 2. UNCLEAR만 들어 있으면 '업종 확인 필요'(category_unclear). 피부미용업, 화장·분장 미용업, 기타 미용업, 이용업처럼
 *    투리 업종일 수도 아닐 수도 있다. 속눈썹 샵이 피부·화장 미용업으로, 네일샵이 기타 미용업으로 등록하기도 해서 운영자가 본다
 * 3. 그 밖은 업종이 아님(category_not_allowed)
 * '미용'이 아니라 '미용업'으로 본다. '미용재료 도소매'처럼 미용 재료를 파는 업종이 걸리게(#801 리뷰)
 */
export const SHOP_REVIEW_CATEGORY_KEYWORDS: Record<ShopCategory, readonly string[]> = {
  hair: ['미용실', '헤어', '두발'],
  nail_lash: ['네일', '손톱', '속눈썹'],
};
export const SHOP_REVIEW_CATEGORY_NAMES: Record<ShopCategory, readonly string[]> = {
  hair: ['미용업', '일반미용업', '종합미용업'],
  nail_lash: ['미용업', '종합미용업'],
};
export const SHOP_REVIEW_CATEGORY_UNCLEAR = ['미용업', '이용업'] as const;

/**
 * 상호를 비교할 때 앞뒤에서 빼는 법인 표시(12/15 nnoinn, #857). 모양을 맞춘 뒤(NFKC, 띄어쓰기 없음) 비교하므로 '㈜'는 '(주)'와 같다.
 * 예: 등록증 '주식회사 투리뷰티'와 신청 '투리뷰티'는 같은 상호
 */
export const SHOP_REVIEW_COMPANY_MARKS = ['주식회사', '유한회사', '(주)', '(유)'] as const;

/**
 * 사업자등록증명의 주민등록번호 뒷자리 가리기(A-115, 12/16 nnoinn, #723). 모두 사진 너비·높이에 대한 비율이다.
 * - marginX·marginY: 🟡 AI가 찾은 자리보다 사방으로 더 칠하는 폭. 자리를 조금 비켜 찾아도 다 가려지게
 * - maxArea: 🟡 자리 하나가 사진의 이 넓이를 넘으면 잘못 찾은 것으로 본다(등록증을 통째로 가리지 않게)
 */
export const RESIDENT_NUMBER_MASK = { marginX: 0.03, marginY: 0.012, maxArea: 0.1 } as const;

/**
 * AI 입점 심사(A-115)의 서비스 지역. 샵의 시·군·구 코드(shops.sigungu_code)가 여기 없으면 운영자 확인으로 넘긴다.
 * 지금은 안산시(상록구 41271·단원구 41273, MVP 지역). 지역을 넓히면 이 줄만 고친다
 */
export const SHOP_REVIEW_SERVICE_AREA: readonly string[] = ['41271', '41273'];

/**
 * AI 입점 자동 승인(A-115)을 켤지. 기본은 꺼 둔다(12/10 nnoinn, #801). 꺼져 있으면 걸린 이유가 없어도 운영자 확인으로 넘긴다.
 * 출시 전에 견본 30장 넘게 Haiku로 시험해서 🟡 잘못 자동 승인 0건·걸린 이유가 맞는 비율 90% 이상이면 이 값만 true로 바꾸는 PR을 올린다
 */
export const SHOP_REVIEW_AUTO_APPROVE: boolean = false;

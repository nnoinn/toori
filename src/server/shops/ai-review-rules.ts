// AI 입점 심사(A-115, #660)의 걸린 이유 모으기와 결정. DB를 쓰지 않는다.
// 심사 흐름(ai-review.ts)이 등록증 읽기 결과와 DB에서 센 값을 넘기면, 걸린 이유 목록과 결과(자동 승인 / 운영자 확인 필요)를 만든다.

import type { ShopReviewIssue, ShopReviewResult } from '@/db/schema/shops';
import { SHOP_REVIEW_SERVICE_AREA } from '@/server/policy';

import {
  type AppliedBusinessInfo,
  type BusinessDocRead,
  compareBusinessDoc,
} from './business-doc-ai';
import type { ResidentNumberResult } from './business-doc-review';

/**
 * 걸린 이유 코드(stage3-spec A-115 '운영자 확인으로 넘기는 경우', docs/schema-v1.md shop_reviews).
 * DB는 배열인지만 보고 코드는 여기 둔다. 운영자 화면의 문구도 이 코드로 고른다
 */
export const SHOP_REVIEW_ISSUE_CODES = [
  'number_mismatch',
  'business_name_mismatch',
  'representative_mismatch',
  'opened_on_mismatch',
  'address_mismatch',
  'category_not_allowed',
  // 고른 업종(미용실, 네일·속눈썹)과 등록증의 업종이 다름(12/25 nnoinn, #1023)
  'category_mismatch',
  // 투리 업종일 수도 아닐 수도 있음(피부미용업·이용업 등). 운영자가 메뉴·샵 정보로 확인(12/15 nnoinn, #857)
  'category_unclear',
  'doc_unreadable',
  // 주민등록번호 뒷자리를 가리지 못해 등록증 파일을 지움. 다시 올려 달라고 반려한다(12/16 nnoinn, #723)
  'resident_number_not_masked',
  // 🟡 뒷자리를 가렸는지 AI로 확인하지 못함. 운영자가 등록증을 열어 본다
  'resident_number_unchecked',
  // 한도·AI 오류로 뒷자리를 아직 확인하지 못해 '가리기 대기'로 둠. 가릴 때까지 등록증을 열거나 승인하지 못한다(#907)
  'resident_number_waiting',
  'ai_failed',
  'ai_limit',
  'nts_unavailable',
  'same_business_shops',
  'owner_fault_history',
  'previously_rejected',
  'outside_service_area',
  // 🟡 AI가 읽는 사이 운영자가 먼저 승인·반려했거나 다시 신청해서 자동 승인하지 않음
  'reviewed_before_ai',
  // AI가 읽는 사이 원장님이 사업자 정보·등록증을 고쳐서 자동 승인하지 않음(AIREVIEW-14)
  'changed_while_reading',
  // 모두 맞았지만 자동 승인 설정(SHOP_REVIEW_AUTO_APPROVE)이 꺼져 있어 운영자 확인으로 넘김(12/10 nnoinn, #801)
  'auto_approve_off',
] as const;
export type ShopReviewIssueCode = (typeof SHOP_REVIEW_ISSUE_CODES)[number];

/** 심사에 쓰는 값. 등록증 읽기 결과와, 신청을 저장한 뒤 DB에서 읽고 센 값 */
export type ShopReviewFacts = {
  doc: BusinessDocRead;
  /** 등록증의 주민등록번호 뒷자리를 가린 결과. waiting은 아직 확인하지 못해 '가리기 대기'로 둔 것 */
  residentNumber: ResidentNumberResult | 'waiting';
  applied: AppliedBusinessInfo;
  /** 국세청 진위확인 결과(shops.nts_check). 비어 있으면 확인 안 함(키가 없는 개발·미리보기) */
  ntsCheck: string | null;
  /** 사업자등록번호가 같은 다른 샵 수(상태와 상관없이, 탈퇴한 샵 포함) */
  sameBusinessShopCount: number;
  /** 그 다른 샵들의 원장님 사정 취소(X-207) 건수 */
  ownerFaultCount: number;
  /** 이 샵이 반려된 횟수(운영자 작업 기록 shop.reject) */
  rejectedCount: number;
  /** 샵 시·군·구 코드와 화면에 보일 지역 이름(예: '경기 수원시 팔달구') */
  sigunguCode: string;
  region: string;
};

/**
 * 걸린 이유를 모은다. AI가 실패해도 나머지(국세청·같은 번호 샵·반려 이력·서비스 지역)는 같이 본다.
 * 차례: 등록증(칸마다 한 줄, 또는 읽지 못함·AI 실패 하나) → 주민등록번호 뒷자리 → 국세청 → 같은 번호 샵 → 원장님 사정 취소 → 반려 이력 → 서비스 지역
 */
export function collectShopReviewIssues(facts: ShopReviewFacts): ShopReviewIssue[] {
  const issues = facts.doc.ok ? compareBusinessDoc(facts.doc, facts.applied) : [facts.doc.issue];
  if (facts.residentNumber === 'failed') issues.push({ code: 'resident_number_not_masked' });
  if (facts.residentNumber === 'unchecked') issues.push({ code: 'resident_number_unchecked' });
  if (facts.residentNumber === 'waiting') issues.push({ code: 'resident_number_waiting' });
  if (facts.ntsCheck !== 'verified') issues.push({ code: 'nts_unavailable' });
  if (facts.sameBusinessShopCount > 0) {
    issues.push({ code: 'same_business_shops', count: facts.sameBusinessShopCount });
  }
  if (facts.ownerFaultCount > 0) {
    issues.push({ code: 'owner_fault_history', count: facts.ownerFaultCount });
  }
  if (facts.rejectedCount > 0) {
    issues.push({ code: 'previously_rejected', count: facts.rejectedCount });
  }
  if (!SHOP_REVIEW_SERVICE_AREA.includes(facts.sigunguCode)) {
    issues.push({ code: 'outside_service_area', applied: facts.region });
  }
  return issues;
}

/**
 * 저장할 때의 결정. current는 저장하는 순간에도 승인 대기이고 같은 신청(신청 시각이 같음)인지.
 * 걸린 이유가 없고 current이고 자동 승인이 켜져 있으면 자동 승인, 아니면 운영자 확인 필요. current가 아니면 reviewed_before_ai를,
 * 자동 승인이 꺼져 있으면(autoApprove false, 기본) auto_approve_off를 더한다
 * (DB 제약상 운영자 확인 필요에는 걸린 이유가 하나 이상 있어야 하고, 운영자가 왜 자동 승인되지 않았는지 알 수 있게)
 */
export function decideShopReview(
  issues: ShopReviewIssue[],
  current: boolean,
  autoApprove: boolean,
): { result: ShopReviewResult; issues: ShopReviewIssue[] } {
  if (!current) {
    return { result: 'needs_admin', issues: [...issues, { code: 'reviewed_before_ai' }] };
  }
  if (issues.length > 0) return { result: 'needs_admin', issues };
  if (!autoApprove) return { result: 'needs_admin', issues: [{ code: 'auto_approve_off' }] };
  return { result: 'auto_approved', issues };
}

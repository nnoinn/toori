// AI 입점 심사(A-115)의 걸린 이유 모으기와 결정. 기댓값은 stage3-spec A-115 '운영자 확인으로 넘기는 경우'와 docs/schema-v1.md shop_reviews.

import { SHOP_REVIEW_AUTO_APPROVE } from '@/server/policy';
import { describe, expect, it } from 'vitest';

import {
  collectShopReviewIssues,
  decideShopReview,
  SHOP_REVIEW_ISSUE_CODES,
  type ShopReviewFacts,
} from './ai-review-rules';

const APPLIED = {
  businessRegistrationNumber: '1234567891',
  businessName: '투리헤어',
  representativeName: '김원장',
  openedOn: '2025-03-01',
  roadAddress: '경기 안산시 단원구 고잔로 12',
  jibunAddress: '경기 안산시 단원구 고잔동 500',
  category: 'hair' as const,
};

const READ = {
  businessRegistrationNumber: '123-45-67891',
  businessName: '투리헤어',
  representativeName: '김원장',
  openedOn: '2025-03-01',
  address: '경기도 안산시 단원구 고잔로 12, 2층 (고잔동)',
  businessType: '서비스업',
  businessItem: '미용업',
};

const NOT_SEEN = { visible: false, boxes: [] };

/** 모두 맞는 신청 */
function facts(change: Partial<ShopReviewFacts> = {}): ShopReviewFacts {
  return {
    doc: {
      ok: true,
      isBusinessRegistration: true,
      readValues: READ,
      residentNumber: NOT_SEEN,
      model: 'claude-haiku-5-5',
    },
    residentNumber: 'none',
    applied: APPLIED,
    ntsCheck: 'verified',
    sameBusinessShopCount: 0,
    ownerFaultCount: 0,
    rejectedCount: 0,
    sigunguCode: '41273',
    region: '경기 안산시 단원구',
    ...change,
  };
}

describe('collectShopReviewIssues', () => {
  it('등록증·국세청·같은 번호 샵·반려 이력·서비스 지역이 모두 맞으면 걸린 이유가 없다', () => {
    expect(collectShopReviewIssues(facts())).toEqual([]);
    // 상록구도 서비스 지역이다
    expect(collectShopReviewIssues(facts({ sigunguCode: '41271' }))).toEqual([]);
  });

  it('등록증 값이 다르면 비교 결과(칸마다 한 줄)를 그대로 쓴다', () => {
    const doc = {
      ok: true as const,
      isBusinessRegistration: true,
      readValues: { ...READ, representativeName: '박원장' },
      residentNumber: NOT_SEEN,
      model: 'claude-haiku-5-5',
    };
    expect(collectShopReviewIssues(facts({ doc }))).toEqual([
      { code: 'representative_mismatch', applied: '김원장', document: '박원장' },
    ]);
  });

  it('주민등록번호 뒷자리를 가리지 못했거나 확인하지 못했으면 걸리고, 가렸으면 걸리지 않는다', () => {
    const codes = (residentNumber: ShopReviewFacts['residentNumber']) =>
      collectShopReviewIssues(facts({ residentNumber })).map((issue) => issue.code);
    expect(codes('failed')).toEqual(['resident_number_not_masked']);
    expect(codes('unchecked')).toEqual(['resident_number_unchecked']);
    // 아직 확인하지 못해 '가리기 대기'로 둔 등록증은 자동 승인하지 않는다(#907)
    expect(codes('waiting')).toEqual(['resident_number_waiting']);
    expect(codes('masked')).toEqual([]);
    expect(codes('none')).toEqual([]);
  });

  it('AI가 실패·한도·읽지 못함이면 그 이유 하나를 두고, 나머지 확인은 같이 한다', () => {
    for (const code of ['ai_failed', 'ai_limit', 'doc_unreadable']) {
      expect(
        collectShopReviewIssues(facts({ doc: { ok: false, issue: { code } }, ntsCheck: null })),
      ).toEqual([{ code }, { code: 'nts_unavailable' }]);
    }
  });

  it.each([null, 'unavailable'])('국세청 확인이 맞음이 아니면(%s) nts_unavailable', (ntsCheck) => {
    expect(collectShopReviewIssues(facts({ ntsCheck }))).toEqual([{ code: 'nts_unavailable' }]);
  });

  it('같은 사업자등록번호의 다른 샵과 그 샵들의 원장님 사정 취소는 수와 함께 한 줄씩', () => {
    expect(collectShopReviewIssues(facts({ sameBusinessShopCount: 2 }))).toEqual([
      { code: 'same_business_shops', count: 2 },
    ]);
    expect(
      collectShopReviewIssues(facts({ sameBusinessShopCount: 1, ownerFaultCount: 3 })),
    ).toEqual([
      { code: 'same_business_shops', count: 1 },
      { code: 'owner_fault_history', count: 3 },
    ]);
  });

  it('반려된 적이 있으면 반려 횟수와 함께 previously_rejected', () => {
    expect(collectShopReviewIssues(facts({ rejectedCount: 1 }))).toEqual([
      { code: 'previously_rejected', count: 1 },
    ]);
  });

  it('서비스 지역(안산시 상록구·단원구) 밖이면 샵 지역과 함께 outside_service_area', () => {
    expect(
      collectShopReviewIssues(facts({ sigunguCode: '41111', region: '경기 수원시 장안구' })),
    ).toEqual([{ code: 'outside_service_area', applied: '경기 수원시 장안구' }]);
  });

  it('여러 개 걸리면 등록증 → 국세청 → 같은 번호 샵 → 원장님 사정 취소 → 반려 이력 → 서비스 지역 차례', () => {
    const issues = collectShopReviewIssues(
      facts({
        doc: { ok: false, issue: { code: 'ai_failed' } },
        ntsCheck: 'unavailable',
        sameBusinessShopCount: 1,
        ownerFaultCount: 1,
        rejectedCount: 2,
        sigunguCode: '11680',
        region: '서울 강남구',
      }),
    );
    expect(issues.map((issue) => issue.code)).toEqual([
      'ai_failed',
      'nts_unavailable',
      'same_business_shops',
      'owner_fault_history',
      'previously_rejected',
      'outside_service_area',
    ]);
  });

  it('만드는 걸린 이유 코드는 모두 코드 목록에 있다', () => {
    const issues = collectShopReviewIssues(
      facts({
        doc: {
          ok: true,
          isBusinessRegistration: true,
          readValues: {
            businessRegistrationNumber: null,
            businessName: null,
            representativeName: null,
            openedOn: null,
            address: null,
            businessType: '음식점업',
            businessItem: null,
          },
          residentNumber: NOT_SEEN,
          model: 'claude-haiku-5-5',
        },
        ntsCheck: null,
        sameBusinessShopCount: 1,
        ownerFaultCount: 1,
        rejectedCount: 1,
        sigunguCode: '11680',
      }),
    );
    expect(issues).toHaveLength(11);
    for (const issue of issues) {
      expect(SHOP_REVIEW_ISSUE_CODES).toContain(issue.code);
    }
  });
});

describe('decideShopReview', () => {
  it('자동 승인은 기본으로 꺼 둔다(12/10 nnoinn, #801: 출시 전 견본 시험을 넘은 뒤 켠다)', () => {
    expect(SHOP_REVIEW_AUTO_APPROVE).toBe(false);
  });

  it('걸린 이유가 없고 아직 같은 신청의 승인 대기이며 자동 승인이 켜져 있으면 자동 승인', () => {
    expect(decideShopReview([], true, true)).toEqual({ result: 'auto_approved', issues: [] });
  });

  it('자동 승인이 꺼져 있으면 걸린 이유가 없어도 운영자 확인 필요(auto_approve_off)', () => {
    expect(decideShopReview([], true, false)).toEqual({
      result: 'needs_admin',
      issues: [{ code: 'auto_approve_off' }],
    });
  });

  it('하나라도 걸리면 운영자 확인 필요(걸린 이유 그대로, 켜고 끄기와 상관없이)', () => {
    const issues = [{ code: 'nts_unavailable' }];
    expect(decideShopReview(issues, true, true)).toEqual({ result: 'needs_admin', issues });
    expect(decideShopReview(issues, true, false)).toEqual({ result: 'needs_admin', issues });
  });

  it('운영자가 먼저 처리했거나 다시 신청했으면 자동 승인하지 않고 reviewed_before_ai를 더한다', () => {
    expect(decideShopReview([], false, true)).toEqual({
      result: 'needs_admin',
      issues: [{ code: 'reviewed_before_ai' }],
    });
    expect(decideShopReview([{ code: 'ai_failed' }], false, true)).toEqual({
      result: 'needs_admin',
      issues: [{ code: 'ai_failed' }, { code: 'reviewed_before_ai' }],
    });
  });
});

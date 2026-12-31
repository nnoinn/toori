// 운영자 입점 심사 화면의 AI 확인 표시(A-115): 결과 이름·배지 모양, 걸린 이유 한 줄, 읽은 값·신청 값 나란히 보기.

import { describe, expect, it } from 'vitest';

import type { ShopReviewReadValues } from '@/db/schema/shops';
import { SHOP_REVIEW_ISSUE_CODES } from '@/server/shops/ai-review-rules';

import {
  type AppliedForCompare,
  aiCompareRows,
  aiIssueText,
  aiResultBadgeVariant,
  aiResultLabel,
} from './ai-review-format';

describe('결과 이름과 배지', () => {
  it('자동 승인·운영자 확인 필요·심사 줄 없음(AI 확인 안 됨)', () => {
    expect(aiResultLabel('auto_approved')).toBe('AI 자동 승인');
    expect(aiResultLabel('needs_admin')).toBe('운영자 확인 필요');
    expect(aiResultLabel(null)).toBe('AI 확인 안 됨');
    expect(aiResultBadgeVariant('auto_approved')).toBe('soft');
    expect(aiResultBadgeVariant('needs_admin')).toBe('warning');
    expect(aiResultBadgeVariant(null)).toBe('muted');
  });
});

describe('걸린 이유 한 줄', () => {
  it('값이 다르면 신청 값과 등록증 값을 같이, 등록증에서 못 읽었으면 읽지 못함', () => {
    expect(
      aiIssueText({ code: 'representative_mismatch', applied: '김원장', document: '이원장' }),
    ).toBe('대표자 이름이 등록증과 달라요(신청 김원장 / 등록증 이원장)');
    expect(aiIssueText({ code: 'number_mismatch', applied: '123-45-67891' })).toBe(
      '사업자등록번호가 등록증과 달라요(신청 123-45-67891 / 등록증 읽지 못함)',
    );
    expect(
      aiIssueText({ code: 'business_name_mismatch', applied: '가 미용실', document: '나 미용실' }),
    ).toBe('상호가 등록증과 달라요(신청 가 미용실 / 등록증 나 미용실)');
    expect(
      aiIssueText({ code: 'opened_on_mismatch', applied: '2020-01-01', document: '2021-01-01' }),
    ).toBe('개업일자가 등록증과 달라요(신청 2020-01-01 / 등록증 2021-01-01)');
    // 주소는 신청 값이 아니라 샵 주소와 비교한다
    expect(
      aiIssueText({ code: 'address_mismatch', applied: '안산시 단원구 가', document: '수원시 나' }),
    ).toBe('사업장 주소가 샵 주소와 달라요(샵 안산시 단원구 가 / 등록증 수원시 나)');
    // 신청 값이 없는 줄(만일)은 '-'
    expect(aiIssueText({ code: 'representative_mismatch', document: '이원장' })).toBe(
      '대표자 이름이 등록증과 달라요(신청 - / 등록증 이원장)',
    );
  });

  it('업종은 읽은 업태·종목을, 못 읽었으면 확인하지 못했다고', () => {
    expect(aiIssueText({ code: 'category_not_allowed', document: '음식점업 / 한식' })).toBe(
      '업종이 미용실·네일·속눈썹이 아니에요(등록증 업태·종목: 음식점업 / 한식)',
    );
    expect(aiIssueText({ code: 'category_not_allowed' })).toBe(
      '업종이 미용실·네일·속눈썹인지 확인하지 못했어요(등록증 업태·종목을 읽지 못함)',
    );
    expect(
      aiIssueText({
        code: 'category_mismatch',
        applied: '미용실',
        document: '서비스업 / 네일아트',
      }),
    ).toBe('고른 업종이 등록증과 달라요(신청 미용실 / 등록증 서비스업 / 네일아트)');
    expect(aiIssueText({ code: 'category_unclear', document: '서비스업 / 피부미용업' })).toBe(
      '업종 확인이 필요해요. 메뉴·샵 정보로 미용실·네일·속눈썹인지 봐 주세요(등록증 업태·종목: 서비스업 / 피부미용업)',
    );
  });

  it('센 수는 숫자로(없으면 0), 지역 밖은 신청 지역(없으면 지역 모름)', () => {
    expect(aiIssueText({ code: 'same_business_shops', count: 2 })).toBe(
      '같은 사업자등록번호의 다른 샵 2곳',
    );
    expect(aiIssueText({ code: 'owner_fault_history', count: 3 })).toBe(
      '같은 사업자등록번호 샵에 원장님 사정 취소 기록 3건',
    );
    expect(aiIssueText({ code: 'previously_rejected', count: 1 })).toBe(
      '반려된 적이 있는 샵이 다시 신청했어요(반려 1번)',
    );
    expect(aiIssueText({ code: 'same_business_shops' })).toBe('같은 사업자등록번호의 다른 샵 0곳');
    expect(aiIssueText({ code: 'outside_service_area', applied: '경기도 수원시 팔달구' })).toBe(
      '서비스 지역 밖이에요(경기도 수원시 팔달구)',
    );
    expect(aiIssueText({ code: 'outside_service_area' })).toBe('서비스 지역 밖이에요(지역 모름)');
  });

  it('탈퇴 정리로 코드만 남은 줄도 한 줄이 되고, 모든 코드에 문구가 있다. 모르는 코드는 그대로', () => {
    expect(aiIssueText({ code: 'doc_unreadable' })).toBe(
      '등록증 글자를 읽기 어려워요(흐림·잘림·등록증이 아닌 파일)',
    );
    expect(aiIssueText({ code: 'ai_failed' })).toBe(
      'AI 확인에 실패했어요(오류이거나 AI 키가 없는 환경)',
    );
    expect(aiIssueText({ code: 'ai_limit' })).toBe('AI 사용 한도를 넘어 확인하지 못했어요');
    expect(aiIssueText({ code: 'nts_unavailable' })).toBe(
      '국세청 확인을 하지 못했어요(응답 없음이거나 키가 없는 환경)',
    );
    expect(aiIssueText({ code: 'reviewed_before_ai' })).toBe(
      'AI 확인이 끝나기 전에 운영자가 처리했거나 다시 신청했어요',
    );
    expect(aiIssueText({ code: 'changed_while_reading' })).toBe(
      'AI가 확인하는 사이 원장님이 신청 내용을 고쳤어요. 고친 값은 AI가 보지 않았으니 등록증과 직접 견줘 주세요',
    );
    expect(aiIssueText({ code: 'auto_approve_off' })).toBe(
      '모두 맞았지만 자동 승인이 꺼져 있어요(운영자가 승인해 주세요)',
    );
    expect(aiIssueText({ code: 'representative_mismatch' })).toBe(
      '대표자 이름이 등록증과 달라요(신청 - / 등록증 읽지 못함)',
    );
    for (const code of SHOP_REVIEW_ISSUE_CODES) {
      expect(aiIssueText({ code })).not.toMatch(/^확인 필요/);
    }
    expect(aiIssueText({ code: 'new_check' })).toBe('확인 필요(new_check)');
    // 객체 속성 이름은 코드로 보지 않는다
    expect(aiIssueText({ code: 'toString' })).toBe('확인 필요(toString)');
  });
});

describe('읽은 값·신청 값 나란히 보기', () => {
  const applied: AppliedForCompare = {
    businessRegistrationNumber: '1234567891',
    businessName: '테스트 미용실',
    representativeName: '김원장',
    openedOn: '2020-01-01',
    roadAddress: '경기도 안산시 단원구 테스트로 1',
  };

  it('7줄을 정한 순서로. 번호는 둘 다 000-00-00000 모양, 업태·종목은 신청 칸이 -', () => {
    const read: ShopReviewReadValues = {
      businessRegistrationNumber: '123 45 67891',
      businessName: '테스트 미용실',
      representativeName: '이원장',
      openedOn: '2020-01-01',
      address: '경기도 안산시 단원구 테스트로 1, 2층',
      businessType: '서비스',
      businessItem: '미용업',
    };
    expect(aiCompareRows(applied, read)).toEqual([
      { label: '사업자등록번호', applied: '123-45-67891', read: '123-45-67891' },
      { label: '상호', applied: '테스트 미용실', read: '테스트 미용실' },
      { label: '대표자', applied: '김원장', read: '이원장' },
      { label: '개업일자', applied: '2020-01-01', read: '2020-01-01' },
      {
        label: '사업장 주소',
        applied: '경기도 안산시 단원구 테스트로 1',
        read: '경기도 안산시 단원구 테스트로 1, 2층',
      },
      { label: '업태', applied: '-', read: '서비스' },
      { label: '종목', applied: '-', read: '미용업' },
    ]);
  });

  it('못 읽은 칸은 읽지 못함, 10자리가 아닌 번호는 하이픈까지 읽은 그대로', () => {
    const rows = aiCompareRows(applied, {
      businessRegistrationNumber: '123-45-678',
      businessName: null,
      representativeName: null,
      openedOn: null,
      address: null,
      businessType: null,
      businessItem: null,
    });
    expect(rows.map((row) => row.read)).toEqual([
      '123-45-678',
      '읽지 못함',
      '읽지 못함',
      '읽지 못함',
      '읽지 못함',
      '읽지 못함',
      '읽지 못함',
    ]);
    expect(
      aiCompareRows(applied, {
        businessRegistrationNumber: null,
        businessName: null,
        representativeName: null,
        openedOn: null,
        address: null,
        businessType: null,
        businessItem: null,
      })[0],
    ).toEqual({ label: '사업자등록번호', applied: '123-45-67891', read: '읽지 못함' });
  });
});

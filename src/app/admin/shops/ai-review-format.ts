// 운영자 입점 심사 화면의 AI 확인 표시(A-115, #660). 걸린 이유 한 줄 문구, 결과 이름, 읽은 값·신청 값 나란히 보기.
// 문구는 stage3-spec A-115 '걸린 이유'의 예를 따른다. 화면 코드에서만 쓰는 모양이라 이 폴더에 둔다.

import type { ShopReviewIssue, ShopReviewReadValues, ShopReviewResult } from '@/db/schema/shops';
import { formatBusinessNumber } from '@/lib/business-number';
import type { ShopReviewIssueCode } from '@/server/shops/ai-review-rules';

/** 결과 이름. 심사 줄이 없으면(null) 'AI 확인 안 됨' */
export function aiResultLabel(result: ShopReviewResult | null): string {
  if (result === 'auto_approved') return 'AI 자동 승인';
  if (result === 'needs_admin') return '운영자 확인 필요';
  return 'AI 확인 안 됨';
}

/** '(신청 ○○ / 등록증 ○○)'. 등록증에서 읽지 못한 칸은 '읽지 못함' */
function pair(issue: ShopReviewIssue, appliedLabel = '신청'): string {
  return `(${appliedLabel} ${issue.applied ?? '-'} / 등록증 ${issue.document ?? '읽지 못함'})`;
}

const ISSUE_TEXTS: Record<ShopReviewIssueCode, (issue: ShopReviewIssue) => string> = {
  number_mismatch: (issue) => `사업자등록번호가 등록증과 달라요${pair(issue)}`,
  business_name_mismatch: (issue) => `상호가 등록증과 달라요${pair(issue)}`,
  representative_mismatch: (issue) => `대표자 이름이 등록증과 달라요${pair(issue)}`,
  opened_on_mismatch: (issue) => `개업일자가 등록증과 달라요${pair(issue)}`,
  address_mismatch: (issue) => `사업장 주소가 샵 주소와 달라요${pair(issue, '샵')}`,
  category_not_allowed: (issue) =>
    issue.document
      ? `업종이 미용실·네일·속눈썹이 아니에요(등록증 업태·종목: ${issue.document})`
      : '업종이 미용실·네일·속눈썹인지 확인하지 못했어요(등록증 업태·종목을 읽지 못함)',
  category_mismatch: (issue) => `고른 업종이 등록증과 달라요${pair(issue)}`,
  category_unclear: (issue) =>
    `업종 확인이 필요해요. 메뉴·샵 정보로 미용실·네일·속눈썹인지 봐 주세요(등록증 업태·종목: ${issue.document ?? '읽지 못함'})`,
  doc_unreadable: () => '등록증 글자를 읽기 어려워요(흐림·잘림·등록증이 아닌 파일)',
  resident_number_not_masked: () =>
    '주민등록번호 뒷자리를 가리지 못해 등록증 파일을 지웠어요. 홈택스에서 사업자등록증을 다시 발급해 올려 달라고 반려해 주세요',
  resident_number_unchecked: () =>
    '주민등록번호 뒷자리가 가려졌는지 확인하지 못했어요. 등록증을 열어 봐 주세요',
  resident_number_waiting: () =>
    '심사할 때 주민등록번호 뒷자리를 확인하지 못했어요. 확인이 끝나야 등록증을 열고 승인할 수 있어요',
  ai_failed: () => 'AI 확인에 실패했어요(오류이거나 AI 키가 없는 환경)',
  ai_limit: () => 'AI 사용 한도를 넘어 확인하지 못했어요',
  nts_unavailable: () => '국세청 확인을 하지 못했어요(응답 없음이거나 키가 없는 환경)',
  same_business_shops: (issue) => `같은 사업자등록번호의 다른 샵 ${issue.count ?? 0}곳`,
  owner_fault_history: (issue) =>
    `같은 사업자등록번호 샵에 원장님 사정 취소 기록 ${issue.count ?? 0}건`,
  previously_rejected: (issue) =>
    `반려된 적이 있는 샵이 다시 신청했어요(반려 ${issue.count ?? 0}번)`,
  outside_service_area: (issue) => `서비스 지역 밖이에요(${issue.applied ?? '지역 모름'})`,
  reviewed_before_ai: () => 'AI 확인이 끝나기 전에 운영자가 처리했거나 다시 신청했어요',
  changed_while_reading: () =>
    'AI가 확인하는 사이 원장님이 신청 내용을 고쳤어요. 고친 값은 AI가 보지 않았으니 등록증과 직접 견줘 주세요',
  auto_approve_off: () => '모두 맞았지만 자동 승인이 꺼져 있어요(운영자가 승인해 주세요)',
};

/** 걸린 이유 한 줄. 모르는 코드(나중에 더한 것)는 코드를 그대로 보여 준다 */
export function aiIssueText(issue: ShopReviewIssue): string {
  const text = Object.hasOwn(ISSUE_TEXTS, issue.code)
    ? ISSUE_TEXTS[issue.code as ShopReviewIssueCode]
    : null;
  return text ? text(issue) : `확인 필요(${issue.code})`;
}

/** 원장님이 신청에 적은 값(운영자 상세 화면의 사업자·샵 정보) */
export type AppliedForCompare = {
  businessRegistrationNumber: string;
  businessName: string;
  representativeName: string;
  openedOn: string;
  roadAddress: string;
};

/** 숫자 10자리면 000-00-00000 모양으로, 아니면 읽은 그대로 */
function numberShape(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length === 10 ? formatBusinessNumber(digits) : value;
}

/** 'AI 확인' 칸의 나란히 보기 한 줄: 항목, 신청 값, 등록증에서 읽은 값(못 읽었으면 '읽지 못함') */
export type CompareRow = { label: string; applied: string; read: string };

/**
 * AI가 읽은 값과 원장님이 적은 값을 나란히 둔다. 업태·종목은 신청에 없는 값이라 신청 칸은 '-'.
 * 사업자등록번호는 둘 다 000-00-00000 모양으로 맞춰 보여 준다
 */
export function aiCompareRows(
  applied: AppliedForCompare,
  read: ShopReviewReadValues,
): CompareRow[] {
  const show = (value: string | null) => value ?? '읽지 못함';
  return [
    {
      label: '사업자등록번호',
      applied: numberShape(applied.businessRegistrationNumber),
      read: read.businessRegistrationNumber
        ? numberShape(read.businessRegistrationNumber)
        : '읽지 못함',
    },
    { label: '상호', applied: applied.businessName, read: show(read.businessName) },
    { label: '대표자', applied: applied.representativeName, read: show(read.representativeName) },
    { label: '개업일자', applied: applied.openedOn, read: show(read.openedOn) },
    { label: '사업장 주소', applied: applied.roadAddress, read: show(read.address) },
    { label: '업태', applied: '-', read: show(read.businessType) },
    { label: '종목', applied: '-', read: show(read.businessItem) },
  ];
}

/** 결과 배지 모양: 자동 승인은 브랜드 연한 색, 운영자 확인 필요는 주의 색, 확인 안 됨은 흐린 색 */
export function aiResultBadgeVariant(
  result: ShopReviewResult | null,
): 'soft' | 'warning' | 'muted' {
  if (result === 'auto_approved') return 'soft';
  if (result === 'needs_admin') return 'warning';
  return 'muted';
}

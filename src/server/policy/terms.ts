// 약관 버전 (연결 #5, Issue #48 6장). 동의할 때 이 값이 terms_agreements.version에 그대로 남는다.
// 약관 초안이 확정되기 전까지는 모두 임시값이다. 확정되면 nnoinn이 값만 바꾼다(#79).

import type { TermsType } from '@/db/schema/accounts';

export const TERMS_VERSIONS = {
  service: 'draft-2026-10',
  // 동의 문구 1-1에 이름을 더함(#375, 11/14)
  privacy: 'draft-2026-11',
  location: 'draft-2026-10',
  supplier: 'draft-2026-10',
  // 동의 문구 1-2장(이벤트·혜택, #266·#284 리뷰, 11/8)
  marketing: 'draft-2026-11',
  age14: 'draft-2026-10',
  // 동의 문구 7장(#266·#274, 11/8)
  interest_alert: 'draft-2026-11',
  // 조건 알림 '밤에도 받기'(밤 9시~아침 8시 광고성 알림 수신, C-604, #720 12/4, 0032). 동의 문구는 아직 없다(나오면 값을 맞춘다)
  night_alert: 'draft-2026-12',
} as const satisfies Record<TermsType, string>;

/**
 * 결제 버튼 위 필수 동의 2개의 문구 버전(C-402, 동의 문구 3장·3-1장). 주문(orders)에 버전과 동의 시각을 남긴다.
 * 동의 문구가 확정되면 nnoinn이 값만 바꾼다
 */
export const CHECKOUT_CONSENT_VERSIONS = {
  refundPolicy: 'draft-2026-10',
  // 동의 문구 3-1 항목을 닉네임에서 이름으로(#375, 11/14)
  bookerInfo: 'draft-2026-11',
} as const;

/**
 * 선택 동의 이름(동의 문구 1-2·6·7장, #267). 서버 알림(2년마다 수신 동의 확인, #535)과 운영자 고객 상세가 쓴다.
 * 고객 화면(src/app/(customer)/(tabs)/me/profile-rules.ts OPTIONAL_CONSENT_NAMES)에도 같은 이름이 있어서, 바꿀 때는 둘을 같이 바꾼다.
 * night_alert는 조건 알림 '밤 9시~아침 8시에도 받기'(C-604, #750)다. 동의 문구가 아직 없어서 임시 이름이다(문구가 나오면 맞춘다)
 */
export const OPTIONAL_CONSENT_NAMES = {
  interest_alert: '관심 동네·관심 샵 새 매물 알림',
  marketing: '이벤트·혜택 소식',
  night_alert: '밤 9시~아침 8시 조건 알림',
} as const satisfies Partial<Record<TermsType, string>>;

export type OptionalConsentType = keyof typeof OPTIONAL_CONSENT_NAMES;

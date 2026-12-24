// 예약 확인 화면 문구 (J10, C-401·C-402). 동의 문구 3장(docs/legal/consent-texts.md, 법률 검토 전 임시 문구).
// 환불 규정 3구간과 앞뒤 안내는 매물 상세와 같은 함수(detail-format.ts)로 정책값에서 만든다.

import { BOOKER_NAME_HELP } from '@/app/(customer)/(tabs)/me/profile-rules';
import { SITE_NAME } from '@/lib/site';

/** 결제 버튼 바로 위 필수 동의 2개(C-402). 둘 다 체크해야 결제할 수 있다 */
export const REFUND_CONSENT_LABEL = '(필수) 환불 규정을 확인했고 동의해요';

/** 추가 요금 옵션(S-111)이 있는 매물의 첫 번째 체크박스. 체크박스는 늘리지 않고 문구만 바꾼다(동의 문구 3장) */
export const REFUND_AND_OPTIONS_CONSENT_LABEL =
  '(필수) 환불 규정과 추가 요금 옵션 안내를 확인했고 동의해요';

/** 첫 번째 체크박스 문구. 매물에 옵션이 없으면 지금 문구 그대로다 */
export function refundConsentLabel(hasExtraOptions: boolean): string {
  return hasExtraOptions ? REFUND_AND_OPTIONS_CONSENT_LABEL : REFUND_CONSENT_LABEL;
}

/** 결제 금액 아래 고른 옵션의 제목(동의 문구 3장 "고른 옵션(할인 없이 정가로 함께 결제해요)"). 화면은 두 조각으로 쓴다 */
export const PICKED_OPTIONS_TITLE = '고른 옵션';
export const PICKED_OPTIONS_NO_DISCOUNT = '할인 없이 정가로 함께 결제해요';

/** 추가 요금 옵션 안내(동의 문구 3장). 매물에 옵션이 있으면 고르지 않았어도 보여 준다 */
export const EXTRA_OPTIONS_CONSENT_NOTE =
  '고른 옵션을 하지 않으면 그 금액은 돌려드려요. 고르지 않은 옵션이나 매장에서 새로 생긴 추가 요금은 매장에서 정가로 내요. 여기 없는 추가 요금을 요구받으면 [신고]로 알려 주세요.';

/** 고르기 칸 제목 옆 안내. 할인율은 판매가에만 붙는다(명세 S-111 손님, 12/6 nnoinn #711 리뷰: 매물 상세에서는 빼고 예약 확인에서 보여 준다) */
export const OPTIONS_NO_DISCOUNT = '옵션은 할인 없음';
/** 하나만 고르기 묶음 이름 옆 안내(라디오라서 하나만 골라진다는 것을 알린다) */
export const OPTION_GROUP_HINT = '하나만 고를 수 있어요';

/** 하나만 고르기 묶음의 첫 줄. 🟡 묶음도 고르지 않아도 된다(S-111 5번) */
export const NO_OPTION_LABEL = '고르지 않음';

export function bookerInfoConsentLabel(shopName: string): string {
  return `(필수) 예약자 정보를 ${shopName}에 제공하는 데 동의해요`;
}

/** 예약자 정보 제공 동의 "보기"(동의 문구 3-1). 샵에는 이름·휴대폰 번호만 주고 닉네임은 주지 않는다(#375, 11/13) */
export function bookerInfoRows(shopName: string) {
  return [
    { label: '받는 곳', value: shopName },
    { label: '목적', value: '예약 확인, 방문 안내, 변경·취소 연락' },
    { label: '항목', value: '이름, 휴대폰 번호, 예약 내용' },
    { label: '받는 곳의 보유 기간', value: '예약한 서비스 이용이 끝날 때까지' },
  ];
}

/** 예약 확인 화면의 예약자 이름 안내(#375). 이름은 이 화면에서 고치지 않고 내 정보에서 고친다 */
export const BOOKER_NAME_NOTE = `${BOOKER_NAME_HELP} 내 정보에서 고칠 수 있어요.`;

export const BOOKER_INFO_REFUSAL_NOTE =
  '동의하지 않을 수 있어요. 다만 동의하지 않으면 예약할 수 없어요.';

/** 통신판매중개자 안내(동의 문구 3장 끝) */
export function intermediaryNotice(shopName: string): string {
  return `${SITE_NAME}는 통신판매중개자로서 서비스의 당사자가 아니에요. 서비스에 대한 책임은 ${shopName}에 있어요.`;
}

/**
 * 결제할 수 없는 화면(HoldEnded)의 설명. 제목("결제할 수 있는 상태가 아니에요")과 같은 말로 시작하는
 * 서버 문구(PAYMENT_ERRORS.NOT_HOLDER) 대신, 다음에 할 일만 적는다(#214)
 */
export const HOLD_ENDED_HINT = '매물 화면에서 예약하기를 다시 눌러 주세요';

/**
 * 이 매물을 이미 예약했을 때(다른 탭에서 결제, 결제 뒤 뒤로 가기, 주소를 다시 엶) 결제할 수 없는 화면 대신 보이는 안내(#1012 37·40번).
 * 다시 예약하라고 하지 않고 그 예약 상세로 보낸다
 */
export const ALREADY_RESERVED_TITLE = '이미 예약한 매물이에요';
export const ALREADY_RESERVED_HINT = '예약 내용은 예약 상세에서 볼 수 있어요';

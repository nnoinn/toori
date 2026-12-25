// 대상 지정 알림(A-109)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import {
  TARGET_NOTIFY_BODY_MAX,
  TARGET_NOTIFY_RECIPIENTS_MAX,
  TARGET_NOTIFY_TITLE_MAX,
  TARGET_NOTIFY_URL_MAX,
} from '@/server/policy/target-notify';

export const TARGET_NOTIFY_ERRORS = {
  AUDIENCE_INVALID: '받을 계정 종류(고객·원장님)를 골라 주세요',
  KIND_INVALID: '광고성·정보성 중에서 골라 주세요',
  /** 원장님은 가입 때 광고성 정보 수신 동의를 받지 않는다 */
  AD_OWNER_NOT_ALLOWED:
    '원장님에게는 정보성 알림만 보낼 수 있어요(광고성 정보 수신 동의를 받지 않아요)',
  REGION_INVALID: '지역을 다시 골라 주세요',
  CATEGORY_INVALID: '업종은 원장님에게 보낼 때만 고를 수 있어요',
  /** 특정 계정에 보낼 때는 지역·업종을 고르지 않는다 */
  ACCOUNT_WITH_FILTER: '특정 계정에 보낼 때는 지역·업종을 고르지 않아요',
  TITLE_REQUIRED: '제목을 적어 주세요',
  TITLE_TOO_LONG: `제목은 ${TARGET_NOTIFY_TITLE_MAX}자까지 쓸 수 있어요`,
  BODY_REQUIRED: '본문을 적어 주세요',
  BODY_TOO_LONG: `본문은 ${TARGET_NOTIFY_BODY_MAX}자까지 쓸 수 있어요`,
  URL_INVALID: `누르면 열 주소는 /로 시작하는 투리 안 주소로 ${TARGET_NOTIFY_URL_MAX}자까지 적어 주세요`,
  /** 고른 계정 중 받을 수 있는 계정이 없다(없는 계정, 탈퇴, 광고성인데 동의하지 않음) */
  ACCOUNT_NOT_FOUND:
    '받을 수 있는 계정이 없어요. 탈퇴했거나 광고성 정보 수신에 동의하지 않았는지 확인해 주세요',
  /** 회원 목록에서 아무도 고르지 않았다 */
  ACCOUNTS_REQUIRED: '받을 사람을 골라 주세요',
  NO_RECIPIENTS: '조건에 맞는 받을 사람이 없어요',
  TOO_MANY_RECIPIENTS: `한 번에 ${TARGET_NOTIFY_RECIPIENTS_MAX.toLocaleString('ko-KR')}명까지 보낼 수 있어요. 지역·업종이나 검색으로 나눠서 보내 주세요`,
  /** 광고성 알림은 밤 9시~아침 8시(한국 시간)에 보내지 않는다 */
  QUIET_HOURS: '광고성 알림은 밤 9시~아침 8시에 보낼 수 없어요. 아침 8시 뒤에 보내 주세요',
  /** 확인한 뒤 받을 사람 수가 바뀌었다(보내기 직전에 다시 센다) */
  COUNT_CHANGED: '그사이 받을 사람 수가 바뀌었어요. 다시 확인하고 보내 주세요',
  /** 화면이 보내기 번호(sendId)를 주지 않았다(배포 전에 열어 둔 화면) */
  SEND_ID_INVALID: '화면이 오래됐어요. 새로 고친 뒤 다시 보내 주세요',
  /** 같은 보내기 번호로 이미 보냈다(두 번 누름, 연결이 끊긴 뒤 다시 누름) */
  ALREADY_SENT: '이미 보낸 알림이에요. 다시 보내지 않았어요',
} as const;

export type TargetNotifyErrorCode = keyof typeof TARGET_NOTIFY_ERRORS;

export type TargetNotifyResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function targetNotifyFail(code: TargetNotifyErrorCode): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message: TARGET_NOTIFY_ERRORS[code] } };
}

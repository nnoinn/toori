// 조건 알림 저장 실패 흉내 스위치(C-604, #750). 서버에서만 부른다.
// 화면이 막아서 실제로는 만들기 어려운 실패(목록에 없는 값, 이미 지운 조건 등)의 안내를 로컬에서 확인할 때 쓴다.
//
// - DEV_FAKE_ALERT_CONDITIONS_FAILURE=<함수>:<코드>: 로컬 개발(NODE_ENV=development)에서 그 함수가 그 실패를 돌려준다.
//   예: createAlertCondition:TOO_MANY_CONDITIONS, deleteAlertCondition:CONDITION_NOT_FOUND

import 'server-only';

import { fail, type Result } from '@/lib/result';

import { ALERT_CONDITION_ERRORS } from './errors';

const SWITCHABLE = {
  createAlertCondition: [
    'INVALID_INPUT',
    'INVALID_PRICE_RANGE',
    'INVALID_REGION',
    'EMPTY_CONDITION',
    'TOO_MANY_CONDITIONS',
  ],
  updateAlertCondition: [
    'INVALID_INPUT',
    'INVALID_PRICE_RANGE',
    'INVALID_REGION',
    'EMPTY_CONDITION',
    'CONDITION_NOT_FOUND',
  ],
  deleteAlertCondition: ['CONDITION_NOT_FOUND'],
} as const satisfies Record<string, readonly (keyof typeof ALERT_CONDITION_ERRORS)[]>;

/** DEV_FAKE_ALERT_CONDITIONS_FAILURE가 이 함수를 가리키면 그 실패, 아니면 null */
export function fakeAlertConditionFailure(fn: keyof typeof SWITCHABLE): Result<never> | null {
  if (process.env.NODE_ENV !== 'development') return null;
  const [target, code = ''] = (process.env.DEV_FAKE_ALERT_CONDITIONS_FAILURE ?? '').split(':');
  if (target !== fn) return null;
  const allowed: readonly string[] = SWITCHABLE[fn];
  if (!allowed.includes(code)) {
    console.warn(`[alert-conditions] ${fn}에서 흉내 낼 수 없는 실패 코드예요: ${code}`);
    return null;
  }
  return fail(code, ALERT_CONDITION_ERRORS[code as keyof typeof ALERT_CONDITION_ERRORS]);
}

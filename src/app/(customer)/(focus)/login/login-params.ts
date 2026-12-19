// 로그인 화면 주소 값 읽기 (J8, C-101). /login?mode=customer|owner&next=/... (#47 8장 답, #19 D21)
// next가 우리 사이트 안 주소인지는 공통 함수 safeNextPath(src/lib/safe-next.ts)로만 확인한다.

import { safeNextPath } from '@/lib/safe-next';
import { firstParam, type SearchValue } from '@/lib/search-params';
import {
  customerJoinPath,
  DEFAULT_NEXT,
  isOwnerInvitePath,
  OWNER_JOIN_PATH,
} from '@/server/auth/paths';

export { DEFAULT_NEXT };

/** 로그인 화면 토글 값 */
export type LoginMode = 'customer' | 'owner';

const OWNER_PATH = /^\/owner(?:[/?#]|$)/;
const ADMIN_PATH = /^\/admin(?:[/?#]|$)/;

/** 고른 모드로 들어갈 수 있는 화면인지. 원장님은 /owner 아래만, 고객은 /owner·/admin이 아닌 곳 */
export function isPathForMode(path: string, mode: LoginMode): boolean {
  if (mode === 'owner') return OWNER_PATH.test(path);
  return !OWNER_PATH.test(path) && !ADMIN_PATH.test(path);
}

/**
 * 로그인하고 갈 곳(#207). next가 고른 모드의 화면이 아니면 그 모드의 기본 주소로 간다.
 * 예: 고객 화면(/me)에서 넘어온 로그인 화면에서 원장님을 고르면 /owner. 그대로 /me로 가면
 * 고객 화면이 원장님 모드를 다시 고객 로그인 화면으로 보내서 제자리로 돌아온다
 */
export function nextForMode(mode: LoginMode, nextParam: string | null): string {
  return nextParam && isPathForMode(nextParam, mode) ? nextParam : DEFAULT_NEXT[mode];
}

/**
 * 초대 받기 화면(/owner/invite/토큰, S-415)에서 넘어와 원장님 쪽을 골랐는지.
 * 그러면 로그인 뒤 초대 화면으로 돌아가고, 화면 안내도 디자이너·매니저가 알아보게 바꾼다(MEMBER-02).
 * nextParam은 readNextParam(safeNextPath)으로 정리한 값이라 '/owner/invite/../slots' 같은 주소는 이미 풀려 있다
 */
export function isInviteLogin(mode: LoginMode, nextParam: string | null): boolean {
  return mode === 'owner' && nextParam !== null && isOwnerInvitePath(nextParam);
}

/**
 * 이미 로그인한 사람이 [고객으로·원장님으로 계속하기]를 누른 뒤 갈 곳. 그 계정이 있으면 보던 화면, 없으면 가입 화면
 * (고객 /join, 원장님 /owner/join)으로 간다. 로그인 콜백의 afterLoginPath처럼 초대 화면을 먼저 본다:
 * 초대에서 왔으면 원장님 쪽 계정이 없어도 입점 신청이 아니라 초대 화면으로 간다. 계정은 초대 화면에서 만든다(S-415).
 * 샵이 없는 원장님 쪽 계정은 계정이 있는 것이라 보던 원장님 화면으로 가고, 그 화면(ensure…Page)이 고르는 화면으로 보낸다
 */
export function continuePath(
  mode: LoginMode,
  nextParam: string | null,
  hasAccount: boolean,
): string {
  const to = nextForMode(mode, nextParam);
  if (hasAccount || isInviteLogin(mode, nextParam)) return to;
  return mode === 'customer' ? customerJoinPath(to) : OWNER_JOIN_PATH;
}

/** mode 값. owner가 아니면 모두 customer */
export function parseLoginMode(value: SearchValue): LoginMode {
  return firstParam(value) === 'owner' ? 'owner' : 'customer';
}

/**
 * 주소의 next를 읽는다. 없거나 안전하지 않으면 null(그때는 토글로 고른 모드의 기본 주소로 돌아간다).
 * 빈 문자열은 안전한 주소가 될 수 없어서 "통과하지 못함" 표시로 쓴다.
 */
export function readNextParam(value: SearchValue): string | null {
  return safeNextPath(firstParam(value), '') || null;
}

/** 로그인 콜백이 돌려보내는 실패 이유(#47 3장, src/server/auth/paths.ts LoginError)와 화면 문구 */
export const LOGIN_ERROR_MESSAGES = {
  login_failed: '로그인하지 못했어요. 다시 시도해 주세요.',
  email_required:
    '이메일 제공에 동의해야 가입할 수 있어요. 다시 로그인하면서 이메일 제공에 동의해 주세요.',
} as const;

export type LoginErrorCode = keyof typeof LOGIN_ERROR_MESSAGES;

/** 주소의 error 값. 모르는 값이면 null(문구를 보여주지 않음) */
export function parseLoginError(value: SearchValue): LoginErrorCode | null {
  const raw = firstParam(value);
  return raw && Object.hasOwn(LOGIN_ERROR_MESSAGES, raw) ? (raw as LoginErrorCode) : null;
}

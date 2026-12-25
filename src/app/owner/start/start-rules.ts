// 샵이 없는 원장님 쪽 계정의 화면(/owner/start) 주소 규칙과 문구 (S-415 '샵이 없는 원장님 쪽 계정', #795).
// 나왔거나 내보내진 계정으로 원장님 쪽에 들어오면 ensureOwnerPage 등과 로그인 콜백이 이 화면으로 보낸다.
import { DEFAULT_NEXT, loginPath, OWNER_JOIN_PATH, OWNER_START_PATH } from '@/server/auth/paths';

/** 화면을 열 때 보는 로그인 정보(getCurrentAccount의 일부) */
export type StartAccount = { mode: string; ownerId: string | null; shopId: string | null } | null;

/**
 * /owner/start를 열었을 때 보낼 곳. null이면 그 화면을 보여 준다.
 * - 로그인하지 않았거나 원장님 모드가 아님 → 원장님 로그인
 * - 원장님 쪽 계정이 없음 → 원장님 가입(탈퇴한 계정이면 가입 화면이 되살리기로 보낸다)
 * - 샵이 있음 → 원장님 화면
 */
export function ownerStartRedirect(account: StartAccount): string | null {
  if (!account || account.mode !== 'owner') return loginPath('owner', OWNER_START_PATH);
  if (!account.ownerId) return OWNER_JOIN_PATH;
  return account.shopId ? DEFAULT_NEXT.owner : null;
}

export const START_TEXT = {
  title: '연결된 샵이 없어요',
  description: '샵에서 나왔거나 연결이 끝난 계정이에요. 예전 샵의 매물·예약은 볼 수 없어요.',
  invite: '초대 링크가 있으면 링크를 열어 주세요.',
  join: '내 샵 입점 신청하기',
} as const;

// 디자이너·매니저(서브관리자)의 내 계정 문구와 [이 샵에서 나가기] 결과 (S-415 '나가기', MEMBER-11, 연결 34).
// 화면('use client')과 서버가 같이 쓴다. 나가기는 leaveShop(@/server/members/members)이 한다.
import type { Result } from '@/lib/result';
import { DEFAULT_NEXT } from '@/server/auth/paths';

/** 나간 뒤 가는 곳. 샵이 없는 계정이 되어 여기서 고르는 화면(/owner/start)으로 간다 */
export const AFTER_LEAVE_PATH = DEFAULT_NEXT.owner;

export const LEAVE_TEXT = {
  button: '이 샵에서 나가기',
  confirm: '나가기',
  leaving: '나가는 중…',
  cancel: '닫기',
  failed: '나가지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

/** 서브관리자가 받는 알림(매물·예약). 입점·정산 계좌 알림은 원장님에게만 간다(S-415 '알림') */
export const STAFF_PUSH_DESCRIPTION =
  '새 예약, 고객 예약 취소(같은 매물 다시 올리기 안내) 알림을 이 기기로 받아요.';

/** 이 계정의 샵 연결. 디자이너이면서 매니저일 수 있다 */
export type StaffLink = { shopName: string; designerName: string | null; isManager: boolean };

/** 내 계정 맨 위의 역할 표시. 예: "샘플 헤어 본오에 디자이너로 들어와 있어요" */
export function staffRoleLine({ shopName, designerName, isManager }: StaffLink): string {
  const role = designerName === null ? '매니저' : isManager ? '디자이너이자 매니저' : '디자이너';
  return `${shopName}에 ${role}로 들어와 있어요`;
}

/** "샘플 헤어 본오에서 나갈까요?" */
export function leaveDialogTitle(shopName: string): string {
  return `${shopName}에서 나갈까요?`;
}

/** 나가면 바뀌는 것. 디자이너와 매물은 원장님이 정할 때까지 그대로다 */
export function leaveEffectLines(designerName: string | null): string[] {
  return [
    '바로 이 샵의 매물·예약·손님 정보를 볼 수 없어요.',
    '이 샵에서 받은 알림은 알림함에서 지워져요.',
    designerName === null
      ? '매물과 예약은 샵에 그대로 남아요.'
      : `${designerName} 디자이너와 매물·예약은 샵에 남고, 원장님이 이어서 관리해요.`,
    '원장님에게 나갔다는 알림이 가요.',
    '다시 들어오려면 원장님께 새 초대 링크를 받아야 해요.',
  ];
}

/**
 * [나가기]를 누른 뒤.
 * - done: 나갔거나, 그사이 원장님이 먼저 내보내 이미 연결이 끝났다(NO_SHOP) → AFTER_LEAVE_PATH로
 * - error: 받은 문구를 보여 주고 다시 누를 수 있다
 */
export function afterLeave(
  result: Result<null>,
): { kind: 'done' } | { kind: 'error'; message: string } {
  if (result.ok || result.error.code === 'NO_SHOP') return { kind: 'done' };
  return { kind: 'error', message: result.error.message };
}

// 매장 설정 > 디자이너 '계정' 칸의 매니저 스위치·[내보내기] 문구와 계산 (S-415 '매니저 주기·빼기'·'내보내기', 연결 34 #898 ③).
// 서버 함수(setMemberManager·previewRemoveMember·removeMember)는 원장님만 부른다. 화면도 원장님만 연다(ensureOwnerPage)
import {
  type DesignerHideCounts,
  type HideListings,
  hasUnsoldListings,
} from '@/server/designers/hide';
import type { ShopMembersView } from '@/server/members/invite-store';
import type { RemoveMemberInput } from '@/server/members/members';

import { hideEffectLines, holdingNotice } from './designer-hide-texts';

export const MEMBER_MANAGE_TEXTS = {
  manager: '매니저',
  managerOnlyHint: '디자이너가 연결되지 않은 매니저예요. 그만두면 내보내 주세요',
  remove: '내보내기',
  removing: '내보내는 중…',
  hideDesignerHint: '끄면 디자이너와 매물은 그대로 두고 원장님·매니저가 관리해요',
  loading: '내보내면 바뀌는 것을 확인하는 중…',
  loadFailed: '내보내면 바뀌는 것을 불러오지 못했어요. 창을 닫고 다시 열어 주세요',
  close: '닫기',
} as const;

type Member = ShopMembersView['members'][number];

/**
 * 연결된 계정 줄에 둘 매니저 칸.
 * - none: 원장님 줄(스위치·내보내기 없음)
 * - switch: 디자이너가 연결된 계정. 매니저를 켜고 끈다
 * - managerOnly: 디자이너가 없는 매니저. 매니저를 빼면 할 일이 없어서 스위치는 켜진 채 잠그고 내보내기를 안내한다(MANAGER_ONLY_MEMBER)
 */
export type ManagerControl = 'none' | 'switch' | 'managerOnly';

export function managerControl(member: Pick<Member, 'role' | 'designer'>): ManagerControl {
  if (member.role === 'owner') return 'none';
  return member.designer ? 'switch' : 'managerOnly';
}

/** 매니저를 켜고 끈 뒤 목록 위에 보여 주는 안내 */
export function managerChangedNotice(name: string, isManager: boolean): string {
  return isManager
    ? `${name}님에게 매니저를 줬어요. 다음 화면부터 샵 전체를 다룰 수 있어요.`
    : `${name}님의 매니저를 뺐어요. 다음 화면부터 자기 디자이너의 매물·예약만 다뤄요.`;
}

/** "한지수님 내보내기" */
export function removeDialogTitle(name: string): string {
  return `${name}님 ${MEMBER_MANAGE_TEXTS.remove}`;
}

/** '디자이너도 숨기기' 체크칸 이름. 예: "지수 디자이너도 숨기기(샵을 그만둔 경우)" */
export function hideDesignerLabel(designerName: string): string {
  return `${designerName} 디자이너도 숨기기(샵을 그만둔 경우)`;
}

/**
 * 내보내면 바뀌는 것. counts는 previewRemoveMember의 답(같이 숨길 디자이너가 없으면 null).
 * 같이 숨기는 메뉴는 숨기기를 켰을 때만, 예약은 숨기기와 상관없이 그대로 남는다고 알린다
 */
export function removeEffectLines(
  name: string,
  counts: DesignerHideCounts | null,
  hideDesigner: boolean,
): string[] {
  const reserved = counts?.reserved ?? 0;
  return [
    `${name}님은 바로 이 샵의 화면을 쓸 수 없고, 내보냈다는 알림을 받아요.`,
    // 숨기기 창의 메뉴 문구를 그대로 쓴다. 예약 줄은 아래에서 내보내기에 맞춰 따로 보여 준다
    ...(counts && hideDesigner ? hideEffectLines({ ...counts, reserved: 0 }) : []),
    reserved > 0
      ? `이미 예약된 ${reserved}건은 그대로 남고, 원장님·매니저가 이어서 처리해요.`
      : '이미 예약된 매물은 그대로 남고, 원장님·매니저가 이어서 처리해요.',
    '같은 사람을 새 초대 링크로 다시 초대할 수 있어요.',
  ];
}

/** 판매 전 매물을 고르는 칸을 보여 줄지. 디자이너도 숨기고, 그 디자이너에게 판매 전 매물이 있을 때만 */
export function needsListingsChoice(
  counts: DesignerHideCounts | null,
  hideDesigner: boolean,
): boolean {
  return counts !== null && hideDesigner && hasUnsoldListings(counts);
}

/** removeMember에 넘길 값. 같이 숨길 디자이너가 없으면 숨기기는 끄고, 판매 전 매물이 있을 때만 고른 값을 넘긴다 */
export function removeInput(
  counts: DesignerHideCounts | null,
  hideDesigner: boolean,
  listings: HideListings,
): RemoveMemberInput {
  if (counts === null) return { hideDesigner: false };
  if (!hideDesigner) return { hideDesigner: false };
  return needsListingsChoice(counts, true)
    ? { hideDesigner: true, listings }
    : { hideDesigner: true };
}

/** 내보낸 뒤 목록 위에 보여 주는 안내. 디자이너도 숨겼으면 결제 중이라 남긴 매물도 알린다 */
export function removedNotice(
  name: string,
  hidden: { designerName: string; counts: DesignerHideCounts } | null,
): string {
  return [
    `${name}님을 내보냈어요.`,
    ...(hidden
      ? [`${hidden.designerName} 디자이너도 숨겼어요.`, holdingNotice(hidden.counts)]
      : []),
  ]
    .filter(Boolean)
    .join(' ');
}

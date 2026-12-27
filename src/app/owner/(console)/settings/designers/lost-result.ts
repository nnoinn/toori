// 디자이너 화면에서 저장하다 답을 받지 못했을 때(ERR-05), 새로 읽은 목록에서 그 일이 이미 끝났는지 본다 (S-414·S-415).
// 끝났으면 화면은 답을 받은 때와 똑같이 이어지고, 아니면 적던 값을 둔 채 다시 누르라고 안내한다.

import type { ShopMembersView } from '@/server/members/invite-store';

import type { DesignerItem } from './designer-store';
import type { DesignerPhotoChange, DesignerValues } from './designers';

/** 답을 받지 못한 디자이너 저장 */
export type LostSave = {
  /** 고치던 디자이너. 새 디자이너면 null */
  designerId: string | null;
  values: DesignerValues;
  photo: DesignerPhotoChange;
  /** 누를 때 목록에 있던 디자이너. 새 디자이너는 여기에 없어야 이번에 더해진 것이다 */
  knownIds: readonly string[];
};

/** 답을 받지 못한 숨기기·다시 보이기·순서 바꾸기 */
export type LostListChange =
  { kind: 'hide' | 'show'; designerId: string } | { kind: 'order'; designerIds: readonly string[] };

/** 답을 받지 못한 링크 취소·매니저 바꾸기·내보내기 */
export type LostAccountChange =
  | { kind: 'cancel'; inviteId: string }
  | { kind: 'manager'; memberId: string; isManager: boolean }
  | { kind: 'remove'; memberId: string };

/** 판단에 쓰는 만큼의 계정 목록 */
export type MembersAndInvites = {
  members: readonly Pick<ShopMembersView['members'][number], 'memberId' | 'isManager'>[];
  openInvites: readonly Pick<ShopMembersView['openInvites'][number], 'inviteId'>[];
};

function photoApplied(photo: DesignerPhotoChange, photoPath: string | null): boolean {
  if (photo.kind === 'set') return photoPath === photo.path;
  return photo.kind === 'keep' || photoPath === null;
}

/** 저장된 디자이너. 아직 저장되지 않았으면 null */
export function savedDesigner(
  lost: LostSave,
  designers: readonly DesignerItem[],
): DesignerItem | null {
  return (
    designers.find(
      (designer) =>
        (lost.designerId === null
          ? !designer.hidden && !lost.knownIds.includes(designer.id)
          : designer.id === lost.designerId) &&
        designer.name === lost.values.name &&
        designer.title === lost.values.title &&
        designer.intro === lost.values.intro &&
        photoApplied(lost.photo, designer.photoPath),
    ) ?? null
  );
}

export function designerListDone(
  lost: LostListChange,
  designers: readonly DesignerItem[],
): boolean {
  if (lost.kind === 'order') {
    const visibleIds = designers.filter((designer) => !designer.hidden).map(({ id }) => id);
    return (
      visibleIds.length === lost.designerIds.length &&
      visibleIds.every((id, index) => id === lost.designerIds[index])
    );
  }
  const designer = designers.find(({ id }) => id === lost.designerId);
  return designer !== undefined && designer.hidden === (lost.kind === 'hide');
}

export function accountDone(lost: LostAccountChange, view: MembersAndInvites): boolean {
  if (lost.kind === 'cancel') {
    return !view.openInvites.some(({ inviteId }) => inviteId === lost.inviteId);
  }
  const member = view.members.find(({ memberId }) => memberId === lost.memberId);
  if (lost.kind === 'remove') return member === undefined;
  return member?.isManager === lost.isManager;
}

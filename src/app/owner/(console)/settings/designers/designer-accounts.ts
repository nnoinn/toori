// 매장 설정 > 디자이너의 '계정' 칸에 보여 줄 값 (S-415, 연결 34 #898). 서버에서 받은 연결·열린 링크를 디자이너마다 나눈다.
import { formatKst } from '@/lib/time';
import type { ShopMembersView } from '@/server/members/invite-store';

export const ACCOUNT_TEXTS = {
  title: '계정',
  description:
    '디자이너에게 초대 링크를 보내면 디자이너가 자기 계정으로 들어와 자기 매물·예약을 다룰 수 있어요. 링크는 7일 동안 한 번만 쓸 수 있어요.',
  notApproved: '입점이 승인된 뒤에 초대할 수 있어요',
  createLink: '초대 링크 만들기',
  newLink: '새 링크 만들기',
  connected: '계정 연결됨',
  linkLabel: '초대 링크',
  close: '닫기',
  inviteManager: '매니저 초대',
  managerRow: '매니저(디자이너가 아닌 사람)',
  managerHint: '샵 전체 매물·예약·메뉴·디자이너·샵 정보를 다룰 수 있어요',
  cancelLink: '링크 취소',
  members: '연결된 계정',
  noMembers: '아직 연결된 계정이 없어요',
  grantManager: '매니저 권한도 주기',
  grantManagerHint: '켜면 들어오자마자 샵 전체를 다룰 수 있어요',
  createAndCopy: '링크 만들고 복사',
  copy: '링크 복사',
  share: '공유',
  copied: '링크를 복사했어요',
  copyFailed: '복사하지 못했어요. 링크를 길게 눌러 복사해 주세요',
  createFailed: '링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요',
  afterCreate:
    '이 링크를 디자이너에게 보내 주세요. 창을 닫으면 링크 주소는 다시 볼 수 없어요. 다시 필요하면 새로 만들어 주세요.',
  replaceNote: '새로 만들면 예전 링크는 쓸 수 없게 돼요.',
  shareTitle: '투리 샵 초대',
} as const;

/** 디자이너 한 명의 계정 상태 */
export type DesignerAccountState =
  | { kind: 'connected'; memberName: string; isManager: boolean }
  | { kind: 'invited'; inviteId: string; grantManager: boolean; expiresAt: Date }
  | { kind: 'none' };

/**
 * 디자이너 id → 연결된 계정 이름. 계정이 연결된 디자이너를 숨기면 그 연결도 끝나서(S-414, #921)
 * 숨기기 창에 미리 알린다(#922 리뷰, 12/20)
 */
export function linkedAccountNames(view: ShopMembersView): Record<string, string> {
  const names: Record<string, string> = {};
  for (const member of view.members) {
    if (member.designer) names[member.designer.id] = member.name;
  }
  return names;
}

/** 디자이너 id → 계정 상태. 연결된 계정이 있으면 그것, 없으면 열린 링크, 둘 다 없으면 none */
export function designerAccountStates(
  designerIds: readonly string[],
  view: ShopMembersView,
): Map<string, DesignerAccountState> {
  const states = new Map<string, DesignerAccountState>();
  for (const id of designerIds) {
    const member = view.members.find((m) => m.designer?.id === id);
    if (member) {
      states.set(id, { kind: 'connected', memberName: member.name, isManager: member.isManager });
      continue;
    }
    const invite = view.openInvites.find((i) => i.designerId === id);
    states.set(
      id,
      invite
        ? {
            kind: 'invited',
            inviteId: invite.inviteId,
            grantManager: invite.grantManager,
            expiresAt: invite.expiresAt,
          }
        : { kind: 'none' },
    );
  }
  return states;
}

/** 디자이너 없이 매니저만 초대한 열린 링크(샵마다 하나) */
export function openManagerInvite(view: ShopMembersView) {
  return view.openInvites.find((invite) => invite.designerId === null) ?? null;
}

type Member = ShopMembersView['members'][number];

/** 연결된 계정의 역할 표시. 예: '원장님', '매니저', '디자이너 · 민지', '디자이너 · 민지 · 매니저' */
export function memberRoleLabel(member: Pick<Member, 'role' | 'designer' | 'isManager'>): string {
  if (member.role === 'owner') return '원장님';
  if (!member.designer) return '매니저';
  return ['디자이너', member.designer.name, ...(member.isManager ? ['매니저'] : [])].join(' · ');
}

/** "12/27(일) 15:00까지" */
export function inviteExpiryLabel(expiresAt: Date): string {
  return `${formatKst(expiresAt)}까지`;
}

/** 열린 링크 줄의 설명. 예: "초대 링크 열림 · 매니저 권한 포함 · 12/27(일) 15:00까지" */
export function openInviteLabel(invite: { grantManager: boolean; expiresAt: Date }): string {
  return [
    '초대 링크 열림',
    ...(invite.grantManager ? ['매니저 권한 포함'] : []),
    inviteExpiryLabel(invite.expiresAt),
  ].join(' · ');
}

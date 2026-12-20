import { describe, expect, it } from 'vitest';

import type { ShopMembersView } from '@/server/members/invite-store';

import {
  designerAccountStates,
  linkedAccountNames,
  memberRoleLabel,
  openInviteLabel,
  openManagerInvite,
} from './designer-accounts';

const EXPIRES = new Date('2026-12-27T06:00:00Z'); // 12/27(일) 15:00 한국 시간
const JOINED = new Date('2026-12-18T01:00:00Z');

const VIEW: ShopMembersView = {
  members: [
    {
      memberId: 'm-owner',
      name: '원장',
      role: 'owner',
      designer: null,
      isManager: true,
      joinedAt: JOINED,
    },
    {
      memberId: 'm-minji',
      name: '김민지',
      role: 'designer',
      designer: { id: 'd-minji', name: '민지' },
      isManager: false,
      joinedAt: JOINED,
    },
  ],
  openInvites: [
    {
      inviteId: 'i-sora',
      designerId: 'd-sora',
      grantManager: true,
      expiresAt: EXPIRES,
      createdAt: JOINED,
    },
    {
      inviteId: 'i-manager',
      designerId: null,
      grantManager: true,
      expiresAt: EXPIRES,
      createdAt: JOINED,
    },
  ],
};

describe('디자이너 계정 칸 (S-415)', () => {
  it('디자이너마다 연결된 계정, 열린 링크, 아무것도 없음 중 하나로 나눈다', () => {
    const states = designerAccountStates(['d-minji', 'd-sora', 'd-new'], VIEW);
    expect(states.get('d-minji')).toEqual({
      kind: 'connected',
      memberName: '김민지',
      isManager: false,
    });
    expect(states.get('d-sora')).toEqual({
      kind: 'invited',
      inviteId: 'i-sora',
      grantManager: true,
      expiresAt: EXPIRES,
    });
    expect(states.get('d-new')).toEqual({ kind: 'none' });
  });

  it('계정이 연결된 디자이너는 열린 링크가 남아 있어도 연결된 것으로 본다', () => {
    const view: ShopMembersView = {
      ...VIEW,
      openInvites: [{ ...VIEW.openInvites[0], designerId: 'd-minji' }],
    };
    expect(designerAccountStates(['d-minji'], view).get('d-minji')?.kind).toBe('connected');
  });

  it('디자이너 없이 매니저만 초대한 열린 링크를 따로 찾는다', () => {
    expect(openManagerInvite(VIEW)?.inviteId).toBe('i-manager');
    expect(openManagerInvite({ ...VIEW, openInvites: [VIEW.openInvites[0]] })).toBeNull();
  });

  it('연결된 계정의 역할을 원장님·매니저·디자이너(이름, 매니저면 덧붙임)로 보여 준다', () => {
    expect(memberRoleLabel({ role: 'owner', designer: null, isManager: true })).toBe('원장님');
    expect(memberRoleLabel({ role: 'manager', designer: null, isManager: true })).toBe('매니저');
    expect(
      memberRoleLabel({ role: 'designer', designer: { id: 'd', name: '민지' }, isManager: false }),
    ).toBe('디자이너 · 민지');
    expect(
      memberRoleLabel({ role: 'manager', designer: { id: 'd', name: '민지' }, isManager: true }),
    ).toBe('디자이너 · 민지 · 매니저');
  });

  it('열린 링크 줄은 매니저 권한 여부와 한국 시간 기한을 보여 준다', () => {
    expect(openInviteLabel({ grantManager: false, expiresAt: EXPIRES })).toBe(
      '초대 링크 열림 · 12/27(일) 15:00까지',
    );
    expect(openInviteLabel({ grantManager: true, expiresAt: EXPIRES })).toBe(
      '초대 링크 열림 · 매니저 권한 포함 · 12/27(일) 15:00까지',
    );
  });
});

describe('linkedAccountNames', () => {
  it('디자이너에 연결된 계정 이름만 모은다(원장님·매니저만인 계정과 열린 링크는 빠진다)', () => {
    expect(linkedAccountNames(VIEW)).toEqual({ 'd-minji': '김민지' });
  });
});

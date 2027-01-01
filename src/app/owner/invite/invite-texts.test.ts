// 초대 받기 화면의 역할 문구·상태별 버튼·실패를 보여 줄 곳 (S-415 '초대 받기', #795).
// 기댓값의 근거는 docs/stage3-spec.md S-415 '초대 받기'와 #898 함수 모양(InviteViewer, 실패 코드)

import { describe, expect, it } from 'vitest';

import { MEMBER_ERRORS } from '@/server/members/errors';

import {
  acceptFailure,
  blockedAction,
  closedLinkView,
  inviteRoleLabel,
  readyLine,
} from './invite-texts';

describe('closedLinkView', () => {
  const owner = { mode: 'owner', shopId: 'shop-1' } as const;

  it('샵에 들어와 있는 원장님 쪽 계정이면 새 링크를 받으라고 하지 않고 원장님 화면으로 보낸다', () => {
    expect(closedLinkView(owner)).toBe('joined');
  });

  it('원장님 쪽 계정이어도 샵이 없으면(나갔거나 아직 들어오지 않음) 새 링크를 받게 한다', () => {
    expect(closedLinkView({ ...owner, shopId: null })).toBe('closed');
  });

  it('손님이나 운영자로 들어와 있거나 로그인하지 않았으면 새 링크를 받게 한다', () => {
    expect(closedLinkView({ ...owner, mode: 'customer' })).toBe('closed');
    expect(closedLinkView({ ...owner, mode: 'admin' })).toBe('closed');
    expect(closedLinkView(null)).toBe('closed');
  });
});

describe('inviteRoleLabel', () => {
  it('디자이너로 초대하면 어느 디자이너인지 보여 준다', () => {
    expect(inviteRoleLabel('김민지', false)).toBe('디자이너 김민지');
  });

  it('디자이너이면서 매니저면 둘 다 보여 준다', () => {
    expect(inviteRoleLabel('김민지', true)).toBe('디자이너 김민지 · 매니저');
  });

  it('디자이너 없이 초대하면 매니저다', () => {
    expect(inviteRoleLabel(null, true)).toBe('매니저');
  });
});

describe('readyLine', () => {
  it('원장님 쪽 계정 이름으로 들어간다고 알린다', () => {
    expect(readyLine('김민지')).toBe('김민지님 계정으로 들어가요');
  });

  it('이름이 비어 있으면 지금 계정이라고만 한다', () => {
    expect(readyLine('  ')).toBe('지금 계정으로 들어가요');
  });
});

describe('blockedAction', () => {
  it('탈퇴한 지 30일이 안 된 계정은 되살리기로 보낸다', () => {
    expect(blockedAction('WITHDRAWN_RESTORABLE')).toBe('restore');
  });

  it('다른 샵의 원장님은 다른 간편 로그인으로 받게 한다', () => {
    expect(blockedAction('OTHER_SHOP_OWNER')).toBe('other_login');
  });

  it('다른 샵 서브관리자·이미 이 샵에 있는 계정은 원장님 화면으로 보낸다', () => {
    expect(blockedAction('OTHER_SHOP_STAFF')).toBe('owner_home');
    expect(blockedAction('OWN_SHOP')).toBe('owner_home');
    expect(blockedAction('ALREADY_MEMBER')).toBe('owner_home');
  });
});

describe('acceptFailure', () => {
  it('필수 동의가 빠졌으면 동의 칸 아래에 보여 준다', () => {
    expect(
      acceptFailure({
        code: 'REQUIRED_TERMS_MISSING',
        message: MEMBER_ERRORS.REQUIRED_TERMS_MISSING,
      }),
    ).toEqual({ kind: 'agreements', message: MEMBER_ERRORS.REQUIRED_TERMS_MISSING });
  });

  it('화면을 연 뒤 링크나 계정 상태가 바뀌었으면 화면을 새로 읽는다', () => {
    for (const code of [
      'INVITE_CLOSED',
      'WRONG_MODE',
      'UNAUTHENTICATED',
      'OTHER_SHOP_STAFF',
      'OTHER_SHOP_OWNER',
      'OWN_SHOP',
      'ALREADY_MEMBER',
      'WITHDRAWN_RESTORABLE',
    ]) {
      expect(acceptFailure({ code, message: '문구' }).kind, code).toBe('refresh');
    }
  });

  it('그 밖의 실패는 버튼 옆에 받은 문구 그대로 보여 준다', () => {
    expect(acceptFailure({ code: 'INVALID_INPUT', message: MEMBER_ERRORS.INVALID_INPUT })).toEqual({
      kind: 'form',
      message: MEMBER_ERRORS.INVALID_INPUT,
    });
  });
});

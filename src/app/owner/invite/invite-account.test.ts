// 초대 받기 화면에서 원장님 쪽 계정을 만들 때의 검사 (S-415 '초대 받기', #795).
// 기댓값의 근거는 S-415(이름·휴대폰 번호와 필수 동의, 입점 신청 없음)와 동의 문구 9장(필수 2개)

import { describe, expect, it } from 'vitest';

import { AGREEMENTS_MISSING, emptyInviteAccount, validateInviteAccount } from './invite-account';

const FILLED = {
  name: ' 김민지 ',
  phone: '01012345678',
  agreements: { staff: true, privacy: true },
};

describe('emptyInviteAccount', () => {
  it('간편 로그인 이름으로 이름 칸을 미리 채운다', () => {
    expect(emptyInviteAccount('김민지').name).toBe('김민지');
  });

  it('이름이 없으면 빈칸이고 동의는 모두 꺼져 있다', () => {
    expect(emptyInviteAccount(null)).toEqual({
      name: '',
      phone: '',
      agreements: { staff: false, privacy: false },
    });
  });
});

describe('validateInviteAccount', () => {
  it('이름 앞뒤 빈칸을 빼고 번호를 하이픈 모양으로 맞춰 넘긴다', () => {
    expect(validateInviteAccount(FILLED)).toEqual({
      ok: true,
      data: {
        name: '김민지',
        phone: '010-1234-5678',
        agreements: { staff: true, privacy: true },
      },
    });
  });

  it('이름이 비었거나 휴대폰 번호가 아니면 칸 아래 문구를 돌려준다', () => {
    const result = validateInviteAccount({ ...FILLED, name: '  ', phone: '031-123-4567' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.fieldErrors).sort()).toEqual(['name', 'phone']);
  });

  it('필수 동의 하나라도 빠지면 넘기지 않는다', () => {
    for (const agreements of [
      { staff: false, privacy: true },
      { staff: true, privacy: false },
    ]) {
      expect(validateInviteAccount({ ...FILLED, agreements })).toEqual({
        ok: false,
        fieldErrors: { agreements: AGREEMENTS_MISSING },
      });
    }
  });
});

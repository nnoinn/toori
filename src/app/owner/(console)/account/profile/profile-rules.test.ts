// 초대를 받고 들어간 뒤 갈 곳과 프로필 단계 주소 (S-415, 12/20 nnoinn, #795, MEMBER-03)

import { describe, expect, it } from 'vitest';

import {
  AFTER_PROFILE_PATH,
  afterAcceptPath,
  isWelcomeStep,
  MY_PROFILE_WELCOME_PATH,
} from './profile-rules';

describe('afterAcceptPath', () => {
  it('디자이너로 들어오면(매니저 권한을 같이 받아도) 내 프로필 단계로 간다', () => {
    expect(afterAcceptPath(true)).toBe(MY_PROFILE_WELCOME_PATH);
    expect(MY_PROFILE_WELCOME_PATH).toBe('/owner/account/profile?welcome=1');
  });

  it('매니저로만 들어오면 프로필 단계 없이 원장님 화면으로 간다', () => {
    expect(afterAcceptPath(false)).toBe(AFTER_PROFILE_PATH);
    expect(AFTER_PROFILE_PATH).toBe('/owner');
  });
});

describe('isWelcomeStep', () => {
  it('?welcome=1 일 때만 들어가자마자 보는 단계다', () => {
    expect(isWelcomeStep('1')).toBe(true);
    expect(isWelcomeStep(undefined)).toBe(false);
    expect(isWelcomeStep('0')).toBe(false);
    expect(isWelcomeStep(['1', '1'])).toBe(false);
  });
});

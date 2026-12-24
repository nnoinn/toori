// 샵이 없는 원장님 쪽 계정의 화면(/owner/start)을 누구에게 보여 주는지. 근거는 docs/stage3-spec.md S-415 '샵이 없는 원장님 쪽 계정'

import { describe, expect, it } from 'vitest';

import { ownerStartRedirect } from './start-rules';

describe('ownerStartRedirect', () => {
  it('샵이 없는 원장님 쪽 계정에게만 보여 준다', () => {
    expect(ownerStartRedirect({ mode: 'owner', ownerId: 'o1', shopId: null })).toBeNull();
  });

  it('샵이 있으면 원장님 화면으로 보낸다', () => {
    expect(ownerStartRedirect({ mode: 'owner', ownerId: 'o1', shopId: 's1' })).toBe('/owner');
  });

  it('원장님 쪽 계정이 없으면 원장님 가입으로 보낸다', () => {
    expect(ownerStartRedirect({ mode: 'owner', ownerId: null, shopId: null })).toBe('/owner/join');
  });

  it('로그인하지 않았거나 고객으로 들어와 있으면 원장님 로그인으로 보낸다', () => {
    const login = '/login?mode=owner&next=%2Fowner%2Fstart';
    expect(ownerStartRedirect(null)).toBe(login);
    expect(ownerStartRedirect({ mode: 'customer', ownerId: 'o1', shopId: null })).toBe(login);
  });
});

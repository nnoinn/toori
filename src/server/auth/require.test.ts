// 권한 확인 함수가 #47 2장의 실패 코드와 S-415 권한 표(원장님·매니저·디자이너)대로 판단하는지 확인한다.
// 로그인한 사람은 가짜로 넣는다(DB 없이 돈다).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountMode } from './account-mode';
import type { CurrentAccount } from './current-account';
import {
  requireAccount,
  requireAdmin,
  requireCustomer,
  requireManager,
  requireMember,
  requireOwner,
  requireOwnerAccount,
  requireSessionUser,
  requireShopManager,
  requireShopMember,
  requireShopOwner,
} from './require';

const current = vi.hoisted(() => ({ account: null as CurrentAccount | null, unchecked: false }));
vi.mock('./current-account', () => ({
  checkCurrentAccount: async () => ({ ...current }),
  checkSessionUser: async () => ({
    user: current.account && { userId: current.account.userId, name: null },
    unchecked: current.unchecked,
  }),
}));

/** 로그인 때 고른 계정(account_mode 쿠키). 로그인이 풀려도 남는다. null이면 쿠키가 없다 */
const cookie = vi.hoisted(() => ({ mode: null as string | null }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'account_mode' && cookie.mode !== null ? { value: cookie.mode } : undefined,
  }),
}));

const SHOP = 'shop-1';

function account(extra: Partial<CurrentAccount> = {}): CurrentAccount {
  return {
    userId: 'user-1',
    email: 'someone@seed.test',
    mode: 'customer',
    customerId: null,
    ownerId: null,
    shopId: null,
    shopRole: null,
    designer: null,
    isAdmin: false,
    ...extra,
  };
}

const owner = (extra: Partial<CurrentAccount> = {}) =>
  account({ mode: 'owner', ownerId: 'owner-1', shopId: SHOP, shopRole: 'owner', ...extra });

const MINJI = { id: 'designer-1', name: '민지' };
const designer = () => owner({ ownerId: 'staff-1', shopRole: 'designer', designer: MINJI });
const manager = () => owner({ ownerId: 'staff-2', shopRole: 'manager' });

/** 실패 코드. 통과했으면 'ok' */
const codeOf = (result: { ok: true } | { ok: false; error: { code: string } }) =>
  result.ok ? 'ok' : result.error.code;

beforeEach(() => {
  current.account = null;
  current.unchecked = false;
  cookie.mode = null;
});

describe('로그인 서버가 답하지 않아 확인하지 못했을 때 (AUTH-26)', () => {
  it.each([
    ['requireAccount', () => requireAccount()],
    ['requireSessionUser', () => requireSessionUser()],
    ['requireCustomer', () => requireCustomer()],
    ['requireOwnerAccount', () => requireOwnerAccount()],
    ['requireOwner', () => requireOwner()],
    ['requireShopOwner', () => requireShopOwner(SHOP)],
    ['requireManager', () => requireManager()],
    ['requireShopManager', () => requireShopManager(SHOP)],
    ['requireMember', () => requireMember()],
    ['requireShopMember', () => requireShopMember(SHOP)],
    ['requireAdmin', () => requireAdmin()],
  ])('%s: 통과시키지 않고, 로그인하라고도 하지 않는다', async (_name, check) => {
    current.unchecked = true;
    expect(await check()).toEqual({
      ok: false,
      error: {
        code: 'LOGIN_UNCHECKED',
        message: '지금 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요',
      },
    });
  });
});

describe('로그인하지 않았을 때의 문구 (AUTH-35, #1238)', () => {
  const SIGNED_OUT = '로그인이 필요해요';
  const LOGIN_AGAIN = '다시 로그인해 주세요';
  const failed = (message: string) => ({ ok: false, error: { code: 'UNAUTHENTICATED', message } });
  const MODES: (AccountMode | null)[] = [null, 'customer', 'owner', 'admin'];

  it.each([
    ['requireCustomer', () => requireCustomer(), SIGNED_OUT],
    ['requireOwnerAccount', () => requireOwnerAccount(), LOGIN_AGAIN],
    ['requireOwner', () => requireOwner(), LOGIN_AGAIN],
    ['requireShopOwner', () => requireShopOwner(SHOP), LOGIN_AGAIN],
    ['requireManager', () => requireManager(), LOGIN_AGAIN],
    ['requireShopManager', () => requireShopManager(SHOP), LOGIN_AGAIN],
    ['requireMember', () => requireMember(), LOGIN_AGAIN],
    ['requireShopMember', () => requireShopMember(SHOP), LOGIN_AGAIN],
    ['requireAdmin', () => requireAdmin(), LOGIN_AGAIN],
  ])('%s: 쿠키와 상관없이 그 함수를 쓰는 화면에 맞는다', async (_name, check, message) => {
    for (const mode of MODES) {
      cookie.mode = mode;
      expect(await check(), String(mode)).toEqual(failed(message));
    }
  });

  it.each([
    ['requireAccount', () => requireAccount()],
    ['requireSessionUser', () => requireSessionUser()],
  ])('%s: 손님과 원장님이 같이 쓰므로 로그인 때 고른 계정에 맞는다', async (_name, check) => {
    const messages = [];
    for (const mode of MODES) {
      cookie.mode = mode;
      const result = await check();
      messages.push(result.ok || result.error.message);
    }
    expect(messages).toEqual([SIGNED_OUT, SIGNED_OUT, LOGIN_AGAIN, LOGIN_AGAIN]);
  });
});

describe('requireAccount·requireSessionUser', () => {
  it('로그인하지 않았으면 UNAUTHENTICATED, 했으면 계정 종류와 상관없이 그 사람을 돌려준다', async () => {
    expect(codeOf(await requireAccount())).toBe('UNAUTHENTICATED');
    expect(codeOf(await requireSessionUser())).toBe('UNAUTHENTICATED');

    current.account = owner();
    expect(await requireAccount()).toEqual({ ok: true, data: owner() });
    expect(await requireSessionUser()).toEqual({
      ok: true,
      data: { userId: 'user-1', name: null },
    });
  });
});

describe('requireCustomer', () => {
  it('로그인하지 않았으면 UNAUTHENTICATED', async () => {
    expect(await requireCustomer()).toEqual({
      ok: false,
      error: { code: 'UNAUTHENTICATED', message: '로그인이 필요해요' },
    });
  });

  it('원장님 모드면 WRONG_MODE(고객 계정으로 바꾸라는 문구)', async () => {
    current.account = owner({ customerId: 'customer-1' });
    expect(await requireCustomer()).toEqual({
      ok: false,
      error: { code: 'WRONG_MODE', message: '고객 계정으로 바꿔서 이용해 주세요' },
    });
  });

  it('고객 모드인데 고객 계정이 없으면 NO_CUSTOMER_ACCOUNT', async () => {
    current.account = account();
    const result = await requireCustomer();
    expect(result.ok || result.error.code).toBe('NO_CUSTOMER_ACCOUNT');
  });

  it('고객 계정이 있으면 userId·customerId를 돌려준다', async () => {
    current.account = account({ customerId: 'customer-1' });
    expect(await requireCustomer()).toEqual({
      ok: true,
      data: { userId: 'user-1', customerId: 'customer-1' },
    });
  });
});

describe('requireOwner', () => {
  it('로그인하지 않았으면 UNAUTHENTICATED', async () => {
    const result = await requireOwner();
    expect(result.ok || result.error.code).toBe('UNAUTHENTICATED');
  });

  it('고객 모드면 WRONG_MODE(원장님 계정으로 로그인하라는 문구)', async () => {
    current.account = account({ customerId: 'customer-1', ownerId: 'owner-1', shopId: SHOP });
    expect(await requireOwner()).toEqual({
      ok: false,
      error: { code: 'WRONG_MODE', message: '원장님 계정으로 로그인해 주세요' },
    });
  });

  it('원장님 모드인데 원장님 쪽 계정이 없으면 NO_OWNER_ACCOUNT, 계정은 있는데 샵이 없으면 NO_SHOP(S-415)', async () => {
    current.account = account({ mode: 'owner' });
    expect(codeOf(await requireOwner())).toBe('NO_OWNER_ACCOUNT');

    current.account = owner({ shopId: null, shopRole: null });
    expect(codeOf(await requireOwner())).toBe('NO_SHOP');
    expect(codeOf(await requireMember())).toBe('NO_SHOP');
  });

  it('원장님 계정이 있으면 userId·ownerId·shopId를 돌려준다', async () => {
    current.account = owner();
    expect(await requireOwner()).toEqual({
      ok: true,
      data: { userId: 'user-1', ownerId: 'owner-1', shopId: SHOP },
    });
  });
});

describe('requireShopOwner', () => {
  it('내 샵이면 통과한다', async () => {
    current.account = owner();
    const result = await requireShopOwner(SHOP);
    expect(result.ok && result.data.shopId).toBe(SHOP);
  });

  it('다른 샵이면 FORBIDDEN', async () => {
    current.account = owner();
    expect(await requireShopOwner('shop-2')).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: '접근 권한이 없어요' },
    });
  });

  it('원장님 확인에서 먼저 실패하면 그 코드를 그대로 돌려준다', async () => {
    current.account = account({ customerId: 'customer-1' });
    const result = await requireShopOwner(SHOP);
    expect(result.ok || result.error.code).toBe('WRONG_MODE');
  });
});

describe('역할마다 통과하는 함수 (S-415 권한 표, MEMBER-08)', () => {
  it.each([
    ['원장님', () => owner(), { owner: 'ok', manager: 'ok', member: 'ok' }],
    ['매니저', manager, { owner: 'OWNER_ONLY', manager: 'ok', member: 'ok' }],
    ['디자이너', designer, { owner: 'OWNER_ONLY', manager: 'MANAGER_ONLY', member: 'ok' }],
  ])('%s', async (_, who, expected) => {
    current.account = who();
    expect({
      owner: codeOf(await requireOwner()),
      manager: codeOf(await requireManager()),
      member: codeOf(await requireMember()),
    }).toEqual(expected);
    expect({
      owner: codeOf(await requireShopOwner(SHOP)),
      manager: codeOf(await requireShopManager(SHOP)),
      member: codeOf(await requireShopMember(SHOP)),
    }).toEqual(expected);
    // 다른 샵은 역할과 상관없이 모두 막는다
    for (const check of [requireShopOwner, requireShopManager, requireShopMember]) {
      expect(codeOf(await check('shop-2'))).toBe('FORBIDDEN');
    }
  });

  it('고객 모드면 샵 연결이 있어도 모두 WRONG_MODE', async () => {
    current.account = { ...manager(), mode: 'customer' };
    for (const check of [requireOwner, requireManager, requireMember]) {
      expect(codeOf(await check())).toBe('WRONG_MODE');
    }
  });

  it('역할과 연결된 디자이너를 돌려준다. 원장님과 매니저만인 계정은 designerId가 null', async () => {
    current.account = designer();
    expect(await requireShopMember(SHOP)).toEqual({
      ok: true,
      data: {
        userId: 'user-1',
        ownerId: 'staff-1',
        shopId: SHOP,
        role: 'designer',
        designerId: 'designer-1',
      },
    });
    current.account = manager();
    expect(await requireManager()).toMatchObject({
      data: { role: 'manager', designerId: null },
    });
    current.account = owner();
    expect(await requireMember()).toMatchObject({ data: { role: 'owner', designerId: null } });
  });

  it('막힌 이유를 화면 문구로 알린다', async () => {
    current.account = designer();
    expect(await requireOwner()).toMatchObject({ error: { message: '원장님만 할 수 있어요' } });
    expect(await requireManager()).toMatchObject({
      error: { message: '원장님이나 매니저만 할 수 있어요' },
    });
  });
});

describe('requireOwnerAccount', () => {
  it('원장님 쪽 계정이면 역할과 상관없이, 샵이 없어도 통과한다. 샵이 없으면 shopId와 role이 null이다', async () => {
    const of = async (who: CurrentAccount) => {
      current.account = who;
      return requireOwnerAccount();
    };
    const data = (ownerId: string, shopId: string | null, role: string | null) => ({
      ok: true,
      data: { userId: 'user-1', ownerId, shopId, role },
    });
    expect(await of(owner())).toEqual(data('owner-1', SHOP, 'owner'));
    expect(await of(manager())).toEqual(data('staff-2', SHOP, 'manager'));
    expect(await of(designer())).toEqual(data('staff-1', SHOP, 'designer'));
    expect(await of(owner({ shopId: null, shopRole: null }))).toEqual(data('owner-1', null, null));
  });

  it('로그인하지 않았거나 고객 모드거나 원장님 쪽 계정이 없으면 막는다', async () => {
    expect(codeOf(await requireOwnerAccount())).toBe('UNAUTHENTICATED');
    current.account = { ...designer(), mode: 'customer' };
    expect(codeOf(await requireOwnerAccount())).toBe('WRONG_MODE');
    current.account = account({ mode: 'owner' });
    expect(codeOf(await requireOwnerAccount())).toBe('NO_OWNER_ACCOUNT');
  });
});

describe('requireAdmin', () => {
  it('로그인하지 않았으면 UNAUTHENTICATED, 관리자가 아니면 FORBIDDEN', async () => {
    let result = await requireAdmin();
    expect(result.ok || result.error.code).toBe('UNAUTHENTICATED');

    current.account = owner();
    result = await requireAdmin();
    expect(result.ok || result.error.code).toBe('FORBIDDEN');
  });

  it('운영자 모드로 들어온 관리자만 통과하고, 고객·원장님으로 들어와 있으면 관리자여도 FORBIDDEN(#372, AUTH-03)', async () => {
    current.account = account({ mode: 'admin', isAdmin: true });
    expect(await requireAdmin()).toEqual({ ok: true, data: { userId: 'user-1' } });

    current.account = owner({ isAdmin: true });
    let result = await requireAdmin();
    expect(result.ok || result.error.code).toBe('FORBIDDEN');
    current.account = account({ isAdmin: true });
    result = await requireAdmin();
    expect(result.ok || result.error.code).toBe('FORBIDDEN');
    // 운영자 모드여도 운영자 권한이 없으면 막는다(쿠키만 믿지 않는다)
    current.account = account({ mode: 'admin', isAdmin: false });
    result = await requireAdmin();
    expect(result.ok || result.error.code).toBe('FORBIDDEN');
  });
});

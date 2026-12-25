// 화면용 권한 확인이 실패 코드별로 #47 3장의 화면으로 보내는지 확인한다(DB 없이 돈다).
// next/navigation의 redirect·notFound는 보낼 주소를 담은 에러를 던지는 가짜로 바꾼다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CurrentAccount } from './current-account';
import {
  ensureAdminPage,
  ensureCustomerPage,
  ensureManagerPage,
  ensureMemberPage,
  ensureOwnerPage,
} from './pages';

const current = vi.hoisted(() => ({ account: null as CurrentAccount | null, unchecked: false }));
vi.mock('./current-account', () => ({
  checkCurrentAccount: async () => ({ ...current }),
  LoginUncheckedError: class extends Error {
    message = 'login unchecked';
  },
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  notFound: () => {
    throw new Error('notFound');
  },
}));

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

/** 샵에 연결된 계정 */
const member = (shopRole: NonNullable<CurrentAccount['shopRole']>) =>
  account({
    mode: 'owner',
    ownerId: 'owner-1',
    shopId: 'shop-1',
    shopRole,
    designer: shopRole === 'designer' ? { id: 'designer-1', name: '민지' } : null,
  });

beforeEach(() => {
  current.account = null;
  current.unchecked = false;
});

describe('로그인 서버가 답하지 않아 확인하지 못했을 때 (AUTH-26)', () => {
  it.each([
    ['고객', () => ensureCustomerPage('/home')],
    ['원장님', () => ensureOwnerPage('/owner')],
    ['원장님·매니저', () => ensureManagerPage('/owner')],
    ['샵에 연결된 모두', () => ensureMemberPage('/owner')],
    ['운영자', () => ensureAdminPage()],
  ])(
    '%s 화면: 로그인 화면이나 404로 보내지 않고 오류 화면이 나오게 던진다',
    async (_who, ensurePage) => {
      current.unchecked = true;
      await expect(ensurePage()).rejects.toThrow('login unchecked');
    },
  );
});

describe('ensureOwnerPage', () => {
  it('로그인하지 않았으면 원장님 토글로 로그인 화면에 보내고, 돌아올 주소를 붙인다', async () => {
    await expect(ensureOwnerPage('/owner/slots')).rejects.toThrow(
      'redirect:/login?mode=owner&next=%2Fowner%2Fslots',
    );
  });

  it('고객 모드여도 원장님 토글로 로그인 화면에 보낸다', async () => {
    current.account = account({ customerId: 'customer-1' });
    await expect(ensureOwnerPage('/owner')).rejects.toThrow(
      'redirect:/login?mode=owner&next=%2Fowner',
    );
  });

  it('다른 사이트 주소는 돌아올 주소로 쓰지 않는다(기본 /owner)', async () => {
    await expect(ensureOwnerPage('//evil.example')).rejects.toThrow(
      'redirect:/login?mode=owner&next=%2Fowner',
    );
  });

  it('원장님 계정이 없으면 원장님 가입 화면으로 보낸다', async () => {
    current.account = account({ mode: 'owner' });
    await expect(ensureOwnerPage('/owner')).rejects.toThrow('redirect:/owner/join');
  });

  it('원장님이면 userId·ownerId·shopId를 돌려준다', async () => {
    current.account = member('owner');
    expect(await ensureOwnerPage('/owner')).toEqual({
      userId: 'user-1',
      ownerId: 'owner-1',
      shopId: 'shop-1',
    });
  });
});

describe('샵에 연결된 계정의 화면 (S-415)', () => {
  const PAGES = [ensureOwnerPage, ensureManagerPage, ensureMemberPage];

  it('원장님 쪽 계정은 있는데 샵이 없으면 고르는 화면으로 보낸다', async () => {
    current.account = account({ mode: 'owner', ownerId: 'owner-1' });
    for (const ensure of PAGES) {
      await expect(ensure('/owner')).rejects.toThrow('redirect:/owner/start');
    }
  });

  it('원장님 쪽 계정이 없으면 가입 화면으로, 로그인하지 않았으면 로그인 화면으로 보낸다', async () => {
    for (const ensure of PAGES) {
      current.account = account({ mode: 'owner' });
      await expect(ensure('/owner')).rejects.toThrow('redirect:/owner/join');
      current.account = null;
      await expect(ensure('/owner')).rejects.toThrow('redirect:/login?mode=owner&next=%2Fowner');
    }
  });

  it('볼 수 없는 역할이면 다른 곳으로 보내지 않고 접근 권한이 없다는 화면(notFound)을 보여준다', async () => {
    current.account = member('designer');
    await expect(ensureOwnerPage('/owner/settlements')).rejects.toThrow('notFound');
    await expect(ensureManagerPage('/owner/settings/menu')).rejects.toThrow('notFound');
    expect(await ensureMemberPage('/owner')).toMatchObject({
      role: 'designer',
      designerId: 'designer-1',
    });

    current.account = member('manager');
    await expect(ensureOwnerPage('/owner/settlements')).rejects.toThrow('notFound');
    expect(await ensureManagerPage('/owner/settings/menu')).toMatchObject({ role: 'manager' });
  });
});

describe('ensureCustomerPage', () => {
  it('로그인하지 않았거나 원장님 모드면 고객 토글로 로그인 화면에 보낸다', async () => {
    await expect(ensureCustomerPage('/reservations')).rejects.toThrow(
      'redirect:/login?mode=customer&next=%2Freservations',
    );

    current.account = account({ mode: 'owner', customerId: 'customer-1' });
    await expect(ensureCustomerPage('/reservations')).rejects.toThrow(
      'redirect:/login?mode=customer&next=%2Freservations',
    );
  });

  it('고객 계정이 없으면 약관 화면으로 보내고, 돌아올 주소를 붙인다', async () => {
    current.account = account();
    await expect(ensureCustomerPage('/slots/abc')).rejects.toThrow(
      'redirect:/join?next=%2Fslots%2Fabc',
    );
  });

  it('고객이면 userId·customerId를 돌려준다', async () => {
    current.account = account({ customerId: 'customer-1' });
    expect(await ensureCustomerPage('/')).toEqual({ userId: 'user-1', customerId: 'customer-1' });
  });
});

describe('ensureAdminPage', () => {
  it('관리자가 아니면 404를 보여준다', async () => {
    await expect(ensureAdminPage()).rejects.toThrow('notFound');

    current.account = account({ customerId: 'customer-1' });
    await expect(ensureAdminPage()).rejects.toThrow('notFound');
  });

  it('운영자 모드로 들어온 관리자면 userId를 돌려주고, 고객 모드면 관리자여도 404(#372)', async () => {
    current.account = account({ mode: 'admin', isAdmin: true });
    expect(await ensureAdminPage()).toEqual({ userId: 'user-1' });
    current.account = account({ isAdmin: true });
    await expect(ensureAdminPage()).rejects.toThrow('notFound');
  });
});

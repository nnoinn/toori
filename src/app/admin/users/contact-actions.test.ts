// 운영자 [번호 보기](#360 4번). 운영자만 받아 오고, 받아 올 때마다 열람 기록(contact_reveal)을 남기는지 본다. DB와 로그인은 가짜로 바꾼다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import {
  revealCustomerContact,
  revealOwnerContact,
  revealShopMemberContact,
  revealShopOwnerContact,
} from './contact-actions';

const CUSTOMER = '3b1557e8-0000-4000-8000-000000000001';
const SHOP = '3b1557e8-0000-4000-8000-000000000002';
const OWNER = '3b1557e8-0000-4000-8000-000000000003';
const MEMBER = '3b1557e8-0000-4000-8000-000000000004';

const state = vi.hoisted(() => ({
  auth: null as unknown,
  customer: null as { email: string; phone: string | null } | null,
  owner: null as { ownerId: string; phone: string } | null,
  ownerAccount: null as { email: string | null; phone: string | null } | null,
  ownerAccountReads: [] as unknown[],
  member: null as { ownerId: string; phone: string | null } | null,
  memberReads: [] as unknown[],
  logError: null as Error | null,
  logs: [] as unknown[],
}));

vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/admin/access-log', () => ({
  recordAdminAccess: async (adminId: string, access: unknown) => {
    if (state.logError) throw state.logError;
    state.logs.push({ adminId, access });
  },
}));
vi.mock('./contact-queries', () => ({
  selectCustomerContact: async () => state.customer,
  selectOwnerContact: async (_db: unknown, ownerId: unknown) => {
    state.ownerAccountReads.push(ownerId);
    return state.ownerAccount;
  },
  selectShopOwnerContact: async () => state.owner,
  // 어떤 연결을 찾는지는 shops/member-queries.db.test.ts가 실제 DB로 본다
  selectShopMemberContact: async (_db: unknown, input: unknown) => {
    state.memberReads.push(input);
    return state.member;
  },
}));

beforeEach(() => {
  state.auth = ok({ userId: 'admin-1' });
  state.customer = { email: 'abcdef@gmail.com', phone: '010-1234-5678' };
  state.owner = { ownerId: OWNER, phone: '010-9876-5432' };
  state.ownerAccount = { email: 'owner1@gmail.com', phone: '010-7777-8888' };
  state.ownerAccountReads = [];
  state.member = { ownerId: OWNER, phone: '010-5555-6666' };
  state.memberReads = [];
  state.logError = null;
  state.logs = [];
});

describe('revealCustomerContact', () => {
  it('운영자에게 고객 이메일·휴대폰 전체를 주고 열람 기록(contact_reveal)을 남긴다', async () => {
    expect(await revealCustomerContact(CUSTOMER)).toEqual(
      ok({ phone: '010-1234-5678', email: 'abcdef@gmail.com' }),
    );
    expect(state.logs).toEqual([
      {
        adminId: 'admin-1',
        access: {
          action: 'contact_reveal',
          targetType: 'customer',
          targetId: CUSTOMER,
          path: `/admin/users/customers/${CUSTOMER}`,
        },
      },
    ]);
  });

  it('운영자가 아니거나 없는 고객이면 주지 않고 기록도 남기지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '운영자만 볼 수 있어요');
    expect((await revealCustomerContact(CUSTOMER)).ok).toBe(false);
    state.auth = ok({ userId: 'admin-1' });
    expect((await revealCustomerContact('not-a-uuid')).ok).toBe(false);
    state.customer = null;
    expect((await revealCustomerContact(CUSTOMER)).ok).toBe(false);
    expect(state.logs).toEqual([]);
  });
});

describe('revealOwnerContact (#1075)', () => {
  it('운영자에게 원장님 이메일·휴대폰 전체를 주고, 그 계정을 대상으로 열람 기록을 남긴다', async () => {
    expect(await revealOwnerContact(OWNER)).toEqual(
      ok({ phone: '010-7777-8888', email: 'owner1@gmail.com' }),
    );
    expect(state.ownerAccountReads).toEqual([OWNER]);
    expect(state.logs).toEqual([
      {
        adminId: 'admin-1',
        access: {
          action: 'contact_reveal',
          targetType: 'owner',
          targetId: OWNER,
          path: `/admin/users/owners/${OWNER}`,
        },
      },
    ]);
  });

  it('운영자가 아니면 원장님 연락처를 읽지도 않고 기록도 남기지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '운영자만 볼 수 있어요');
    expect(await revealOwnerContact(OWNER)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(state.ownerAccountReads).toEqual([]);
    expect(state.logs).toEqual([]);
  });

  it('id 모양이 틀리거나 없는 원장님이면 주지 않고 기록도 남기지 않는다', async () => {
    expect((await revealOwnerContact('not-a-uuid')).ok).toBe(false);
    expect(state.ownerAccountReads).toEqual([]);
    state.ownerAccount = null;
    expect((await revealOwnerContact(OWNER)).ok).toBe(false);
    expect(state.logs).toEqual([]);
  });

  it('열람 기록을 남기지 못하면 원장님 연락처를 주지 않는다', async () => {
    state.logError = new Error('기록 실패');
    await expect(revealOwnerContact(OWNER)).rejects.toThrow('기록 실패');
  });
});

describe('revealShopOwnerContact', () => {
  it('입점 심사 화면의 원장님 휴대폰을 주고, 원장님을 대상으로 열람 기록을 남긴다', async () => {
    expect(await revealShopOwnerContact(SHOP)).toEqual(ok({ phone: '010-9876-5432', email: null }));
    expect(state.logs).toEqual([
      {
        adminId: 'admin-1',
        access: {
          action: 'contact_reveal',
          targetType: 'owner',
          targetId: OWNER,
          path: `/admin/shops/${SHOP}`,
        },
      },
    ]);
  });

  it('운영자가 아니면 원장님 휴대폰을 주지 않고 기록도 남기지 않는다(권한 점검 1장)', async () => {
    state.auth = fail('FORBIDDEN', '운영자만 볼 수 있어요');
    expect(await revealShopOwnerContact(SHOP)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(state.logs).toEqual([]);
  });

  it('없는 샵이면 주지 않고 기록도 남기지 않는다', async () => {
    state.owner = null;
    expect((await revealShopOwnerContact(SHOP)).ok).toBe(false);
    expect(state.logs).toEqual([]);
  });
});

describe('revealShopMemberContact (S-415)', () => {
  it('그 샵에 연결된 디자이너·매니저의 휴대폰을 주고, 그 계정을 대상으로 열람 기록을 남긴다', async () => {
    expect(await revealShopMemberContact(SHOP, MEMBER)).toEqual(
      ok({ phone: '010-5555-6666', email: null }),
    );
    expect(state.memberReads).toEqual([{ shopId: SHOP, memberId: MEMBER }]);
    expect(state.logs).toEqual([
      {
        adminId: 'admin-1',
        access: {
          action: 'contact_reveal',
          targetType: 'owner',
          targetId: OWNER,
          path: `/admin/shops/${SHOP}`,
        },
      },
    ]);
  });

  it('운영자가 아니면 디자이너·매니저 휴대폰을 읽지도 않고 기록도 남기지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '운영자만 볼 수 있어요');
    expect(await revealShopMemberContact(SHOP, MEMBER)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(state.memberReads).toEqual([]);
    expect(state.logs).toEqual([]);
  });

  it('id 모양이 틀리거나 그 샵의 연결이 아니면 주지 않고 기록도 남기지 않는다', async () => {
    expect((await revealShopMemberContact('not-a-uuid', MEMBER)).ok).toBe(false);
    expect((await revealShopMemberContact(SHOP, 'not-a-uuid')).ok).toBe(false);
    expect(state.memberReads).toEqual([]);
    state.member = null;
    expect((await revealShopMemberContact(SHOP, MEMBER)).ok).toBe(false);
    expect(state.logs).toEqual([]);
  });

  it('열람 기록을 남기지 못하면 번호를 주지 않는다', async () => {
    state.logError = new Error('기록 실패');
    await expect(revealShopMemberContact(SHOP, MEMBER)).rejects.toThrow('기록 실패');
  });
});

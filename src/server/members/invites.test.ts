// 초대 링크 서버 함수 (S-415, 연결 34 #898). 권한·입력 확인과 무엇을 넘기는지만 본다. 로그인·DB는 가짜다.
// DB에 실제로 바뀌는 모양은 invite-store.db.test.ts가 확인한다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { MEMBER_ERRORS } from './errors';
import { hashInviteToken, newInviteToken } from './invite-token';
import {
  acceptShopInvite,
  cancelShopInvite,
  createShopInvite,
  listShopMembers,
  readShopInvite,
} from './invites';

const SHOP_ID = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const DESIGNER_ID = '3c4d5e6f-7081-4923-ab4c-5d6e7f809102';
const INVITE_ID = '4d5e6f70-8192-4a34-bc5d-6e7f80910213';
const NOW = new Date('2026-12-18T03:00:00Z');
const EXPIRES = new Date('2026-12-25T03:00:00Z');

const state = vi.hoisted(() => ({
  requireShopOwner: vi.fn(),
  account: null as unknown,
  sessionUser: null as unknown,
  origin: null as string | null,
  insertShopInvite: vi.fn(),
  cancelShopInviteInDb: vi.fn(),
  selectShopMembersView: vi.fn(),
  selectShopInvite: vi.fn(),
  selectOwnerName: vi.fn(),
  hasRestorableWithdrawal: vi.fn(),
  acceptInviteInDb: vi.fn(),
  notifyMemberJoined: vi.fn(),
  recordShopActions: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(state.origin ? { origin: state.origin } : {}),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: async (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/auth', () => ({
  requireShopOwner: state.requireShopOwner,
  getCheckedAccount: async () => state.account,
  requireAccount: async () =>
    state.account ? ok(state.account) : fail('UNAUTHENTICATED', '로그인이 필요해요'),
}));
vi.mock('@/server/auth/current-account', () => ({
  getSessionUser: async () => state.sessionUser,
}));
vi.mock('@/server/accounts/withdrawal-restore-store', () => ({
  hasRestorableWithdrawal: state.hasRestorableWithdrawal,
}));
vi.mock('@/server/notifications/alerts', () => ({ notifyMemberJoined: state.notifyMemberJoined }));
vi.mock('@/server/shop-actions', () => ({ recordShopActions: state.recordShopActions }));
vi.mock('./accept-store', () => ({ acceptInviteInDb: state.acceptInviteInDb }));
vi.mock('./invite-store', () => ({
  insertShopInvite: state.insertShopInvite,
  cancelShopInviteInDb: state.cancelShopInviteInDb,
  selectShopMembersView: state.selectShopMembersView,
  selectShopInvite: state.selectShopInvite,
  selectOwnerName: state.selectOwnerName,
}));

const FORBIDDEN = fail('FORBIDDEN', '접근 권한이 없어요');
const OWNER_ONLY = fail('OWNER_ONLY', '원장님만 할 수 있어요');

beforeEach(() => {
  vi.clearAllMocks();
  state.requireShopOwner.mockResolvedValue(
    ok({ userId: 'user-1', ownerId: 'owner-1', shopId: SHOP_ID }),
  );
  state.origin = 'https://toori.test';
  state.account = null;
  state.sessionUser = null;
  state.insertShopInvite.mockResolvedValue(ok({ inviteId: INVITE_ID, expiresAt: EXPIRES }));
  state.cancelShopInviteInDb.mockResolvedValue(ok(null));
  state.selectShopMembersView.mockResolvedValue({ members: [], openInvites: [] });
  state.selectShopInvite.mockResolvedValue({
    inviteId: INVITE_ID,
    shopId: SHOP_ID,
    shopName: '샘플 헤어',
    designerId: DESIGNER_ID,
    designerName: '민지',
    grantManager: false,
    expiresAt: EXPIRES,
  });
  state.selectOwnerName.mockResolvedValue('민지 계정');
  state.hasRestorableWithdrawal.mockResolvedValue(false);
  state.acceptInviteInDb.mockResolvedValue(ok({ shopId: SHOP_ID, memberId: 'member-1' }));
});

describe('샵 작업 기록 (MEMBER-18)', () => {
  const owner = { userId: 'user-1', ownerId: 'owner-1', shopId: SHOP_ID, role: 'owner' };

  it('초대 링크를 만들거나 취소하면 한 줄씩 남긴다. 링크 주소와 토큰은 남기지 않는다', async () => {
    const input = { designerId: DESIGNER_ID, grantManager: true };
    const created = await createShopInvite(SHOP_ID, input);
    await cancelShopInvite(SHOP_ID, INVITE_ID);
    expect(state.recordShopActions.mock.calls).toEqual([
      ['tx', owner, [{ action: 'member.invite', targetId: INVITE_ID, detail: input }]],
      ['tx', owner, [{ action: 'member.invite_cancel', targetId: INVITE_ID }]],
    ]);
    const token = created.ok ? created.data.url.split('/').at(-1)! : '';
    const records = JSON.stringify(state.recordShopActions.mock.calls);
    expect(token).not.toBe('');
    expect(records).not.toContain(token);
    expect(records).not.toContain(hashInviteToken(token));
  });

  it('만들지 못했거나 이미 닫힌 링크면 남기지 않는다', async () => {
    state.insertShopInvite.mockResolvedValueOnce(
      fail('DESIGNER_CONNECTED', MEMBER_ERRORS.DESIGNER_CONNECTED),
    );
    await createShopInvite(SHOP_ID, { designerId: DESIGNER_ID, grantManager: false });
    state.cancelShopInviteInDb.mockResolvedValueOnce(
      fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_ALREADY_CLOSED),
    );
    await cancelShopInvite(SHOP_ID, INVITE_ID);
    expect(state.recordShopActions).not.toHaveBeenCalled();
  });
});

describe('createShopInvite', () => {
  it('원장님 확인이 실패하면 그대로 돌려주고 저장하지 않는다(매니저·디자이너·남의 샵)', async () => {
    for (const denied of [OWNER_ONLY, FORBIDDEN]) {
      state.requireShopOwner.mockResolvedValueOnce(denied);
      expect(
        await createShopInvite(SHOP_ID, { designerId: DESIGNER_ID, grantManager: false }),
      ).toEqual(denied);
    }
    expect(state.requireShopOwner).toHaveBeenCalledWith(SHOP_ID);
    expect(state.insertShopInvite).not.toHaveBeenCalled();
  });

  it('디자이너 없이 매니저도 아니면, 디자이너 id 모양이 아니면 INVALID_INPUT', async () => {
    const invalid = fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
    expect(await createShopInvite(SHOP_ID, { designerId: null, grantManager: false })).toEqual(
      invalid,
    );
    expect(await createShopInvite(SHOP_ID, { designerId: 'x', grantManager: true })).toEqual(
      invalid,
    );
    expect(
      await createShopInvite(SHOP_ID, { designerId: DESIGNER_ID, grantManager: 'yes' as never }),
    ).toEqual(invalid);
    expect(state.insertShopInvite).not.toHaveBeenCalled();
  });

  it('토큰의 해시만 저장하고, 토큰은 돌려주는 주소에만 담는다', async () => {
    const result = await createShopInvite(SHOP_ID, { designerId: DESIGNER_ID, grantManager: true });
    expect(state.insertShopInvite).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      designerId: DESIGNER_ID,
      grantManager: true,
      createdBy: 'owner-1',
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      now: NOW,
    });
    const saved = state.insertShopInvite.mock.calls[0][1];
    expect(result).toEqual(
      ok({
        inviteId: INVITE_ID,
        expiresAt: EXPIRES,
        url: expect.stringMatching(/^https:\/\/toori\.test\/owner\/invite\/[A-Za-z0-9_-]{43}$/),
      }),
    );
    const token = result.ok ? result.data.url.split('/').at(-1)! : '';
    expect(hashInviteToken(token)).toBe(saved.tokenHash);
  });

  it('매니저만 초대도 만든다. 요청에 origin이 없으면 주소 뒷부분만 준다', async () => {
    state.origin = null;
    const result = await createShopInvite(SHOP_ID, { designerId: null, grantManager: true });
    expect(state.insertShopInvite.mock.calls[0][1]).toMatchObject({
      designerId: null,
      grantManager: true,
    });
    expect(result.ok && result.data.url).toMatch(/^\/owner\/invite\/[A-Za-z0-9_-]{43}$/);
  });

  it('저장이 막히면(승인 전 샵·연결된 디자이너 등) 그대로 돌려준다', async () => {
    const notApproved = fail('SHOP_NOT_APPROVED', MEMBER_ERRORS.SHOP_NOT_APPROVED);
    state.insertShopInvite.mockResolvedValueOnce(notApproved);
    expect(
      await createShopInvite(SHOP_ID, { designerId: DESIGNER_ID, grantManager: false }),
    ).toEqual(notApproved);
  });
});

describe('cancelShopInvite·listShopMembers', () => {
  it('원장님 확인이 실패하면 그대로 돌려주고 DB를 보지 않는다', async () => {
    state.requireShopOwner.mockResolvedValue(OWNER_ONLY);
    expect(await cancelShopInvite(SHOP_ID, INVITE_ID)).toEqual(OWNER_ONLY);
    expect(await listShopMembers(SHOP_ID)).toEqual(OWNER_ONLY);
    expect(state.cancelShopInviteInDb).not.toHaveBeenCalled();
    expect(state.selectShopMembersView).not.toHaveBeenCalled();
  });

  it('취소는 세션 샵과 링크 id로 하고, 링크 id 모양이 아니면 INVITE_CLOSED', async () => {
    expect(await cancelShopInvite(SHOP_ID, INVITE_ID)).toEqual(ok(null));
    expect(state.cancelShopInviteInDb).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      inviteId: INVITE_ID,
      now: NOW,
    });
    expect(await cancelShopInvite(SHOP_ID, 'x')).toEqual(
      fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_ALREADY_CLOSED),
    );
    expect(state.cancelShopInviteInDb).toHaveBeenCalledTimes(1);
  });

  it('목록은 그 샵 것을 지금 시각으로 읽는다', async () => {
    expect(await listShopMembers(SHOP_ID)).toEqual(ok({ members: [], openInvites: [] }));
    expect(state.selectShopMembersView).toHaveBeenCalledWith(expect.anything(), SHOP_ID, NOW);
  });
});

describe('readShopInvite', () => {
  const token = newInviteToken().token;
  const closed = fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED);
  const invite = {
    shopName: '샘플 헤어',
    designerName: '민지',
    grantManager: false,
    expiresAt: EXPIRES,
  };
  const owner = (extra: object) => ({
    userId: 'user-9',
    mode: 'owner',
    ownerId: 'owner-9',
    shopId: null,
    shopRole: null,
    ...extra,
  });

  it('토큰 모양이 아니면 DB를 보지 않고, 쓸 수 없는 링크면 이유를 나누지 않고 INVITE_CLOSED', async () => {
    expect(await readShopInvite('짧은값')).toEqual(closed);
    expect(state.selectShopInvite).not.toHaveBeenCalled();
    state.selectShopInvite.mockResolvedValueOnce(null);
    expect(await readShopInvite(token)).toEqual(closed);
    expect(state.selectShopInvite).toHaveBeenCalledWith(
      expect.anything(),
      hashInviteToken(token),
      NOW,
    );
  });

  it('로그인하지 않아도 샵 이름과 역할을 보여 주고 로그인을 안내한다', async () => {
    expect(await readShopInvite(token)).toEqual(
      ok({ ...invite, viewer: { state: 'login_required' } }),
    );
  });

  it('원장님 쪽 계정이 없으면 되살릴 계정이 있는지 보고, 없으면 간편 로그인 이름을 준다', async () => {
    state.account = owner({ ownerId: null });
    state.sessionUser = { userId: 'user-9', name: '간편 이름' };
    expect(await readShopInvite(token)).toEqual(
      ok({ ...invite, viewer: { state: 'needs_account', name: '간편 이름' } }),
    );
    expect(state.hasRestorableWithdrawal).toHaveBeenCalledWith(expect.anything(), {
      userId: 'user-9',
      accountType: 'owner',
      now: NOW,
    });
    state.hasRestorableWithdrawal.mockResolvedValue(true);
    const restorable = await readShopInvite(token);
    expect(restorable.ok && restorable.data.viewer).toMatchObject({
      state: 'blocked',
      code: 'WITHDRAWN_RESTORABLE',
    });
  });

  it('샵이 없는 원장님 쪽 계정은 그 계정 이름으로 바로 들어가기, 연결된 계정은 막는 이유를 준다', async () => {
    state.account = owner({});
    expect(await readShopInvite(token)).toEqual(
      ok({ ...invite, viewer: { state: 'ready', name: '민지 계정' } }),
    );
    expect(state.selectOwnerName).toHaveBeenCalledWith(expect.anything(), 'owner-9');

    state.account = owner({ shopId: SHOP_ID, shopRole: 'owner' });
    const own = await readShopInvite(token);
    expect(own.ok && own.data.viewer).toMatchObject({ state: 'blocked', code: 'OWN_SHOP' });
    expect(state.hasRestorableWithdrawal).not.toHaveBeenCalled();
  });

  it('고객 모드면 원장님 쪽 로그인을 안내하고 계정을 더 읽지 않는다', async () => {
    state.account = owner({ mode: 'customer', ownerId: null });
    expect(await readShopInvite(token)).toEqual(
      ok({ ...invite, viewer: { state: 'customer_mode' } }),
    );
    expect(state.hasRestorableWithdrawal).not.toHaveBeenCalled();
    expect(state.selectOwnerName).not.toHaveBeenCalled();
  });
});

describe('acceptShopInvite', () => {
  const { token, tokenHash } = newInviteToken();
  const account = (over: object = {}) => ({
    userId: 'user-9',
    mode: 'owner',
    ownerId: null,
    shopId: null,
    shopRole: null,
    ...over,
  });
  const person = {
    name: ' 김민지 ',
    phone: '01000000000',
    agreements: { staff: true, privacy: true },
  } as const;

  it('로그인하지 않았거나 고객·운영자로 들어와 있으면 막고 DB를 보지 않는다', async () => {
    expect(await acceptShopInvite(token, person)).toEqual(
      fail('UNAUTHENTICATED', '로그인이 필요해요'),
    );
    for (const mode of ['customer', 'admin']) {
      // 원장님 쪽 계정이 있어도 지금 고객으로 들어와 있으면 받을 수 없다
      state.account = account({ mode, ownerId: 'owner-9' });
      expect(await acceptShopInvite(token)).toEqual(
        fail('WRONG_MODE', '원장님 쪽으로 로그인해야 받을 수 있어요'),
      );
    }
    expect(state.acceptInviteInDb).not.toHaveBeenCalled();
  });

  it('토큰 모양이 아니면 INVITE_CLOSED', async () => {
    state.account = account({ ownerId: 'owner-9' });
    for (const bad of ['', 'abc', undefined as never]) {
      expect(await acceptShopInvite(bad)).toEqual(
        fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED),
      );
    }
    expect(state.acceptInviteInDb).not.toHaveBeenCalled();
  });

  it('계정을 만들 때 이름이 비었거나 휴대폰 번호가 아니면 INVALID_INPUT, 필수 동의가 빠지면 REQUIRED_TERMS_MISSING', async () => {
    state.account = account();
    const invalid = fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
    for (const bad of [
      { ...person, name: '  ' },
      { ...person, phone: '0310000000' },
      { ...person, phone: '전화번호' },
      { name: person.name, phone: person.phone } as never,
      null as never,
    ]) {
      expect(await acceptShopInvite(token, bad)).toEqual(invalid);
    }
    for (const agreements of [
      { staff: false, privacy: true },
      { staff: true, privacy: false },
    ]) {
      expect(await acceptShopInvite(token, { ...person, agreements: agreements as never })).toEqual(
        fail('REQUIRED_TERMS_MISSING', '필수 항목에 모두 동의해 주세요'),
      );
    }
    expect(state.acceptInviteInDb).not.toHaveBeenCalled();
  });

  it('이름의 앞뒤 빈칸을 빼고 번호 모양을 맞춰 넘기고, 들어오면 샵 id를 돌려주고 원장님에게 알린다', async () => {
    state.account = account();
    expect(await acceptShopInvite(token, person)).toEqual(ok({ shopId: SHOP_ID }));
    expect(state.acceptInviteInDb).toHaveBeenCalledWith('tx', {
      tokenHash,
      userId: 'user-9',
      newAccount: { name: '김민지', phone: '010-0000-0000' },
      now: NOW,
    });
    expect(state.notifyMemberJoined).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'member-1');
  });

  it('원장님 쪽 계정이 이미 있으면 넘어온 이름·번호를 쓰지 않는다', async () => {
    state.account = account({ ownerId: 'owner-9' });
    for (const given of [undefined, person, { ...person, name: '' }]) {
      expect(await acceptShopInvite(token, given)).toEqual(ok({ shopId: SHOP_ID }));
    }
    for (const [, input] of state.acceptInviteInDb.mock.calls) {
      expect(input).toMatchObject({ userId: 'user-9', newAccount: null });
    }
  });

  it('받지 못하면 그 이유를 그대로 돌려주고 알림을 보내지 않는다', async () => {
    state.account = account({ ownerId: 'owner-9' });
    const denied = fail('OTHER_SHOP_STAFF', MEMBER_ERRORS.OTHER_SHOP_STAFF);
    state.acceptInviteInDb.mockResolvedValueOnce(denied);
    expect(await acceptShopInvite(token)).toEqual(denied);
    expect(state.notifyMemberJoined).not.toHaveBeenCalled();
  });
});

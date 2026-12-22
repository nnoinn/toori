// 매니저 켜고 끄기·내보내기·나가기 서버 함수 (S-415, 연결 34 #898 ③). 권한·입력 확인과 무엇을 넘기고 누구에게 알리는지만 본다. 로그인·DB는 가짜다.
// DB에 실제로 바뀌는 모양은 end-store.db.test.ts, 실제 권한 확인까지 이은 흐름은 end-flow.db.test.ts가 확인한다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { MEMBER_ERRORS } from './errors';
import {
  leaveShop,
  listLeftDesigners,
  previewRemoveMember,
  removeMember,
  setMemberManager,
} from './members';

const SHOP_ID = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const MEMBER_ID = '5e6f7081-92a3-4b45-8d6e-7f8091021324';
const NOW = new Date('2026-12-20T03:00:00Z');

const state = vi.hoisted(() => ({
  requireShopOwner: vi.fn(),
  requireMember: vi.fn(),
  setMemberManagerInDb: vi.fn(),
  previewRemoveInDb: vi.fn(),
  removeMemberInDb: vi.fn(),
  leaveShopInDb: vi.fn(),
  selectLeftDesigners: vi.fn(),
  removeDesignerPhotos: vi.fn(),
  notifyMemberManagerChanged: vi.fn(),
  notifyMemberRemoved: vi.fn(),
  notifyMemberLeft: vi.fn(),
  recordShopActions: vi.fn(),
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: async (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/auth', () => ({
  requireShopOwner: state.requireShopOwner,
  requireMember: state.requireMember,
}));
vi.mock('@/server/designers/photos', () => ({
  removeDesignerPhotos: state.removeDesignerPhotos,
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyMemberManagerChanged: state.notifyMemberManagerChanged,
  notifyMemberRemoved: state.notifyMemberRemoved,
  notifyMemberLeft: state.notifyMemberLeft,
}));
vi.mock('@/server/shop-actions', () => ({ recordShopActions: state.recordShopActions }));
vi.mock('./end-store', () => ({
  setMemberManagerInDb: state.setMemberManagerInDb,
  previewRemoveInDb: state.previewRemoveInDb,
  removeMemberInDb: state.removeMemberInDb,
  leaveShopInDb: state.leaveShopInDb,
  selectLeftDesigners: state.selectLeftDesigners,
}));

const NOT_FOUND = fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);
const INVALID = fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
const stores = () => [
  state.setMemberManagerInDb,
  state.previewRemoveInDb,
  state.removeMemberInDb,
  state.selectLeftDesigners,
];
const alerts = () => [
  state.notifyMemberManagerChanged,
  state.notifyMemberRemoved,
  state.notifyMemberLeft,
];

beforeEach(() => {
  vi.resetAllMocks();
  state.requireShopOwner.mockResolvedValue(
    ok({ userId: 'owner-user', ownerId: 'owner-1', shopId: SHOP_ID }),
  );
  state.requireMember.mockResolvedValue(
    ok({
      userId: 'staff-user',
      ownerId: 'staff-1',
      shopId: SHOP_ID,
      role: 'designer',
      designerId: 'd-1',
    }),
  );
  state.setMemberManagerInDb.mockResolvedValue(ok({ changed: true }));
  state.previewRemoveInDb.mockResolvedValue(ok(null));
  state.removeMemberInDb.mockResolvedValue(ok({ photoPath: null, hiddenDesignerId: null }));
  state.leaveShopInDb.mockResolvedValue(ok({ memberId: MEMBER_ID }));
  state.selectLeftDesigners.mockResolvedValue([]);
});

describe('원장님만 하는 네 함수', () => {
  const callAll = (memberId: string) => [
    () => setMemberManager(SHOP_ID, memberId, true),
    () => previewRemoveMember(SHOP_ID, memberId),
    () => removeMember(SHOP_ID, memberId, { hideDesigner: false }),
  ];

  it('원장님 확인이 실패하면 그대로 돌려주고 DB를 보지 않는다(매니저·디자이너·남의 샵)', async () => {
    for (const denied of [
      fail('OWNER_ONLY', '원장님만'),
      fail('FORBIDDEN', '접근 권한이 없어요'),
    ]) {
      state.requireShopOwner.mockResolvedValue(denied);
      for (const call of [...callAll(MEMBER_ID), () => listLeftDesigners(SHOP_ID)]) {
        expect(await call()).toEqual(denied);
      }
    }
    expect(state.requireShopOwner).toHaveBeenCalledWith(SHOP_ID);
    for (const fn of [...stores(), ...alerts()]) expect(fn).not.toHaveBeenCalled();
  });

  it('연결 id 모양이 아니면 MEMBER_NOT_FOUND이고 DB를 보지 않는다', async () => {
    for (const call of callAll('x')) expect(await call()).toEqual(NOT_FOUND);
    for (const fn of stores()) expect(fn).not.toHaveBeenCalled();
  });

  it('나간 디자이너와 내보내기 미리보기는 세션 샵과 지금 시각으로 읽는다', async () => {
    expect(await listLeftDesigners(SHOP_ID)).toEqual(ok([]));
    expect(state.selectLeftDesigners).toHaveBeenCalledWith(expect.anything(), SHOP_ID);
    expect(await previewRemoveMember(SHOP_ID, MEMBER_ID)).toEqual(ok(null));
    expect(state.previewRemoveInDb).toHaveBeenCalledWith(expect.anything(), {
      shopId: SHOP_ID,
      memberId: MEMBER_ID,
      now: NOW,
    });
  });
});

describe('setMemberManager', () => {
  it('바뀌었을 때만 그 사람에게 알린다', async () => {
    expect(await setMemberManager(SHOP_ID, MEMBER_ID, true)).toEqual(ok(null));
    expect(state.setMemberManagerInDb).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      memberId: MEMBER_ID,
      isManager: true,
    });
    expect(state.notifyMemberManagerChanged).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      memberId: MEMBER_ID,
      isManager: true,
      changedAt: NOW,
    });

    state.setMemberManagerInDb.mockResolvedValueOnce(ok({ changed: false }));
    expect(await setMemberManager(SHOP_ID, MEMBER_ID, true)).toEqual(ok(null));
    const managerOnly = fail('MANAGER_ONLY_MEMBER', MEMBER_ERRORS.MANAGER_ONLY_MEMBER);
    state.setMemberManagerInDb.mockResolvedValueOnce(managerOnly);
    expect(await setMemberManager(SHOP_ID, MEMBER_ID, false)).toEqual(managerOnly);
    expect(state.notifyMemberManagerChanged).toHaveBeenCalledTimes(1);
  });

  it('켜고 끄는 값이 참·거짓이 아니면 INVALID_INPUT', async () => {
    expect(await setMemberManager(SHOP_ID, MEMBER_ID, 'yes' as never)).toEqual(INVALID);
    expect(state.setMemberManagerInDb).not.toHaveBeenCalled();
  });
});

describe('removeMember', () => {
  it('고른 대로 넘기고, 내보낸 사람에게 알리고, 지울 사진이 있으면 Storage에서 지운다', async () => {
    state.removeMemberInDb.mockResolvedValueOnce(
      ok({ photoPath: 'shop/minji.jpg', hiddenDesignerId: 'd-1' }),
    );
    expect(
      await removeMember(SHOP_ID, MEMBER_ID, { hideDesigner: true, listings: 'keep' }),
    ).toEqual(ok(null));
    expect(state.removeMemberInDb).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      memberId: MEMBER_ID,
      hideDesigner: true,
      listings: 'keep',
      removedBy: { userId: 'owner-user', ownerId: 'owner-1' },
      now: NOW,
    });
    expect(state.notifyMemberRemoved).toHaveBeenCalledExactlyOnceWith(expect.anything(), MEMBER_ID);
    expect(state.removeDesignerPhotos).toHaveBeenCalledExactlyOnceWith(['shop/minji.jpg']);
  });

  it('사진이 없으면 Storage를 부르지 않고, 내보내지 못했으면 알리지도 지우지도 않는다', async () => {
    expect(await removeMember(SHOP_ID, MEMBER_ID, { hideDesigner: false })).toEqual(ok(null));
    expect(state.notifyMemberRemoved).toHaveBeenCalledTimes(1);
    state.removeMemberInDb.mockResolvedValueOnce(NOT_FOUND);
    expect(await removeMember(SHOP_ID, MEMBER_ID, { hideDesigner: false })).toEqual(NOT_FOUND);
    expect(state.notifyMemberRemoved).toHaveBeenCalledTimes(1);
    expect(state.removeDesignerPhotos).not.toHaveBeenCalled();
  });

  it('디자이너를 숨길지가 없거나 고를 수 없는 값이면 INVALID_INPUT', async () => {
    for (const input of [undefined, {}, { hideDesigner: true, listings: 'all' }]) {
      expect(await removeMember(SHOP_ID, MEMBER_ID, input as never)).toEqual(INVALID);
    }
    expect(state.removeMemberInDb).not.toHaveBeenCalled();
  });
});

describe('샵 작업 기록 (MEMBER-18)', () => {
  const owner = { userId: 'owner-user', ownerId: 'owner-1', shopId: SHOP_ID, role: 'owner' };

  it('매니저를 켜고 끄면 켰는지 껐는지를 원장님으로 남긴다. 바뀐 것이 없거나 막히면 남기지 않는다', async () => {
    await setMemberManager(SHOP_ID, MEMBER_ID, false);
    state.setMemberManagerInDb.mockResolvedValueOnce(ok({ changed: false }));
    await setMemberManager(SHOP_ID, MEMBER_ID, true);
    state.setMemberManagerInDb.mockResolvedValueOnce(NOT_FOUND);
    await setMemberManager(SHOP_ID, MEMBER_ID, true);
    expect(state.recordShopActions.mock.calls).toEqual([
      [
        'tx',
        owner,
        [{ action: 'member.manager', targetId: MEMBER_ID, detail: { isManager: false } }],
      ],
    ]);
  });

  it('내보내면 한 줄, 디자이너도 숨겼으면 숨기기까지 두 줄 남긴다. 막히면 남기지 않는다', async () => {
    const input = { hideDesigner: true, listings: 'close' } as const;
    await removeMember(SHOP_ID, MEMBER_ID, input);
    state.removeMemberInDb.mockResolvedValueOnce(ok({ photoPath: null, hiddenDesignerId: 'd-1' }));
    await removeMember(SHOP_ID, MEMBER_ID, input);
    state.removeMemberInDb.mockResolvedValueOnce(NOT_FOUND);
    await removeMember(SHOP_ID, MEMBER_ID, input);
    const remove = { action: 'member.remove', targetId: MEMBER_ID };
    expect(state.recordShopActions.mock.calls).toEqual([
      ['tx', owner, [remove]],
      ['tx', owner, [remove, { action: 'designer.hide', targetId: 'd-1' }]],
    ]);
  });

  it('나가면 나간 사람과 그 역할로 남긴다. 이미 나갔으면 남기지 않는다', async () => {
    await leaveShop();
    state.leaveShopInDb.mockResolvedValueOnce(fail('NO_SHOP', '연결된 샵이 없어요'));
    await leaveShop();
    expect(state.recordShopActions.mock.calls).toEqual([
      [
        'tx',
        expect.objectContaining({ ownerId: 'staff-1', shopId: SHOP_ID, role: 'designer' }),
        [{ action: 'member.leave', targetId: MEMBER_ID }],
      ],
    ]);
  });

  it('기록을 남기지 못하면 성공으로 끝내지 않고 알리지도, 사진을 지우지도 않는다', async () => {
    state.recordShopActions.mockRejectedValue(new Error('기록 실패'));
    state.removeMemberInDb.mockResolvedValue(
      ok({ photoPath: 'shop/minji.jpg', hiddenDesignerId: 'd-1' }),
    );
    await expect(setMemberManager(SHOP_ID, MEMBER_ID, true)).rejects.toThrow('기록 실패');
    await expect(
      removeMember(SHOP_ID, MEMBER_ID, { hideDesigner: true, listings: 'close' }),
    ).rejects.toThrow('기록 실패');
    await expect(leaveShop()).rejects.toThrow('기록 실패');
    for (const fn of [...alerts(), state.removeDesignerPhotos]) expect(fn).not.toHaveBeenCalled();
  });
});

describe('leaveShop', () => {
  it('매니저·디자이너 본인의 세션 연결만 끝내고 원장님에게 알린다', async () => {
    expect(await leaveShop()).toEqual(ok(null));
    expect(state.leaveShopInDb).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      ownerId: 'staff-1',
      now: NOW,
    });
    expect(state.notifyMemberLeft).toHaveBeenCalledExactlyOnceWith(expect.anything(), MEMBER_ID);
  });

  it('로그인·샵 확인이 실패하거나 원장님이거나 이미 나갔으면 알리지 않는다', async () => {
    const noShop = fail('NO_SHOP', '연결된 샵이 없어요');
    state.requireMember.mockResolvedValueOnce(noShop);
    expect(await leaveShop()).toEqual(noShop);
    state.requireMember.mockResolvedValueOnce(
      ok({ userId: 'u', ownerId: 'o', shopId: SHOP_ID, role: 'owner', designerId: null }),
    );
    expect(await leaveShop()).toEqual(fail('OWNER_CANNOT_LEAVE', MEMBER_ERRORS.OWNER_CANNOT_LEAVE));
    expect(state.leaveShopInDb).not.toHaveBeenCalled();
    state.leaveShopInDb.mockResolvedValueOnce(noShop);
    expect(await leaveShop()).toEqual(noShop);
    expect(state.notifyMemberLeft).not.toHaveBeenCalled();
  });
});

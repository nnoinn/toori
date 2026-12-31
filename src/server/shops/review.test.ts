// 입점 심사 서버 함수 (#50 2장). 권한·입력 확인과 어떤 값을 넘기는지만 본다. 로그인·DB는 가짜로 바꿔서 DB 없이 돈다.
// DB에 실제로 바뀌는 모양은 review-store.test.ts가 확인한다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { approveShop, getShopReviewStatus, rejectShop, resubmitShopForReview } from './review';

const SHOP_ID = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';

const state = vi.hoisted(() => ({
  ownerAuth: null as unknown,
  adminAuth: null as unknown,
  requireShopMember: vi.fn(),
  requireShopOwner: vi.fn(),
  reviewShop: vi.fn(),
  resubmitShop: vi.fn(),
  readShopReviewStatus: vi.fn(),
  notifyShopReviewed: vi.fn(),
  deleteRejectedShopDoc: vi.fn(),
  removeBusinessDocFile: vi.fn(),
}));

vi.mock('@/server/notifications/alerts', () => ({
  notifyShopReviewed: state.notifyShopReviewed,
}));

vi.mock('@/server/storage/business-doc-file', () => ({
  markBusinessDocDeleted: vi.fn(),
  removeBusinessDocFile: state.removeBusinessDocFile,
}));
const transaction = vi.hoisted(() => ({ open: false }));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: string) => unknown) => {
      transaction.open = true;
      const result = await run('tx');
      transaction.open = false;
      return result;
    },
  }),
}));
vi.mock('@/server/auth', () => ({
  // 심사 상태는 샵에 연결된 모두가 읽고, 다시 신청은 원장님만 한다(S-415)
  requireShopMember: state.requireShopMember,
  requireShopOwner: state.requireShopOwner,
  requireAdmin: async () => state.adminAuth,
}));
vi.mock('./review-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./review-store')>();
  return {
    SHOP_REVIEW_ERRORS: actual.SHOP_REVIEW_ERRORS,
    reviewShop: state.reviewShop,
    deleteRejectedShopDoc: state.deleteRejectedShopDoc,
    resubmitShop: state.resubmitShop,
    readShopReviewStatus: state.readShopReviewStatus,
  };
});

/** 화면이 보낸 값. 무엇인지는 reviewShop이 보므로 그대로 넘기는지만 본다 */
const SEEN = { category: 'hair' };
const FORBIDDEN = fail('FORBIDDEN', '접근 권한이 없어요');

beforeEach(() => {
  vi.clearAllMocks();
  state.requireShopMember.mockImplementation(async () => state.ownerAuth);
  state.requireShopOwner.mockImplementation(async () => state.ownerAuth);
  state.ownerAuth = ok({ userId: 'user-1', ownerId: 'owner-1', shopId: SHOP_ID });
  state.adminAuth = ok({ userId: 'admin-1' });
  state.reviewShop.mockResolvedValue(ok(null));
  state.resubmitShop.mockResolvedValue(ok(null));
});

describe('원장님: getShopReviewStatus·resubmitShopForReview', () => {
  it('본인 샵인지 먼저 확인하고 심사 상태를 돌려준다', async () => {
    const review = {
      status: 'rejected',
      rejectionReason: '등록증이 흐려요',
      appliedAt: new Date('2026-10-20T00:00:00Z'),
      reviewedAt: new Date('2026-10-21T00:00:00Z'),
    };
    state.readShopReviewStatus.mockResolvedValue(review);
    expect(await getShopReviewStatus(SHOP_ID)).toEqual(ok(review));
    expect(state.requireShopMember).toHaveBeenCalledWith(SHOP_ID);
  });

  it('다시 신청은 본인 샵 확인 뒤 저장 결과를 그대로 돌려준다', async () => {
    state.resubmitShop.mockResolvedValue(fail('INVALID_STATUS', '지금은 이 작업을 할 수 없어요'));
    expect(await resubmitShopForReview(SHOP_ID)).toEqual(
      fail('INVALID_STATUS', '지금은 이 작업을 할 수 없어요'),
    );
    expect(state.resubmitShop).toHaveBeenCalledWith(expect.anything(), SHOP_ID);
  });

  it('본인 샵이 아니면 권한 실패를 그대로 돌려주고 DB를 보지 않는다', async () => {
    state.ownerAuth = FORBIDDEN;
    expect(await getShopReviewStatus(SHOP_ID)).toEqual(FORBIDDEN);
    expect(await resubmitShopForReview(SHOP_ID)).toEqual(FORBIDDEN);
    expect(state.readShopReviewStatus).not.toHaveBeenCalled();
    expect(state.resubmitShop).not.toHaveBeenCalled();
  });
});

describe('운영자: approveShop·rejectShop', () => {
  it('승인은 관리자 id와 함께 트랜잭션 안에서 저장한다', async () => {
    expect(await approveShop(SHOP_ID, SEEN)).toEqual(ok(null));
    expect(state.reviewShop).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      adminId: 'admin-1',
      seen: SEEN,
      decision: 'approve',
    });
    expect(state.notifyShopReviewed).toHaveBeenCalledWith(expect.anything(), {
      shopId: SHOP_ID,
      decision: 'approve',
      reviewedAt: expect.any(Date),
    });
  });

  it('승인·반려를 저장하지 못하면(이미 심사함 등) 원장님 알림을 부르지 않는다', async () => {
    const failed = fail('INVALID_STATUS', '승인 대기 중인 샵만 심사할 수 있어요');
    state.reviewShop.mockResolvedValue(failed);
    expect(await approveShop(SHOP_ID, SEEN)).toEqual(failed);
    expect(await rejectShop(SHOP_ID, '흐려요', SEEN)).toEqual(failed);
    expect(state.notifyShopReviewed).not.toHaveBeenCalled();
  });

  it('반려 사유는 앞뒤 공백을 지워서 저장한다', async () => {
    expect(await rejectShop(SHOP_ID, '  등록증이 흐려요 ', SEEN)).toEqual(ok(null));
    expect(state.reviewShop).toHaveBeenCalledWith('tx', {
      shopId: SHOP_ID,
      adminId: 'admin-1',
      seen: SEEN,
      decision: 'reject',
      reason: '등록증이 흐려요',
    });
    expect(state.notifyShopReviewed).toHaveBeenCalledWith(expect.anything(), {
      shopId: SHOP_ID,
      decision: 'reject',
      reviewedAt: expect.any(Date),
    });
  });

  describe('반려하면서 등록증 파일 지우기 (#723)', () => {
    const PATH = 'users/user-1/doc.jpg';

    it('고르지 않으면 등록증을 지우지 않는다', async () => {
      await rejectShop(SHOP_ID, '상호가 달라요', SEEN);
      await rejectShop(SHOP_ID, '상호가 달라요', SEEN, { deleteDoc: false });
      expect(state.deleteRejectedShopDoc).not.toHaveBeenCalled();
      expect(state.removeBusinessDocFile).not.toHaveBeenCalled();
    });

    it('고르면 반려와 같은 트랜잭션에서 표시하고, 저장이 끝난 뒤 파일을 지운다', async () => {
      state.deleteRejectedShopDoc.mockResolvedValue(PATH);
      state.removeBusinessDocFile.mockImplementation(async () => {
        expect(transaction.open).toBe(false);
      });
      expect(await rejectShop(SHOP_ID, '뒷자리를 가려 주세요', SEEN, { deleteDoc: true })).toEqual(
        ok(null),
      );
      expect(state.deleteRejectedShopDoc).toHaveBeenCalledExactlyOnceWith('tx', {
        shopId: SHOP_ID,
        adminId: 'admin-1',
      });
      expect(state.removeBusinessDocFile).toHaveBeenCalledExactlyOnceWith(PATH);
      expect(state.notifyShopReviewed).toHaveBeenCalledTimes(1);
    });

    it('반려하지 못했거나 이미 지운 등록증이면 파일을 지우지 않는다', async () => {
      state.deleteRejectedShopDoc.mockResolvedValue(null);
      await rejectShop(SHOP_ID, '사유', SEEN, { deleteDoc: true });
      expect(state.removeBusinessDocFile).not.toHaveBeenCalled();

      state.deleteRejectedShopDoc.mockClear().mockResolvedValue(PATH);
      state.reviewShop.mockResolvedValue(fail('INVALID_STATUS', '지금은 이 작업을 할 수 없어요'));
      expect((await rejectShop(SHOP_ID, '사유', SEEN, { deleteDoc: true })).ok).toBe(false);
      expect(state.deleteRejectedShopDoc).not.toHaveBeenCalled();
      expect(state.removeBusinessDocFile).not.toHaveBeenCalled();
    });
  });

  it.each(['', '   '])('반려 사유가 비어 있으면(%j) REASON_REQUIRED', async (reason) => {
    expect(await rejectShop(SHOP_ID, reason, SEEN)).toEqual(
      fail('REASON_REQUIRED', '반려 사유를 입력해 주세요'),
    );
    expect(state.reviewShop).not.toHaveBeenCalled();
  });

  it('샵 id 모양이 틀리면 SHOP_NOT_FOUND이고 DB를 보지 않는다', async () => {
    const notFound = fail('SHOP_NOT_FOUND', '샵을 찾을 수 없어요');
    expect(await approveShop('not-a-uuid', SEEN)).toEqual(notFound);
    expect(await rejectShop('not-a-uuid', '사유', SEEN)).toEqual(notFound);
    expect(state.reviewShop).not.toHaveBeenCalled();
  });

  it('관리자가 아니면 권한 실패를 그대로 돌려준다', async () => {
    state.adminAuth = FORBIDDEN;
    expect(await approveShop(SHOP_ID, SEEN)).toEqual(FORBIDDEN);
    expect(await rejectShop(SHOP_ID, '사유', SEEN, { deleteDoc: true })).toEqual(FORBIDDEN);
    expect(state.deleteRejectedShopDoc).not.toHaveBeenCalled();
    expect(state.reviewShop).not.toHaveBeenCalled();
  });
});

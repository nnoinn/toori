// AI 입점 심사 흐름(A-115). 읽기·저장(ai-review-store)과 바깥 일(AI·저장소·알림)은 가짜로 바꿔 DB 없이 돈다.
// 실제 DB에 남는 모양과 자동 승인은 ai-review-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { AiFile } from '@/server/ai/read-files';

import { reviewShopApplication, scheduleShopReview, type ShopAiReviewDeps } from './ai-review';
import type { ShopForAiReview } from './ai-review-store';
import type { BusinessDocAnswer } from './business-doc-ai';

const state = vi.hoisted(() => ({
  readShop: vi.fn(),
  saveReview: vi.fn(),
  afterTasks: [] as (() => Promise<void>)[],
}));

vi.mock('./ai-review-store', () => ({
  readShopForAiReview: state.readShop,
  saveShopReview: state.saveReview,
}));
vi.mock('next/server', () => ({
  after: (task: () => Promise<void>) => void state.afterTasks.push(task),
}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));

const SHOP = 'shop-1';
const APPLIED_AT = '2026-12-08 13:00:00.123456+09';
const FILE: AiFile = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg' };

const ANSWER: BusinessDocAnswer = {
  isBusinessRegistration: true,
  businessRegistrationNumber: '123-45-67891',
  businessName: '투리헤어',
  representativeName: '김원장',
  openedOn: '2025-03-01',
  address: '경기도 안산시 단원구 고잔로 12, 2층',
  businessType: '서비스업',
  businessItem: '미용업',
};

/** 모두 맞는 승인 대기 신청 */
function shop(change: Partial<ShopForAiReview> = {}): ShopForAiReview {
  return {
    shopId: SHOP,
    ownerId: 'owner-1',
    status: 'pending',
    appliedAt: APPLIED_AT,
    reviewed: false,
    businessDocPath: 'users/user-1/doc.jpg',
    applied: {
      businessRegistrationNumber: '1234567891',
      businessName: '투리헤어',
      representativeName: '김원장',
      openedOn: '2025-03-01',
      roadAddress: '경기 안산시 단원구 고잔로 12',
      jibunAddress: null,
    },
    ntsCheck: 'verified',
    sigunguCode: '41273',
    region: '경기 안산시 단원구',
    sameBusinessShopCount: 0,
    ownerFaultCount: 0,
    rejectedCount: 0,
    ...change,
  };
}

/** 가짜 바깥 일. db.transaction은 tx 대신 'tx'를 넘긴다 */
function deps() {
  return {
    db: { transaction: (run: (tx: string) => unknown) => run('tx') } as never,
    aiAvailable: vi.fn(() => true),
    readFiles: vi.fn(async () => ok({ value: ANSWER, model: 'claude-haiku-5-5' })),
    recheck: null as ShopAiReviewDeps['recheck'],
    downloadDoc: vi.fn(async (): Promise<AiFile | null> => FILE),
    notifyApproved: vi.fn(),
  };
}

beforeEach(() => {
  state.readShop.mockReset().mockResolvedValue(shop());
  state.saveReview.mockReset().mockResolvedValue({ result: 'auto_approved' });
  state.afterTasks = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reviewShopApplication', () => {
  it('모두 맞으면 등록증을 그 원장님 한도로 읽고, 읽은 값·모델과 빈 걸린 이유로 저장하고, 자동 승인이면 승인 알림', async () => {
    const d = deps();
    expect(await reviewShopApplication(d, SHOP)).toBe('auto_approved');
    expect(state.readShop).toHaveBeenCalledWith(d.db, SHOP);
    expect(d.downloadDoc).toHaveBeenCalledWith('users/user-1/doc.jpg');
    expect(d.readFiles).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ purpose: 'business_doc', ownerId: 'owner-1', files: [FILE] }),
    );
    expect(state.saveReview).toHaveBeenCalledExactlyOnceWith('tx', {
      autoApprove: false,
      shopId: SHOP,
      appliedAt: APPLIED_AT,
      readValues: {
        businessRegistrationNumber: '123-45-67891',
        businessName: '투리헤어',
        representativeName: '김원장',
        openedOn: '2025-03-01',
        address: '경기도 안산시 단원구 고잔로 12, 2층',
        businessType: '서비스업',
        businessItem: '미용업',
      },
      model: 'claude-haiku-5-5',
      issues: [],
    });
    expect(d.notifyApproved).toHaveBeenCalledExactlyOnceWith(SHOP);
  });

  it('걸린 이유가 있으면 그대로 저장하고, 운영자 확인 필요면 알림을 보내지 않는다', async () => {
    state.readShop.mockResolvedValue(shop({ ntsCheck: 'unavailable', rejectedCount: 1 }));
    state.saveReview.mockResolvedValue({ result: 'needs_admin' });
    const d = deps();
    expect(await reviewShopApplication(d, SHOP)).toBe('needs_admin');
    expect(state.saveReview.mock.calls[0][1].issues).toEqual([
      { code: 'nts_unavailable' },
      { code: 'previously_rejected', count: 1 },
    ]);
    expect(d.notifyApproved).not.toHaveBeenCalled();
  });

  it('읽은 값 때문에 걸리면 2차 모델로 다시 읽은 값·모델로 저장한다. AI와 상관없는 이유만 있으면 다시 읽지 않는다', async () => {
    const d = deps();
    const recheck = vi.fn(async () => ok({ value: ANSWER, model: 'claude-sonnet-5-5' }));
    d.recheck = recheck;
    d.readFiles.mockResolvedValue(
      ok({ value: { ...ANSWER, businessName: '투리헤아' }, model: 'claude-haiku-5-5' }),
    );
    expect(await reviewShopApplication(d, SHOP)).toBe('auto_approved');
    expect(recheck).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ purpose: 'business_doc', ownerId: 'owner-1', files: [FILE] }),
    );
    expect(state.saveReview.mock.calls[0][1]).toMatchObject({
      readValues: { businessName: '투리헤어' },
      model: 'claude-sonnet-5-5',
      issues: [],
    });

    recheck.mockClear();
    d.readFiles.mockResolvedValue(ok({ value: ANSWER, model: 'claude-haiku-5-5' }));
    state.readShop.mockResolvedValue(
      shop({
        ntsCheck: 'unavailable',
        sameBusinessShopCount: 1,
        rejectedCount: 1,
        sigunguCode: '41115',
      }),
    );
    await reviewShopApplication(d, SHOP);
    expect(recheck).not.toHaveBeenCalled();
    expect(state.saveReview.mock.calls[1][1]).toMatchObject({ model: 'claude-haiku-5-5' });
  });

  it('AI 키가 없으면 등록증을 내려받지 않고 ai_failed, 읽은 값·모델 없이 저장한다', async () => {
    const d = deps();
    d.aiAvailable.mockReturnValue(false);
    state.saveReview.mockResolvedValue({ result: 'needs_admin' });
    await reviewShopApplication(d, SHOP);
    expect(d.downloadDoc).not.toHaveBeenCalled();
    expect(d.readFiles).not.toHaveBeenCalled();
    expect(state.saveReview.mock.calls[0][1]).toMatchObject({
      readValues: null,
      model: null,
      issues: [{ code: 'ai_failed' }],
    });
  });

  it('등록증 파일을 받지 못하면 AI를 부르지 않고 ai_failed', async () => {
    const d = deps();
    d.downloadDoc.mockResolvedValue(null);
    state.saveReview.mockResolvedValue({ result: 'needs_admin' });
    await reviewShopApplication(d, SHOP);
    expect(d.readFiles).not.toHaveBeenCalled();
    expect(state.saveReview.mock.calls[0][1].issues).toEqual([{ code: 'ai_failed' }]);
  });

  it('AI 한도에 걸리면 ai_limit, 읽은 값 없이 저장한다', async () => {
    const d = deps();
    d.readFiles.mockResolvedValue(fail('AI_LIMIT', 'AI 읽기 한도를 넘었어요') as never);
    state.saveReview.mockResolvedValue({ result: 'needs_admin' });
    await reviewShopApplication(d, SHOP);
    expect(state.saveReview.mock.calls[0][1]).toMatchObject({
      readValues: null,
      model: null,
      issues: [{ code: 'ai_limit' }],
    });
  });

  it.each<[string, Partial<ShopForAiReview> | null]>([
    ['샵이 없음', null],
    ['이미 승인됨', { status: 'approved' }],
    ['반려됨', { status: 'rejected' }],
    ['탈퇴함', { status: 'withdrawn' }],
    ['이 신청을 이미 심사함', { reviewed: true }],
  ])('%s이면 AI를 부르지 않고 저장하지 않는다(skipped)', async (_, change) => {
    state.readShop.mockResolvedValue(change === null ? null : shop(change));
    const d = deps();
    expect(await reviewShopApplication(d, SHOP)).toBe('skipped');
    expect(d.downloadDoc).not.toHaveBeenCalled();
    expect(d.readFiles).not.toHaveBeenCalled();
    expect(state.saveReview).not.toHaveBeenCalled();
  });

  it('저장할 때 같은 신청을 이미 심사했으면(null) skipped이고 알림을 보내지 않는다', async () => {
    state.saveReview.mockResolvedValue(null);
    const d = deps();
    expect(await reviewShopApplication(d, SHOP)).toBe('skipped');
    expect(d.notifyApproved).not.toHaveBeenCalled();
  });
});

describe('scheduleShopReview', () => {
  it('바로 심사하지 않고 응답 뒤(after)로 미룬다', () => {
    scheduleShopReview(SHOP);
    expect(state.readShop).not.toHaveBeenCalled();
    expect(state.afterTasks).toHaveLength(1);
  });

  it('응답 뒤 심사가 실패해도 오류 이름만 남기고 던지지 않는다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.readShop.mockRejectedValue(new TypeError('연결 끊김'));
    scheduleShopReview(SHOP);
    await expect(state.afterTasks[0]()).resolves.toBeUndefined();
    expect(state.readShop).toHaveBeenCalledWith(expect.anything(), SHOP);
    expect(log).toHaveBeenCalledWith('[ai-review] 입점 심사 실패', 'TypeError');
  });
});

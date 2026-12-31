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
  residentNumberVisible: false,
  residentNumberBoxes: [],
};
/** 주민등록번호 뒷자리가 보이는 답 */
const SEEN: BusinessDocAnswer = {
  ...ANSWER,
  residentNumberVisible: true,
  residentNumberBoxes: [{ left: 0.7, top: 0.3, right: 0.8, bottom: 0.32 }],
};
/** 가린 사진으로 바꾼 뒤의 경로 */
const MASKED_PATH = 'users/user-1/masked.jpg';
const MASKED: AiFile = { bytes: new Uint8Array([9]), mediaType: 'image/jpeg' };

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
      category: 'hair',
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
    prepare: vi.fn(async (file: AiFile) => ({ file, morePages: false })),
    mask: {
      check: vi.fn(async () =>
        ok({ value: { residentNumberVisible: false, residentNumberBoxes: [] }, model: 'm' }),
      ),
      recheck: null,
      paint: vi.fn(async () => MASKED),
    },
    downloadDoc: vi.fn(async (): Promise<AiFile | null> => FILE),
    replaceDoc: vi.fn(async (): Promise<string | null> => MASKED_PATH),
    deleteDoc: vi.fn(async () => {}),
    // 대기 줄이 없는 신청(AI 키가 없던 때, 대기를 모르는 다시 신청)
    holdDoc: vi.fn(async () => false),
    clearWait: vi.fn(async () => {}),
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
      // 저장할 때 그사이 원장님이 고쳤는지 볼 값(AIREVIEW-14)
      checked: { applied: shop().applied, businessDocPath: 'users/user-1/doc.jpg' },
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

describe('주민등록번호 뒷자리가 보이는 등록증 (12/16 nnoinn, #723)', () => {
  const PATH = 'users/user-1/doc.jpg';
  const savedIssues = () =>
    (state.saveReview.mock.calls[0][1].issues as { code: string }[]).map((issue) => issue.code);

  it('보이지 않으면 파일을 바꾸거나 지우지 않는다', async () => {
    const d = deps();
    await reviewShopApplication(d, SHOP);
    expect(d.replaceDoc).not.toHaveBeenCalled();
    expect(d.deleteDoc).not.toHaveBeenCalled();
  });

  it('가린 사진으로 바꾼 뒤에 심사 결과를 남긴다. 가렸으면 걸린 이유가 아니고, 뒷자리 정보는 남기지 않는다', async () => {
    const d = deps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    expect(await reviewShopApplication(d, SHOP)).toBe('auto_approved');
    expect(d.mask.paint).toHaveBeenCalledExactlyOnceWith(FILE, SEEN.residentNumberBoxes);
    expect(d.replaceDoc).toHaveBeenCalledExactlyOnceWith({
      shopId: SHOP,
      path: PATH,
      file: MASKED,
    });
    expect(d.deleteDoc).not.toHaveBeenCalled();
    expect(d.replaceDoc.mock.invocationCallOrder[0]).toBeLessThan(
      state.saveReview.mock.invocationCallOrder[0],
    );
    const saved = state.saveReview.mock.calls[0][1];
    expect(saved.issues).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain('resident');
  });

  it('가리지 못하면 파일을 지우고 운영자 확인으로 넘긴다', async () => {
    const d = deps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    d.mask.check.mockResolvedValue(
      ok({ value: { residentNumberVisible: true, residentNumberBoxes: [] }, model: 'm' }),
    );
    await reviewShopApplication(d, SHOP);
    expect(d.replaceDoc).not.toHaveBeenCalled();
    expect(d.deleteDoc).toHaveBeenCalledExactlyOnceWith({ shopId: SHOP, path: PATH });
    expect(savedIssues()).toEqual(['resident_number_not_masked']);
  });

  it.each<[string, () => Promise<string | null>]>([
    ['올리지 못하면', async () => null],
    ['바꾸다가 오류가 나면', async () => Promise.reject(new Error('연결 끊김'))],
  ])('가린 사진을 %s 원본을 남기지 않고 지운다', async (_, replace) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    d.replaceDoc.mockImplementation(replace);
    await reviewShopApplication(d, SHOP);
    expect(d.deleteDoc).toHaveBeenCalledExactlyOnceWith({ shopId: SHOP, path: PATH });
    expect(savedIssues()).toEqual(['resident_number_not_masked']);
  });

  it('가렸는지 확인하지 못하면 가린 사진으로 바꿔 두고 운영자가 열어 보게 한다', async () => {
    const d = deps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    d.mask.check.mockResolvedValue(fail('AI_UNAVAILABLE', '실패') as never);
    await reviewShopApplication(d, SHOP);
    expect(d.replaceDoc).toHaveBeenCalledTimes(1);
    expect(d.deleteDoc).not.toHaveBeenCalled();
    expect(savedIssues()).toEqual(['resident_number_unchecked']);
  });

  it('두 장이 넘는 PDF의 첫 장으로 바꾸지 못하면 원본을 그대로 둔다(보이는 뒷자리가 없다)', async () => {
    const d = deps();
    d.prepare.mockResolvedValue({ file: MASKED, morePages: true });
    d.replaceDoc.mockResolvedValue(null);
    await reviewShopApplication(d, SHOP);
    expect(d.replaceDoc).toHaveBeenCalledTimes(1);
    expect(d.deleteDoc).not.toHaveBeenCalled();
    expect(savedIssues()).toEqual([]);
  });
});

describe("'가리기 대기'로 받은 등록증 (AIREVIEW-12, #907)", () => {
  const PATH = 'users/user-1/doc.jpg';
  const target = { shopId: SHOP, path: PATH };
  const savedIssues = () =>
    (state.saveReview.mock.calls[0][1].issues as { code: string }[]).map((issue) => issue.code);
  /** 대기 줄이 있는 신청 */
  function waitingDeps() {
    const d = deps();
    d.holdDoc.mockResolvedValue(true);
    return d;
  }

  it('뒷자리가 안 보이면 심사 결과를 남기기 전에 대기를 끝낸다', async () => {
    const d = waitingDeps();
    await reviewShopApplication(d, SHOP);
    expect(d.clearWait).toHaveBeenCalledExactlyOnceWith(target);
    expect(d.holdDoc).not.toHaveBeenCalled();
    expect(d.clearWait.mock.invocationCallOrder[0]).toBeLessThan(
      state.saveReview.mock.invocationCallOrder[0],
    );
    expect(savedIssues()).toEqual([]);
  });

  it('가린 사진으로 바꿨으면 대기를 끝낸다', async () => {
    const d = waitingDeps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    await reviewShopApplication(d, SHOP);
    expect(d.replaceDoc).toHaveBeenCalledOnce();
    expect(d.clearWait).toHaveBeenCalledOnce();
    expect(d.holdDoc).not.toHaveBeenCalled();
  });

  it.each<[string, string, string, (d: ReturnType<typeof deps>) => void]>([
    ['AI 키가 없으면', 'ai_unavailable', 'ai_failed', (d) => d.aiAvailable.mockReturnValue(false)],
    [
      '파일을 받지 못하면',
      'ai_unavailable',
      'ai_failed',
      (d) => d.downloadDoc.mockResolvedValue(null),
    ],
    [
      'AI 오류면',
      'ai_unavailable',
      'ai_failed',
      (d) => d.readFiles.mockResolvedValue(fail('AI_UNAVAILABLE', '실패') as never),
    ],
    [
      'AI 한도에 걸리면',
      'ai_limit',
      'ai_limit',
      (d) => d.readFiles.mockResolvedValue(fail('AI_LIMIT', '한도') as never),
    ],
    [
      '글자를 읽지 못하면',
      'ai_unavailable',
      'doc_unreadable',
      (d) => d.readFiles.mockResolvedValue(fail('AI_UNREADABLE', '못 읽음') as never),
    ],
  ])('%s 원본을 지우지 않고 대기를 이어 가고, 운영자 확인으로 넘긴다', async (...args) => {
    const [, reason, code, setUp] = args;
    const d = waitingDeps();
    setUp(d);
    await reviewShopApplication(d, SHOP);
    expect(d.holdDoc).toHaveBeenCalledExactlyOnceWith({ ...target, reason });
    expect(d.clearWait).not.toHaveBeenCalled();
    expect(d.deleteDoc).not.toHaveBeenCalled();
    expect(savedIssues()).toEqual([code, 'resident_number_waiting']);
  });

  it('뒷자리가 보이는데 가린 사진을 올리지 못하면 원본을 지우지 않고 대기를 이어 간다', async () => {
    const d = waitingDeps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    d.replaceDoc.mockResolvedValue(null);
    await reviewShopApplication(d, SHOP);
    expect(d.holdDoc).toHaveBeenCalledExactlyOnceWith({ ...target, reason: 'ai_unavailable' });
    expect(d.deleteDoc).not.toHaveBeenCalled();
    expect(d.clearWait).not.toHaveBeenCalled();
    expect(savedIssues()).toEqual(['resident_number_waiting']);
  });

  describe('저장할 때 견줄 등록증 경로 (AIREVIEW-14)', () => {
    // 심사가 스스로 바꾼 경로를 원장님이 고친 것으로 보면 가린 신청이 모두 운영자 확인으로 넘어간다(AIREVIEW-14)
    it.each<[string, string, (d: ReturnType<typeof deps>) => void]>([
      ['가릴 것이 없으면 처음 경로', PATH, () => {}],
      [
        '가린 사진으로 바꿨으면 새 경로',
        MASKED_PATH,
        (d) => d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' })),
      ],
      [
        '가린 사진을 올리지 못했으면 처음 경로',
        PATH,
        (d) => {
          d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
          d.replaceDoc.mockResolvedValue(null);
        },
      ],
      [
        '가리지 못해 지웠으면 지움 표시가 붙은 경로',
        `deleted/${PATH}`,
        (d) => {
          d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
          d.mask.check.mockResolvedValue(
            ok({ value: { residentNumberVisible: true, residentNumberBoxes: [] }, model: 'm' }),
          );
        },
      ],
      ['AI 키가 없으면 처음 경로', PATH, (d) => d.aiAvailable.mockReturnValue(false)],
    ])('심사가 끝난 뒤 샵에 있어야 하는 등록증 경로를 넘긴다: %s', async (_, path, setUp) => {
      const d = waitingDeps();
      setUp(d);
      await reviewShopApplication(d, SHOP);
      expect(state.saveReview.mock.calls[0][1].checked.businessDocPath).toBe(path);
    });
  });

  it('다시 해도 가리지 못할 파일이면 기다리지 않고 바로 지운다', async () => {
    const d = waitingDeps();
    d.readFiles.mockResolvedValue(ok({ value: SEEN, model: 'claude-haiku-5-5' }));
    d.mask.check.mockResolvedValue(
      ok({ value: { residentNumberVisible: true, residentNumberBoxes: [] }, model: 'm' }),
    );
    await reviewShopApplication(d, SHOP);
    expect(d.deleteDoc).toHaveBeenCalledExactlyOnceWith(target);
    expect(d.holdDoc).not.toHaveBeenCalled();
    expect(savedIssues()).toEqual(['resident_number_not_masked']);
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

// 원장님 가입 저장 (#47 4장). 입력 확인·약관·로그인·등록증 경로·주소 변환 실패를 어떻게 돌려주는지와 저장에 넘기는 값을 본다.
// 로그인·DB·주소 변환·암호화·쿠키는 가짜로 바꿔서 DB 없이 돈다. DB에 실제로 저장되는 모양은 account-store.test.ts가 확인한다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { createOwnerAccount, type CreateOwnerAccountInput } from './owner-account';

const USER = '3b1557e8-0000-4000-8000-000000000001';
const DOC = `users/${USER}/0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d.jpg`;

const state = vi.hoisted(() => ({
  user: null as { userId: string; name: string | null } | null,
  /** 이 로그인의 원장님 쪽 계정(loadAccount). 샵 없는 계정은 ownerId만 있다(S-415) */
  account: null as { ownerId: string | null; shopId: string | null } | null,
  geocode: vi.fn(),
  saveOwnerAccount: vi.fn(),
  /** 저장 트랜잭션 안에서 부른 순서 */
  steps: [] as string[],
  cookieSet: vi.fn(),
  nts: vi.fn(),
  /** 되살리기 기간 안에 탈퇴한 원장님 계정이 있는지(#154). 부를 때마다 앞에서부터 하나씩 쓰고 마지막 값을 계속 쓴다 */
  restorable: [false] as boolean[],
  restorableChecks: [] as [string, unknown][],
  scheduleShopReview: vi.fn(),
  /** 입점 신청 등록증의 대기 이유와, 대기 줄에 남긴 것(#907) */
  docWait: 'reviewing' as string | null,
  recordIntake: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'owner' }), set: state.cookieSet }),
}));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-10-28T06:00:00Z'), // 한국 시간 10/28 15시
}));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/features/map/geocode', () => ({ geocodeAddress: state.geocode }));
vi.mock('@/server/payouts/account-crypto', () => ({
  encryptAccountNumber: (value: string) => `enc(${value})`,
}));
vi.mock('./current-account', () => ({
  checkSessionUser: async () => ({ user: state.user, unchecked: false }),
  loadAccount: async (_db: unknown, userId: string, mode: string) =>
    userId === USER && mode === 'owner' ? state.account : null,
}));
vi.mock('./account-store', () => ({
  lockOwnerAccount: async (tx: string, userId: string) => {
    state.steps.push(`lock:${tx}:${userId}`);
  },
  saveOwnerAccount: state.saveOwnerAccount,
}));
// AI 입점 심사(A-115)는 예약했는지만 본다. 심사 자체는 src/server/shops/ai-review.test.ts가 본다
vi.mock('@/server/shops/ai-review', () => ({ scheduleShopReview: state.scheduleShopReview }));
vi.mock('@/server/shops/business-doc-intake', () => ({ applicationDocWait: () => state.docWait }));
vi.mock('@/server/shops/business-doc-wait-store', () => ({
  recordBusinessDocIntake: state.recordIntake,
}));
vi.mock('@/server/accounts/withdrawal-restore-store', () => ({
  hasRestorableWithdrawal: async (db: unknown, input: unknown) => {
    state.restorableChecks.push([typeof db === 'string' ? db : 'db', input]);
    if (db === 'tx') state.steps.push('restorable:tx');
    return state.restorable.length > 1 ? state.restorable.shift() : state.restorable[0];
  },
}));
// 국세청 진위확인(#208)은 결과만 바꿔 끼운다. 막는 결과의 실패 문구 등은 진짜를 쓴다
vi.mock('@/server/shops/nts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/shops/nts')>()),
  checkBusinessWithNts: state.nts,
}));

function input(change: (value: CreateOwnerAccountInput) => void = () => {}) {
  const value: CreateOwnerAccountInput = {
    owner: { name: '김원장', phone: '010-1234-5678' },
    shop: {
      businessName: '투리헤어',
      representativeName: '김원장',
      businessRegistrationNumber: '123-45-67891',
      openedOn: '2025-03-01',
      businessDocPath: DOC,
      name: '투리헤어 중앙점',
      category: 'hair',
      phone: '031-123-4567',
      roadAddress: '경기 안산시 단원구 중앙대로 1',
      addressDetail: ' 2층 ',
    },
    payout: { bankCode: '088', accountNumber: '110-123-456789', accountHolder: '김원장' },
    agreements: { supplier: true, privacy: true, payoutInfo: true },
  };
  change(value);
  return value;
}

const GEOCODED = {
  roadAddress: '경기 안산시 단원구 중앙대로 1',
  jibunAddress: '경기 안산시 단원구 고잔동 1',
  lat: 37.3,
  lng: 126.8,
  region: { sido: '경기', sigungu: '안산시 단원구', sigunguCode: '41273' },
};

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { userId: USER, name: null };
  state.account = null;
  state.steps = [];
  state.geocode.mockResolvedValue({ ok: true, data: GEOCODED });
  state.saveOwnerAccount.mockResolvedValue({ ownerId: 'owner-1', shopId: 'shop-1' });
  state.nts.mockResolvedValue({ result: 'verified' });
  state.docWait = 'reviewing';
  state.restorable = [false];
  state.restorableChecks = [];
});

describe('createOwnerAccount', () => {
  it('주소는 서버가 바꾼 값으로, 계좌번호는 암호화해서 저장하고 원장님 모드로 둔다', async () => {
    expect(await createOwnerAccount(input())).toEqual(ok({ ownerId: 'owner-1', shopId: 'shop-1' }));
    expect(state.geocode).toHaveBeenCalledWith('경기 안산시 단원구 중앙대로 1');
    expect(state.saveOwnerAccount).toHaveBeenCalledWith('tx', {
      userId: USER,
      owner: { name: '김원장', phone: '010-1234-5678' },
      shop: {
        name: '투리헤어 중앙점',
        category: 'hair',
        phone: '031-123-4567',
        roadAddress: GEOCODED.roadAddress,
        jibunAddress: GEOCODED.jibunAddress,
        addressDetail: '2층',
        sido: '경기',
        sigungu: '안산시 단원구',
        sigunguCode: '41273',
        location: { lat: 37.3, lng: 126.8 },
        businessName: '투리헤어',
        representativeName: '김원장',
        businessRegistrationNumber: '1234567891',
        openedOn: '2025-03-01',
        businessDocPath: DOC,
        ntsCheck: 'verified',
        ntsCheckedAt: new Date('2026-10-28T06:00:00Z'),
      },
      payout: {
        bankCode: '088',
        accountNumberEncrypted: 'enc(110123456789)',
        accountLast4: '6789',
        accountHolder: '김원장',
      },
    });
    expect(state.cookieSet).toHaveBeenCalledWith(
      'account_mode',
      'owner',
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('저장하면 그 샵의 AI 입점 심사를 응답 뒤로 예약한다(A-115)', async () => {
    await createOwnerAccount(input());
    expect(state.scheduleShopReview).toHaveBeenCalledExactlyOnceWith('shop-1');
  });

  it("등록증은 신청을 저장하는 트랜잭션에서 '가리기 대기'로 받는다. 심사가 가릴 때까지 아무도 열지 못하게(#907)", async () => {
    await createOwnerAccount(input());
    expect(state.recordIntake).toHaveBeenCalledExactlyOnceWith('tx', {
      shopId: 'shop-1',
      path: DOC,
      wait: 'reviewing',
      now: new Date('2026-10-28T06:00:00Z'),
    });
    expect(state.recordIntake.mock.invocationCallOrder[0]).toBeLessThan(
      state.scheduleShopReview.mock.invocationCallOrder[0],
    );
  });

  it('이미 원장님 계정이 있어 저장하지 않았으면 대기로 받지 않는다', async () => {
    state.saveOwnerAccount.mockResolvedValue(null);
    const result = await createOwnerAccount(input());
    expect(result.ok === false && result.error.code).toBe('ALREADY_EXISTS');
    expect(state.recordIntake).not.toHaveBeenCalled();
  });

  it('국세청에 숫자 10자리 번호·개업일자·대표자 이름을 보낸다(#208)', async () => {
    await createOwnerAccount(input());
    expect(state.nts).toHaveBeenCalledWith({
      businessNumber: '1234567891',
      openedOn: '2025-03-01',
      representativeName: '김원장',
    });
  });

  it.each([
    ['mismatch', 'NTS_MISMATCH'],
    ['suspended', 'NTS_SUSPENDED'],
    ['closed', 'NTS_CLOSED'],
  ])('국세청 결과가 %s면 주소 변환·저장 없이 %s(#208)', async (result, code) => {
    state.nts.mockResolvedValue({ result });
    const saved = await createOwnerAccount(input());
    expect(saved.ok ? null : saved.error.code).toBe(code);
    expect(state.geocode).not.toHaveBeenCalled();
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
  });

  it('국세청이 응답하지 않으면 막지 않고 확인 못 함으로, 키가 없어 건너뛰면 비워서 저장한다(#208)', async () => {
    state.nts.mockResolvedValue({ result: 'unavailable' });
    await createOwnerAccount(input());
    expect(state.saveOwnerAccount.mock.calls[0][1].shop).toMatchObject({
      ntsCheck: 'unavailable',
      ntsCheckedAt: new Date('2026-10-28T06:00:00Z'),
    });
    state.nts.mockResolvedValue({ result: 'skipped' });
    await createOwnerAccount(input());
    expect(state.saveOwnerAccount.mock.calls[1][1].shop).toMatchObject({
      ntsCheck: null,
      ntsCheckedAt: null,
    });
  });

  it('상세 주소가 비어 있으면 null, 개업일이 오늘이면 된다', async () => {
    await createOwnerAccount(
      input((v) => {
        v.shop.addressDetail = '  ';
        v.shop.openedOn = '2026-10-28';
      }),
    );
    expect(state.saveOwnerAccount.mock.calls[0][1].shop.addressDetail).toBeNull();
  });

  it.each([
    ['하이픈 없는 휴대폰', '01012345678', '010-1234-5678'],
    ['하이픈 없는 지역번호', '0311234567', '031-123-4567'],
    ['0507 안심번호', '0507-1234-5678', '0507-1234-5678'],
    ['하이픈 없는 안심번호', '050712345678', '0507-1234-5678'],
    ['대표번호', '15881234', '1588-1234'],
  ])('전화번호(%s)는 하이픈 넣은 모양으로 저장한다', async (_, raw, saved) => {
    await createOwnerAccount(
      input((v) => {
        v.owner.phone = raw;
        v.shop.phone = raw;
      }),
    );
    const { owner, shop } = state.saveOwnerAccount.mock.calls[0][1];
    expect([owner.phone, shop.phone]).toEqual([saved, saved]);
  });

  it.each<[string, (v: CreateOwnerAccountInput) => void]>([
    ['사업자등록번호 9자리', (v) => void (v.shop.businessRegistrationNumber = '123-45-6789')],
    ['목록에 없는 은행 코드', (v) => void (v.payout.bankCode = '999')],
    ['계좌번호에 글자', (v) => void (v.payout.accountNumber = '110-abc-456789')],
    ['계좌번호 7자리', (v) => void (v.payout.accountNumber = '1234567')],
    ['원장님 전화번호 모양', (v) => void (v.owner.phone = '1234')],
    ['샵 전화번호 자릿수', (v) => void (v.shop.phone = '010-1234-567')],
    ['전화번호에 글자', (v) => void (v.shop.phone = '031-123-abcd')],
    ['없는 업종', (v) => void ((v.shop as { category: string }).category = 'spa')],
    ['날짜 모양', (v) => void (v.shop.openedOn = '2025/03/01')],
    ['미래 개업일', (v) => void (v.shop.openedOn = '2026-10-29')],
    ['빈 상호', (v) => void (v.shop.businessName = '  ')],
  ])('%s → INVALID_INPUT, 저장·주소 변환 안 함', async (_, change) => {
    const result = await createOwnerAccount(input(change));
    expect(result.ok === false && result.error.code).toBe('INVALID_INPUT');
    expect(state.geocode).not.toHaveBeenCalled();
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
  });

  it.each(['supplier', 'privacy', 'payoutInfo'] as const)(
    '필수 동의(%s)가 빠지면 REQUIRED_TERMS_MISSING',
    async (key) => {
      const result = await createOwnerAccount(
        input((v) => void ((v.agreements as Record<string, boolean>)[key] = false)),
      );
      expect(result).toEqual(fail('REQUIRED_TERMS_MISSING', '필수 항목에 모두 동의해 주세요'));
    },
  );

  it.each(['123-45-67890', '1234567890', '111-11-11111'])(
    '검증번호가 맞지 않는 사업자등록번호 %s는 저장하지 않는다(화면을 거치지 않은 요청, #205)',
    async (number) => {
      const result = await createOwnerAccount(
        input((v) => void (v.shop.businessRegistrationNumber = number)),
      );
      expect(result).toEqual(fail('INVALID_INPUT', '사업자등록번호를 다시 확인해 주세요'));
      expect(state.saveOwnerAccount).not.toHaveBeenCalled();
    },
  );

  it('로그인하지 않았으면 UNAUTHENTICATED', async () => {
    state.user = null;
    expect(await createOwnerAccount(input())).toEqual({
      ok: false,
      error: { code: 'UNAUTHENTICATED', message: '다시 로그인해 주세요' },
    });
  });

  it('등록증이 본인 가입 폴더의 것이 아니면 INVALID_PATH', async () => {
    for (const path of [
      `users/someone-else/0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d.jpg`,
      `shops/shop-1/0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d.jpg`,
      'test/business-doc.pdf',
    ]) {
      const result = await createOwnerAccount(input((v) => void (v.shop.businessDocPath = path)));
      expect(result.ok === false && result.error.code).toBe('INVALID_PATH');
    }
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
  });

  it('이미 샵에 연결된 계정(원장님, 디자이너·매니저)이면 주소 변환 전에 ALREADY_EXISTS', async () => {
    state.account = { ownerId: 'owner-0', shopId: 'shop-0' };
    expect(await createOwnerAccount(input())).toEqual(
      fail('ALREADY_EXISTS', '이미 원장님 계정이 있어요'),
    );
    expect(state.geocode).not.toHaveBeenCalled();
  });

  it('샵 없는 원장님 쪽 계정(나왔거나 내보내진 디자이너·매니저)은 이름·번호를 넘긴 값으로 신청한다(S-415)', async () => {
    state.account = { ownerId: 'owner-0', shopId: null };
    state.saveOwnerAccount.mockResolvedValue({ ownerId: 'owner-0', shopId: 'shop-9' });
    const result = await createOwnerAccount(
      input((value) => {
        value.owner = { name: '박새샵', phone: '01000000000' };
      }),
    );
    expect(result).toEqual(ok({ ownerId: 'owner-0', shopId: 'shop-9' }));
    expect(state.saveOwnerAccount.mock.calls[0][1]).toMatchObject({
      userId: USER,
      owner: { name: '박새샵', phone: '010-0000-0000' },
    });
    expect(state.scheduleShopReview).toHaveBeenCalledWith('shop-9');
  });

  it('저장하기 전에 계정을 잠그고 나서 되살릴 계정이 있는지 다시 본다(탈퇴하는 중이면 끝난 뒤에 본다)', async () => {
    state.saveOwnerAccount.mockImplementation(async () => {
      state.steps.push('save');
      return { ownerId: 'owner-1', shopId: 'shop-1' };
    });
    expect((await createOwnerAccount(input())).ok).toBe(true);
    expect(state.steps).toEqual([`lock:tx:${USER}`, 'restorable:tx', 'save']);
  });

  it('되살리기 기간 안에 탈퇴한 원장님 계정이 있으면 국세청·주소 변환 전에 WITHDRAWN_RESTORABLE(#154)', async () => {
    state.restorable = [true];
    expect(await createOwnerAccount(input())).toEqual(
      fail(
        'WITHDRAWN_RESTORABLE',
        '탈퇴한 지 30일이 지나지 않아 새 계정을 만들 수 없어요. 탈퇴한 계정을 되살릴 수 있어요',
      ),
    );
    expect(state.restorableChecks).toEqual([
      ['db', { userId: USER, accountType: 'owner', now: new Date('2026-10-28T06:00:00Z') }],
    ]);
    expect(state.nts).not.toHaveBeenCalled();
    expect(state.geocode).not.toHaveBeenCalled();
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
  });

  it('주소 변환을 기다리는 사이 탈퇴했으면 저장 트랜잭션 안에서 다시 보고 WITHDRAWN_RESTORABLE, 모드를 바꾸지 않는다', async () => {
    state.restorable = [false, true];
    expect(await createOwnerAccount(input())).toMatchObject({
      ok: false,
      error: { code: 'WITHDRAWN_RESTORABLE' },
    });
    expect(state.restorableChecks.map(([db]) => db)).toEqual(['db', 'tx']);
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
    expect(state.cookieSet).not.toHaveBeenCalled();
    expect(state.scheduleShopReview).not.toHaveBeenCalled();
  });

  it('동시에 두 번 눌러 저장 단계에서 겹치면 ALREADY_EXISTS이고 모드를 바꾸지 않고 심사도 예약하지 않는다', async () => {
    state.saveOwnerAccount.mockResolvedValue(null);
    expect(await createOwnerAccount(input())).toEqual(
      fail('ALREADY_EXISTS', '이미 원장님 계정이 있어요'),
    );
    expect(state.cookieSet).not.toHaveBeenCalled();
    expect(state.scheduleShopReview).not.toHaveBeenCalled();
  });

  it('주소 변환 실패는 후보 목록까지 그대로 돌려준다(#51)', async () => {
    const ambiguous = {
      ok: false,
      error: {
        code: 'ADDRESS_AMBIGUOUS',
        message: '주소가 여러 개 나와요. 하나를 골라 주세요',
        candidates: [{ roadAddress: '경기 안산시 단원구 중앙대로 1', jibunAddress: null }],
      },
    };
    state.geocode.mockResolvedValue(ambiguous);
    expect(await createOwnerAccount(input())).toEqual(ambiguous);
    expect(state.saveOwnerAccount).not.toHaveBeenCalled();
  });
});

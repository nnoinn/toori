// 운영자: 승인된 샵 사업자 정보 수정 (#50 4장, W18). 로그인·DB 저장·등록증 경로 확인은 가짜로 바꾼다.
// 입력 규칙은 원장님과 같은 validateBusinessInput을 그대로 쓴다. 실제 저장 내용은 business-info-store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { businessNumberCheckDigit } from '@/lib/business-number';
import { fail, ok } from '@/lib/result';

const SHOP = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const NOW = new Date('2026-11-10T03:00:00.000Z');
const OLD_NUMBER = `123456789${businessNumberCheckDigit('123456789')}`;
const NEW_NUMBER = `220818765${businessNumberCheckDigit('220818765')}`;
const DOC = `shops/${SHOP}/old.pdf`;

const state = vi.hoisted(() => ({
  auth: null as unknown,
  current: null as Record<string, string> | null,
  /** 잠근 뒤 다시 읽은 값. undefined면 처음 읽은 값과 같다 */
  locked: undefined as Record<string, string> | null | undefined,
  inTransaction: false,
  /** 외부 확인을 부른 순서와, 그때 샵을 잠근 트랜잭션 안이었는지 */
  external: [] as { name: 'nts' | 'mask'; inTransaction: boolean }[],
  saves: [] as Record<string, unknown>[],
  docCheck: null as unknown,
  docChecks: [] as { owner: unknown; path: string }[],
  nts: { result: 'skipped' } as { result: string },
  ntsCalls: [] as unknown[],
  mask: null as unknown,
  maskCalls: [] as unknown[],
  /** 대기 줄에 남긴 것과, 그때 돌려줄 '앞서 기다리던 파일' */
  intakes: [] as { input: unknown; inTransaction: boolean }[],
  replacedWait: null as string | null,
  removed: [] as { path: string; inTransaction: boolean }[],
}));

vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: string) => unknown) => {
      state.inTransaction = true;
      try {
        return await run('tx');
      } finally {
        state.inTransaction = false;
      }
    },
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/storage', () => ({
  assertBusinessDocPath: async (owner: unknown, path: string) => {
    state.docChecks.push({ owner, path });
    return state.docCheck;
  },
}));
// 국세청 진위확인(#208)은 결과만 바꿔 끼운다
vi.mock('./nts', async (original) => ({
  ...(await original<typeof import('./nts')>()),
  checkBusinessWithNts: async (input: unknown) => {
    state.ntsCalls.push(input);
    state.external.push({ name: 'nts', inTransaction: state.inTransaction });
    return state.nts;
  },
}));
// 새 등록증 가리기(A-115)는 결과만 바꿔 끼운다. 가리는 일 자체는 business-doc-intake.test.ts가 본다
vi.mock('./business-doc-intake', () => ({
  intakeNewBusinessDoc: async (input: unknown) => {
    state.maskCalls.push(input);
    state.external.push({ name: 'mask', inTransaction: state.inTransaction });
    return state.mask;
  },
}));
// 대기 줄이 실제로 어떻게 남는지는 business-doc-wait-store.db.test.ts가 본다
vi.mock('./business-doc-wait-store', () => ({
  recordBusinessDocIntake: async (_tx: unknown, input: unknown) => {
    state.intakes.push({ input, inTransaction: state.inTransaction });
    return state.replacedWait;
  },
}));
vi.mock('@/server/storage/business-doc-file', () => ({
  removeBusinessDocFile: async (path: string) => {
    state.removed.push({ path, inTransaction: state.inTransaction });
  },
}));
vi.mock('./business-info-store', async (original) => ({
  ...(await original<typeof import('./business-info-store')>()),
  readBusinessInfo: async () => state.current,
  lockBusinessInfo: async () => (state.locked === undefined ? state.current : state.locked),
  saveBusinessUpdate: async (_tx: unknown, input: Record<string, unknown>) => {
    state.saves.push(input);
  },
}));

const { updateShopBusinessInfo: update } = await import('./business-info');
const { BUSINESS_FIELDS } = await import('./business-info-store');

/** 창을 연 때 본 값(seen)을 적지 않으면 지금 값을 보고 있던 것으로 부른다 */
function updateShopBusinessInfo(
  shopId: string,
  change: Parameters<typeof update>[1],
  seen: unknown = state.current ?? undefined,
) {
  return update(shopId, change, seen);
}

/** 샵 상태와 원장님 id를 뺀 사업자 정보 */
function pickBusiness(saved: Record<string, string>) {
  return Object.fromEntries(BUSINESS_FIELDS.map((field) => [field, saved[field]]));
}

function input(extra: Record<string, string> = {}) {
  return {
    businessName: '투리 헤어',
    representativeName: '김원장',
    businessRegistrationNumber: OLD_NUMBER.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
    openedOn: '2025-03-01',
    businessDocPath: DOC,
    reason: '11/10 카카오톡 문의',
    ...extra,
  };
}

beforeEach(() => {
  state.auth = ok({ userId: 'admin-1' });
  state.current = {
    status: 'approved',
    businessName: '투리 헤어',
    representativeName: '김원장',
    businessRegistrationNumber: OLD_NUMBER,
    openedOn: '2025-03-01',
    businessDocPath: DOC,
    ownerId: 'owner-1',
  };
  state.locked = undefined;
  state.inTransaction = false;
  state.external = [];
  state.saves = [];
  state.docCheck = ok(null);
  state.docChecks = [];
  state.nts = { result: 'skipped' };
  state.ntsCalls = [];
  state.mask = ok({ path: `shops/${SHOP}/new.pdf`, wait: null });
  state.maskCalls = [];
  state.intakes = [];
  state.replacedWait = null;
  state.removed = [];
});

describe('updateShopBusinessInfo', () => {
  it('바뀐 칸만 저장하고 사유와 바뀐 칸을 넘긴다. 번호는 숫자만 저장한다', async () => {
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ businessName: '  투리 헤어 2호점 ', businessRegistrationNumber: NEW_NUMBER }),
    );
    expect(result).toEqual({
      ok: true,
      data: { changed: ['businessName', 'businessRegistrationNumber'], docWaiting: false },
    });
    expect(state.saves).toEqual([
      {
        shopId: SHOP,
        adminId: 'admin-1',
        // 번호가 바뀌어 국세청에 다시 확인한다. 키가 없어 건너뛰면 예전 확인 결과를 비운다(#208)
        values: {
          businessName: '투리 헤어 2호점',
          businessRegistrationNumber: NEW_NUMBER,
          ntsCheck: null,
          ntsCheckedAt: null,
        },
        changed: ['businessName', 'businessRegistrationNumber'],
        docWaiting: false,
        reason: '11/10 카카오톡 문의',
      },
    ]);
    expect(state.docChecks).toEqual([]);
    // 등록증을 바꾸지 않았으면 기다리던 등록증을 건드리지 않는다
    expect(state.intakes).toEqual([]);
  });

  it('번호·개업일자·대표자 이름을 바꿀 때 국세청 결과가 다르면 저장하지 않고, 맞으면 결과와 시각을 남긴다(#208)', async () => {
    state.nts = { result: 'mismatch' };
    const blocked = await updateShopBusinessInfo(
      SHOP,
      input({ businessRegistrationNumber: NEW_NUMBER }),
    );
    expect(blocked.ok ? null : blocked.error.code).toBe('NTS_MISMATCH');
    expect(state.saves).toEqual([]);
    expect(state.ntsCalls).toEqual([
      { businessNumber: NEW_NUMBER, openedOn: '2025-03-01', representativeName: '김원장' },
    ]);

    state.nts = { result: 'verified' };
    await updateShopBusinessInfo(SHOP, input({ representativeName: '이원장' }));
    expect(state.saves[0].values).toMatchObject({ ntsCheck: 'verified', ntsCheckedAt: NOW });
  });

  it('상호만 바꾸면 국세청에 다시 확인하지 않는다(#208)', async () => {
    await updateShopBusinessInfo(SHOP, input({ businessName: '투리 헤어 3호점' }));
    expect(state.ntsCalls).toEqual([]);
    expect(state.saves[0].values).toEqual({ businessName: '투리 헤어 3호점' });
  });

  it('하이픈을 넣어 저장된 같은 번호는 바뀐 것으로 보지 않는다', async () => {
    state.current = {
      ...state.current!,
      businessRegistrationNumber: OLD_NUMBER.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
    };
    const result = await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }));
    expect(result.ok && result.data.changed).toEqual(['representativeName']);
  });

  it('등록증을 바꾸면 그 샵 폴더의 경로인지 확인하고, 아니면 저장하지 않는다', async () => {
    const newDoc = `shops/${SHOP}/new.pdf`;
    expect(await updateShopBusinessInfo(SHOP, input({ businessDocPath: newDoc }))).toEqual({
      ok: true,
      data: { changed: ['businessDocPath'], docWaiting: false },
    });
    expect(state.docChecks).toEqual([{ owner: { shopId: SHOP }, path: newDoc }]);

    state.docCheck = fail('INVALID_PATH', '올린 파일 경로가 올바르지 않아요');
    expect(
      await updateShopBusinessInfo(SHOP, input({ businessDocPath: 'shops/other/x.pdf' })),
    ).toEqual(state.docCheck);
    expect(state.saves).toHaveLength(1);
  });

  it('새 등록증은 뒷자리를 가린 뒤 돌려받은 경로로 저장한다(A-115)', async () => {
    const uploaded = `shops/${SHOP}/uploaded.pdf`;
    const masked = `shops/${SHOP}/masked.jpg`;
    state.mask = ok({ path: masked, wait: null });
    await updateShopBusinessInfo(SHOP, input({ businessDocPath: uploaded }));
    expect(state.maskCalls).toEqual([{ ownerId: 'owner-1', path: uploaded }]);
    expect(state.saves[0].values).toEqual({ businessDocPath: masked });
    // 앞서 기다리던 등록증이 있으면 대기를 끝내게 결과를 넘긴다
    expect(state.intakes).toEqual([
      { input: { shopId: SHOP, path: masked, wait: null, now: NOW }, inTransaction: true },
    ]);
    expect(state.removed).toEqual([]);
  });

  it("한도·AI 오류로 가리지 못하면 막지 않고 '가리기 대기'로 받는다. 샵은 예전 등록증을 그대로 쓴다(AIREVIEW-12)", async () => {
    const uploaded = `shops/${SHOP}/uploaded.pdf`;
    state.mask = ok({ path: uploaded, wait: 'ai_limit' });
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ businessName: '투리 헤어 5호점', businessDocPath: uploaded }),
    );
    expect(result).toEqual({
      ok: true,
      data: { changed: ['businessName', 'businessDocPath'], docWaiting: true },
    });
    // 나머지 칸은 저장하고 등록증 경로는 바꾸지 않는다
    expect(state.saves[0]).toMatchObject({
      values: { businessName: '투리 헤어 5호점' },
      changed: ['businessName', 'businessDocPath'],
      docWaiting: true,
    });
    expect(state.saves[0].values).not.toHaveProperty('businessDocPath');
    expect(state.intakes).toEqual([
      { input: { shopId: SHOP, path: uploaded, wait: 'ai_limit', now: NOW }, inTransaction: true },
    ]);
  });

  it('앞서 기다리던 다른 등록증은 저장이 끝난 뒤 바로 지우고, 저장하지 못했으면 지우지 않는다', async () => {
    state.replacedWait = `shops/${SHOP}/older.pdf`;
    const change = input({ businessDocPath: `shops/${SHOP}/new.pdf` });
    await updateShopBusinessInfo(SHOP, change);
    expect(state.removed).toEqual([{ path: `shops/${SHOP}/older.pdf`, inTransaction: false }]);

    state.locked = { ...state.current!, businessName: '다른 운영자가 바꾼 상호' };
    await updateShopBusinessInfo(SHOP, change);
    expect(state.removed).toHaveLength(1);
    expect(state.intakes).toHaveLength(1);
  });

  it('등록증을 가리지 못하면 저장하지 않고 이유를 돌려준다(A-115)', async () => {
    state.mask = fail('DOC_NOT_MASKED', '뒷자리를 가리지 못했어요');
    expect(
      await updateShopBusinessInfo(SHOP, input({ businessDocPath: `shops/${SHOP}/new.pdf` })),
    ).toEqual(state.mask);
    expect(state.saves).toEqual([]);
  });

  it('등록증을 바꾸지 않았으면(같은 파일) 가리는 일도 AI도 부르지 않는다(A-115)', async () => {
    await updateShopBusinessInfo(SHOP, input({ businessName: '투리 헤어 4호점' }));
    expect(state.maskCalls).toEqual([]);
  });

  it('국세청과 AI는 샵을 잠그기 전에 부른다. 잠근 동안 손님의 예약이 기다리지 않게(#885)', async () => {
    await updateShopBusinessInfo(
      SHOP,
      input({ representativeName: '이원장', businessDocPath: `shops/${SHOP}/new.pdf` }),
    );
    expect(state.external).toEqual([
      { name: 'nts', inTransaction: false },
      { name: 'mask', inTransaction: false },
    ]);
    expect(state.saves).toHaveLength(1);
  });

  it('국세청에서 막힐 저장이면 등록증을 가리지 않는다(가리기는 올린 원본을 지운다)', async () => {
    state.nts = { result: 'closed' };
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ representativeName: '이원장', businessDocPath: `shops/${SHOP}/new.pdf` }),
    );
    expect(result.ok === false && result.error.code).toBe('NTS_CLOSED');
    expect(state.maskCalls).toEqual([]);
  });

  it.each([
    ['상호가', { businessName: '다른 운영자가 바꾼 상호' }],
    ['등록증이', { businessDocPath: `shops/${SHOP}/other.pdf` }],
  ])('확인하는 동안 %s 바뀌었으면 덮어쓰지 않고 새로 보라고 한다', async (_, changedBy) => {
    state.locked = { ...state.current!, ...changedBy };
    const result = await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }));
    expect(result.ok === false && result.error).toMatchObject({
      code: 'CHANGED_MEANWHILE',
      latest: changedBy,
    });
    // 새 등록증을 올리지 않았으면 다시 보낼 경로도 없다
    expect(result.ok === false && result.error).not.toHaveProperty('docPath');
    expect(state.saves).toEqual([]);
  });

  it.each([
    ['businessName', '다른 운영자가 바꾼 상호', '상호'],
    ['representativeName', '이원장', '대표자명'],
    ['businessRegistrationNumber', NEW_NUMBER, '사업자등록번호'],
    ['openedOn', '2025-04-01', '개업일자'],
    ['businessDocPath', `shops/${SHOP}/masked.jpg`, '사업자등록증'],
  ])(
    '창을 연 뒤 %s가 바뀌었으면 예전 값으로 되돌리지 않고, 무엇이 바뀌었는지와 지금 값을 돌려준다(OPS-59)',
    async (field, value, label) => {
      const seen = { ...state.current! };
      state.current = { ...state.current!, [field]: value };
      const result = await updateShopBusinessInfo(
        SHOP,
        // 고친 칸은 상호뿐인데 다른 칸에는 창을 연 때의 값이 들어 있다. 새 등록증도 올렸다
        input({ businessName: '투리 헤어 2호점', businessDocPath: `shops/${SHOP}/new.pdf` }),
        seen,
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'CHANGED_MEANWHILE',
          message: `그사이 바뀐 값이 있어요: ${label}. 새로 보고 다시 해 주세요`,
          latest: pickBusiness(state.current),
        },
      });
      expect(state.saves).toEqual([]);
      // 국세청도 AI도 부르지 않는다. 가리기는 올린 원본을 지워서, 막힌 뒤 다시 저장하지 못하게 된다
      expect(state.external).toEqual([]);
    },
  );

  it('창을 연 때의 값을 보내지 않으면 비교할 수 없으므로 저장하지 않는다(OPS-59)', async () => {
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ businessName: '투리 헤어 2호점' }),
      {},
    );
    expect(result.ok === false && result.error).toMatchObject({
      code: 'CHANGED_MEANWHILE',
      message: '화면의 값을 확인하지 못했어요. 새로 보고 다시 해 주세요',
    });
    expect(state.saves).toEqual([]);
  });

  it('새 등록증을 가린 뒤에 막혔으면 다시 저장할 경로를 돌려준다. 처음 올린 파일은 지워졌다(OPS-59)', async () => {
    const masked = `shops/${SHOP}/masked.jpg`;
    state.mask = ok({ path: masked, wait: null });
    state.locked = { ...state.current!, businessName: '다른 운영자가 바꾼 상호' };
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ businessDocPath: `shops/${SHOP}/new.pdf` }),
    );
    expect(result.ok === false && result.error).toMatchObject({
      code: 'CHANGED_MEANWHILE',
      docPath: masked,
    });
    expect(state.saves).toEqual([]);
    expect(state.intakes).toEqual([]);
  });

  it('승인이 풀린 샵이면 값이 바뀌었어도 승인된 샵만 고친다고 먼저 알린다', async () => {
    const seen = { ...state.current! };
    state.current = { ...state.current!, status: 'withdrawn', businessName: '바뀐 상호' };
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ representativeName: '박원장' }),
      seen,
    );
    expect(result.ok === false && result.error.code).toBe('INVALID_STATUS');
  });

  it('확인하는 동안 승인이 풀렸거나 샵이 없어졌으면 저장하지 않는다', async () => {
    state.locked = { ...state.current!, status: 'withdrawn' };
    const withdrawn = await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }));
    expect(withdrawn.ok === false && withdrawn.error.code).toBe('INVALID_STATUS');

    state.locked = null;
    const missing = await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }));
    expect(missing.ok === false && missing.error.code).toBe('SHOP_NOT_FOUND');
    expect(state.saves).toEqual([]);
  });

  it('입력이 틀리거나 사유가 없으면 칸마다 문구를 돌려주고 DB를 보지 않는다', async () => {
    state.current = null;
    const result = await updateShopBusinessInfo(
      SHOP,
      input({ businessRegistrationNumber: '1234567890', openedOn: '2026-11-11', reason: '  ' }),
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: '입력한 내용을 다시 확인해 주세요',
        fieldErrors: {
          businessRegistrationNumber: '사업자등록번호를 다시 확인해 주세요',
          openedOn: '개업일자는 오늘이나 그 전 날짜여야 해요',
          reason: '변경 사유를 입력해 주세요',
        },
      },
    });
  });

  it('사유는 200자까지', async () => {
    const longest = await updateShopBusinessInfo(
      SHOP,
      input({ businessName: '투리 헤어 6호점', reason: '가'.repeat(200) }),
    );
    expect(longest.ok).toBe(true);
    const result = await updateShopBusinessInfo(SHOP, input({ reason: '가'.repeat(201) }));
    expect(result.ok === false && result.error.fieldErrors?.reason).toBe(
      '200자 이하로 입력해 주세요',
    );
  });

  it('승인 전 샵, 없는 샵, 바뀐 것이 없으면 저장하지 않는다', async () => {
    state.current = { ...state.current!, status: 'pending' };
    const pending = await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }));
    expect(pending.ok === false && pending.error.code).toBe('INVALID_STATUS');

    state.current = null;
    const missing = await updateShopBusinessInfo(SHOP, input());
    expect(missing.ok === false && missing.error.code).toBe('SHOP_NOT_FOUND');

    state.current = {
      status: 'approved',
      businessName: '투리 헤어',
      representativeName: '김원장',
      businessRegistrationNumber: OLD_NUMBER,
      openedOn: '2025-03-01',
      businessDocPath: DOC,
    };
    expect(await updateShopBusinessInfo(SHOP, input())).toEqual(
      fail('NO_CHANGE', '바뀐 내용이 없어요'),
    );
    expect(state.saves).toEqual([]);
  });

  it('운영자가 아니거나 샵 id 모양이 아니면 아무것도 하지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '접근 권한이 없어요');
    expect(await updateShopBusinessInfo(SHOP, input({ representativeName: '박원장' }))).toEqual(
      state.auth,
    );
    state.auth = ok({ userId: 'admin-1' });
    const badId = await updateShopBusinessInfo(
      'not-a-uuid',
      input({ representativeName: '박원장' }),
    );
    expect(badId.ok === false && badId.error.code).toBe('SHOP_NOT_FOUND');
    expect(state.saves).toEqual([]);
  });
});

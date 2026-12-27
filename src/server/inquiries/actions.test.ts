// 문의하기 (C-109·S-413, 연결 31 #719). 권한(세션 계정), 입력 검사, 사진 경로(내 폴더·실제 파일·한 번만), 관련 예약(내 것만),
// 똑같은 문의를 다시 보낸 때(앞의 문의를 돌려줌), 저장 오류, 저장 뒤 새로 읽기, 사진 업로드 주소(계정 폴더)를 본다. DB와 Storage는 가짜로 바꿔서 DB 없이 돈다. 남의 예약·남의 문의는 store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const OWNER_ID = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
const SHOP_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const OTHER_ID = '8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e';
const RESERVATION_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const INQUIRY_ID = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const FILE_A = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const FILE_B = '1b2c3d4e-5f6a-4b7c-9d8e-9f0a1b2c3d4e';
const CREATED_AT = new Date('2026-12-03T03:00:00Z');

const CUSTOMER = { kind: 'customer', userId: 'u', customerId: CUSTOMER_ID };
const OWNER = { kind: 'owner', userId: 'u', ownerId: OWNER_ID, shopId: SHOP_ID };
const photo = (file: string) => `customers/${CUSTOMER_ID}/${file}.jpg`;

const state = vi.hoisted(() => ({
  auth: null as unknown,
  reservation: null as unknown,
  stored: [] as string[],
  attached: [] as string[],
  resent: null as unknown,
  throwOnInsert: false,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => Promise<unknown>) => run('tx') }),
}));
vi.mock('next/cache', () => ({ refresh: () => state.calls.push(['refresh', null]) }));
vi.mock('./sender', () => ({ requireInquirySender: async () => state.auth }));
vi.mock('./store', () => ({
  readSenderReservation: async (_db: unknown, input: unknown) => {
    state.calls.push(['reservation', input]);
    return state.reservation;
  },
  lockInquirySender: async (_tx: unknown, sender: unknown) => {
    state.calls.push(['lock', sender]);
  },
  findResentInquiry: async (_tx: unknown, draft: unknown) => {
    state.calls.push(['resent', draft]);
    return state.resent;
  },
  readStoredInquiryPhotos: async (_db: unknown, paths: string[]) => {
    state.calls.push(['stored', paths]);
    return new Set(state.stored);
  },
  readAttachedInquiryPhotos: async (_db: unknown, paths: string[]) => {
    state.calls.push(['attached', paths]);
    return new Set(state.attached);
  },
  insertInquiry: async (_db: unknown, input: unknown) => {
    state.calls.push(['insert', input]);
    if (state.throwOnInsert) throw new Error('연결 끊김');
    return { id: INQUIRY_ID, createdAt: CREATED_AT };
  },
}));
vi.mock('@/server/storage/signed-upload', async (original) => ({
  ...(await original<typeof import('@/server/storage/signed-upload')>()),
  signUpload: async (bucket: string, path: string) => {
    state.calls.push(['sign', { bucket, path }]);
    return ok({ path, token: 't', signedUrl: 'https://example.test/upload' });
  },
}));

const { createInquiryPhotoUploadUrl, submitInquiry } = await import('./actions');

const INPUT = {
  account: 'customer' as const,
  category: 'booking_payment',
  body: '  환불이 언제 들어오나요?  ',
  photoPaths: [photo(FILE_A), photo(FILE_B)],
  reservationId: RESERVATION_ID,
  // 입력에 다른 계정 id를 넣어도 쓰지 않는다
  customerId: OTHER_ID,
};

/** INPUT을 다듬은 것. 똑같은 문의를 찾을 때와 저장할 때 같은 값을 쓴다 */
const DRAFT = {
  sender: CUSTOMER,
  category: 'booking_payment',
  body: '환불이 언제 들어오나요?',
  photoPaths: [photo(FILE_A), photo(FILE_B)],
  reservationId: RESERVATION_ID,
};

const names = () => state.calls.map(([name]) => name);

beforeEach(() => {
  state.auth = ok(CUSTOMER);
  state.reservation = { id: RESERVATION_ID, shopName: '샵', startAt: CREATED_AT, menuName: '커트' };
  state.stored = [photo(FILE_A), photo(FILE_B)];
  state.attached = [];
  state.resent = null;
  state.throwOnInsert = false;
  state.calls = [];
});

describe('문의 사진 올리기 주소', () => {
  it('지금 계정 폴더(고객 customers/, 원장님 owners/)의 경로로 주소를 만든다', async () => {
    const result = await createInquiryPhotoUploadUrl({ contentType: 'image/png', size: 1000 });
    expect(result).toMatchObject({ ok: true });
    state.auth = ok(OWNER);
    await createInquiryPhotoUploadUrl({ contentType: 'image/webp', size: 1000 });
    expect(state.calls).toEqual([
      [
        'sign',
        {
          bucket: 'inquiry-photos',
          path: expect.stringMatching(new RegExp(`^customers/${CUSTOMER_ID}/[0-9a-f-]{36}\\.png$`)),
        },
      ],
      [
        'sign',
        {
          bucket: 'inquiry-photos',
          path: expect.stringMatching(new RegExp(`^owners/${OWNER_ID}/[0-9a-f-]{36}\\.webp$`)),
        },
      ],
    ]);
  });

  it('JPG·PNG·WEBP 5MB까지만, 로그인 실패는 그대로이고 주소를 만들지 않는다', async () => {
    expect(
      await createInquiryPhotoUploadUrl({ contentType: 'application/pdf', size: 1000 }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_FILE_TYPE' } });
    expect(
      await createInquiryPhotoUploadUrl({ contentType: 'image/jpeg', size: 5_000_001 }),
    ).toMatchObject({ ok: false, error: { code: 'FILE_TOO_LARGE' } });
    state.auth = fail('UNAUTHENTICATED', '로그인이 필요해요');
    expect(
      await createInquiryPhotoUploadUrl({ contentType: 'image/jpeg', size: 1000 }),
    ).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(state.calls).toEqual([]);
  });
});

describe('문의 보내기', () => {
  it('세션 계정으로 다듬은 내용·사진·관련 예약을 저장한다(입력의 계정 id는 쓰지 않는다). 저장하면 화면을 새로 읽게 한다', async () => {
    expect(await submitInquiry(INPUT)).toEqual({
      ok: true,
      data: { inquiryId: INQUIRY_ID, createdAt: CREATED_AT },
    });
    expect(state.calls).toEqual([
      ['reservation', { sender: CUSTOMER, reservationId: RESERVATION_ID }],
      ['lock', CUSTOMER],
      ['resent', DRAFT],
      ['stored', [photo(FILE_A), photo(FILE_B)]],
      ['attached', [photo(FILE_A), photo(FILE_B)]],
      ['insert', DRAFT],
      ['refresh', null],
    ]);
  });

  it('똑같은 문의를 다시 보내면 새로 만들지 않고 앞의 문의를 돌려준다. 사진이 앞의 문의에 이미 붙어 있어도 된다(#1127)', async () => {
    state.resent = { id: OTHER_ID, createdAt: CREATED_AT };
    state.attached = [photo(FILE_A), photo(FILE_B)];
    expect(await submitInquiry(INPUT)).toEqual({
      ok: true,
      data: { inquiryId: OTHER_ID, createdAt: CREATED_AT },
    });
    // 답을 못 받은 앞의 보내기는 목록을 새로 읽지 못했으므로 이때도 새로 읽는다
    expect(names()).toEqual(['reservation', 'lock', 'resent', 'refresh']);
  });

  it('사진·관련 예약 없이도 보낸다(원장님은 원장님 유형)', async () => {
    state.auth = ok(OWNER);
    expect(
      await submitInquiry({ account: 'owner', category: 'listing', body: '매물이 안 올라가요' }),
    ).toMatchObject({ ok: true });
    const draft = {
      sender: OWNER,
      category: 'listing',
      body: '매물이 안 올라가요',
      photoPaths: [],
      reservationId: null,
    };
    expect(state.calls).toEqual([
      ['lock', OWNER],
      ['resent', draft],
      ['insert', draft],
      ['refresh', null],
    ]);
  });

  it('화면이 연 계정과 지금 로그인한 계정이 다르면 DB를 부르지 않고 ACCOUNT_CHANGED(#719)', async () => {
    const changed = {
      ok: false,
      error: {
        code: 'ACCOUNT_CHANGED',
        message: '계정이 바뀌었어요. 새로 고친 뒤 다시 보내 주세요',
      },
    };
    // 고객 화면에서 쓰다가 원장님 계정으로 바꿈: 두 계정에 다 있는 유형이라도 원장님 문의로 저장하지 않는다
    state.auth = ok(OWNER);
    expect(await submitInquiry({ ...INPUT, category: 'bug', photoPaths: [] })).toEqual(changed);
    state.auth = ok(CUSTOMER);
    expect(await submitInquiry({ ...INPUT, account: 'owner', category: 'bug' })).toEqual(changed);
    // 계정을 넘기지 않으면 보내지 않는다
    expect(await submitInquiry({ ...INPUT, account: undefined as unknown as 'customer' })).toEqual(
      changed,
    );
    expect(state.calls).toEqual([]);
  });

  it('로그인 실패와 입력 검사 실패는 DB를 부르지 않는다', async () => {
    state.auth = fail('WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요');
    expect(await submitInquiry(INPUT)).toMatchObject({ ok: false, error: { code: 'WRONG_MODE' } });
    state.auth = ok(OWNER);
    expect(await submitInquiry({ ...INPUT, account: 'owner' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '문의 유형을 골라 주세요' },
    });
    state.auth = ok(CUSTOMER);
    expect(await submitInquiry({ ...INPUT, body: ' \n ' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '내용을 적어 주세요' },
    });
    expect(
      await submitInquiry({
        ...INPUT,
        photoPaths: [photo(FILE_A), photo(FILE_B), photo(FILE_A), photo(FILE_B)],
      }),
    ).toMatchObject({ error: { code: 'INVALID_INPUT', message: '사진은 3장까지 올릴 수 있어요' } });
    expect(state.calls).toEqual([]);
  });

  it('사진 경로가 내 폴더가 아니거나 같은 사진이 두 번이면 DB를 부르지 않고 INVALID_PATH', async () => {
    for (const photoPaths of [
      [`customers/${OTHER_ID}/${FILE_A}.jpg`],
      [`owners/${CUSTOMER_ID}/${FILE_A}.jpg`],
      [`customers/${CUSTOMER_ID}/../${FILE_A}.jpg`],
      [photo(FILE_A), photo(FILE_A)],
    ]) {
      expect(await submitInquiry({ ...INPUT, photoPaths }), photoPaths.join()).toEqual({
        ok: false,
        error: { code: 'INVALID_PATH', message: '올린 파일을 다시 올려 주세요' },
      });
    }
    expect(state.calls).toEqual([]);
  });

  it('버킷에 없는 사진이나 이미 다른 문의에 붙은 사진이면 INVALID_PATH이고 저장하지 않는다', async () => {
    state.stored = [photo(FILE_A)];
    expect(await submitInquiry(INPUT)).toMatchObject({ error: { code: 'INVALID_PATH' } });
    state.stored = [photo(FILE_A), photo(FILE_B)];
    state.attached = [photo(FILE_B)];
    expect(await submitInquiry(INPUT)).toMatchObject({ error: { code: 'INVALID_PATH' } });
    expect(names()).not.toContain('insert');
    expect(names()).not.toContain('refresh');
  });

  it('관련 예약이 id 모양이 아니면 DB를 부르지 않고, 없거나 남의 예약이면 저장하지 않고 RESERVATION_NOT_FOUND', async () => {
    expect(await submitInquiry({ ...INPUT, reservationId: 'x' })).toEqual({
      ok: false,
      error: { code: 'RESERVATION_NOT_FOUND', message: '그 예약을 찾을 수 없어요' },
    });
    expect(state.calls).toEqual([]);
    state.reservation = null;
    expect(await submitInquiry(INPUT)).toMatchObject({ error: { code: 'RESERVATION_NOT_FOUND' } });
    expect(names()).toEqual(['reservation']);
  });

  it('저장하다 오류가 나면 SAVE_FAILED', async () => {
    state.throwOnInsert = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await submitInquiry(INPUT)).toEqual({
      ok: false,
      error: { code: 'SAVE_FAILED', message: '문의를 보내지 못했어요. 잠시 후 다시 시도해 주세요' },
    });
    expect(names()).not.toContain('refresh');
  });
});

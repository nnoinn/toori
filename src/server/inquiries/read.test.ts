// 내 문의 목록·상세와 쓰기 창의 관련 예약 (C-109·S-413, 연결 31 #719). 세션 계정으로만 읽고, 남의 것·모양이 틀린 id는 찾을 수 없다고 답하고,
// 사진은 잠깐 열리는 주소로 준다. DB와 Storage는 가짜로 바꿔서 DB 없이 돈다. 남의 문의·남의 예약을 거르는 것은 store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const INQUIRY_ID = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const RESERVATION_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const CREATED_AT = new Date('2026-12-03T03:00:00Z');
const ANSWERED_AT = new Date('2026-12-04T03:00:00Z');
const CUSTOMER = { kind: 'customer', userId: 'u', customerId: CUSTOMER_ID };
const RESERVATION = {
  id: RESERVATION_ID,
  shopName: '샘플 헤어',
  startAt: CREATED_AT,
  menuName: '커트',
};

const ROW = {
  id: INQUIRY_ID,
  category: 'booking_payment',
  body: '환불이\n언제 들어오나요?',
  photoPaths: ['customers/c/a.jpg', 'customers/c/b.png'],
  status: 'answered',
  answer: '영업일 3일 안에 들어와요',
  answeredAt: ANSWERED_AT,
  createdAt: CREATED_AT,
  reservation: RESERVATION,
};

const state = vi.hoisted(() => ({
  auth: null as unknown,
  rows: [] as unknown[],
  row: null as unknown,
  reservation: null as unknown,
  signed: null as unknown,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('./sender', () => ({ requireInquirySender: async () => state.auth }));
vi.mock('./store', () => ({
  selectSenderInquiries: async (_db: unknown, sender: unknown) => {
    state.calls.push(['list', sender]);
    return state.rows;
  },
  selectSenderInquiry: async (_db: unknown, input: unknown) => {
    state.calls.push(['get', input]);
    return state.row;
  },
  readSenderReservation: async (_db: unknown, input: unknown) => {
    state.calls.push(['reservation', input]);
    return state.reservation;
  },
}));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[], seconds: number) => {
          state.calls.push(['sign', { bucket, paths, seconds }]);
          return state.signed;
        },
      }),
    },
  }),
}));

const { getInquiryReservation, getMyInquiry, listMyInquiries } = await import('./read');

beforeEach(() => {
  state.auth = ok(CUSTOMER);
  state.rows = [ROW];
  state.row = ROW;
  state.reservation = RESERVATION;
  state.signed = {
    data: [
      { path: 'customers/c/a.jpg', signedUrl: 'https://example.test/a', error: null },
      { path: 'customers/c/b.png', signedUrl: null, error: '없음' },
    ],
    error: null,
  };
  state.calls = [];
});

describe('내 문의 목록', () => {
  it('세션 계정의 문의를 내용 앞부분과 함께 준다', async () => {
    expect(await listMyInquiries()).toEqual({
      ok: true,
      data: [
        {
          id: INQUIRY_ID,
          category: 'booking_payment',
          bodyPreview: '환불이 언제 들어오나요?',
          status: 'answered',
          createdAt: CREATED_AT,
          answeredAt: ANSWERED_AT,
          reservation: RESERVATION,
        },
      ],
    });
    expect(state.calls).toEqual([['list', CUSTOMER]]);
  });

  it('로그인 실패는 그대로이고 DB를 부르지 않는다', async () => {
    state.auth = fail('UNAUTHENTICATED', '로그인이 필요해요');
    expect(await listMyInquiries()).toMatchObject({
      ok: false,
      error: { code: 'UNAUTHENTICATED' },
    });
    expect(await getMyInquiry(INQUIRY_ID)).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    expect(await getInquiryReservation(RESERVATION_ID)).toMatchObject({
      error: { code: 'UNAUTHENTICATED' },
    });
    expect(state.calls).toEqual([]);
  });
});

describe('내 문의 상세', () => {
  it('세션 계정의 문의를 주고, 사진은 1시간 열리는 주소로 준다(만들지 못한 사진은 뺀다)', async () => {
    expect(await getMyInquiry(INQUIRY_ID)).toEqual({
      ok: true,
      data: {
        id: INQUIRY_ID,
        category: 'booking_payment',
        body: '환불이\n언제 들어오나요?',
        photos: [{ url: 'https://example.test/a' }],
        status: 'answered',
        answer: '영업일 3일 안에 들어와요',
        answeredAt: ANSWERED_AT,
        createdAt: CREATED_AT,
        reservation: RESERVATION,
      },
    });
    expect(state.calls).toEqual([
      ['get', { sender: CUSTOMER, inquiryId: INQUIRY_ID }],
      ['sign', { bucket: 'inquiry-photos', paths: ROW.photoPaths, seconds: 3600 }],
    ]);
  });

  it('사진이 없으면 주소를 만들지 않고, Storage가 실패하면 사진 없이 준다', async () => {
    state.row = { ...ROW, photoPaths: [] };
    expect(await getMyInquiry(INQUIRY_ID)).toMatchObject({ ok: true, data: { photos: [] } });
    expect(state.calls.map(([name]) => name)).toEqual(['get']);
    state.row = ROW;
    state.signed = { data: null, error: { message: 'down' } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await getMyInquiry(INQUIRY_ID)).toMatchObject({ ok: true, data: { photos: [] } });
  });

  it('id 모양이 아니면 DB를 부르지 않고, 없거나 남의 문의면 INQUIRY_NOT_FOUND', async () => {
    expect(await getMyInquiry('x')).toEqual({
      ok: false,
      error: { code: 'INQUIRY_NOT_FOUND', message: '문의를 찾을 수 없어요' },
    });
    expect(state.calls).toEqual([]);
    state.row = null;
    expect(await getMyInquiry(INQUIRY_ID)).toMatchObject({ error: { code: 'INQUIRY_NOT_FOUND' } });
  });
});

describe('쓰기 창의 관련 예약', () => {
  it('세션 계정이 붙일 수 있는 예약이면 주고, 아니면 RESERVATION_NOT_FOUND', async () => {
    expect(await getInquiryReservation(RESERVATION_ID)).toEqual({ ok: true, data: RESERVATION });
    expect(state.calls).toEqual([
      ['reservation', { sender: CUSTOMER, reservationId: RESERVATION_ID }],
    ]);
    state.reservation = null;
    expect(await getInquiryReservation(RESERVATION_ID)).toEqual({
      ok: false,
      error: { code: 'RESERVATION_NOT_FOUND', message: '그 예약을 찾을 수 없어요' },
    });
    state.calls = [];
    expect(await getInquiryReservation('x')).toMatchObject({
      error: { code: 'RESERVATION_NOT_FOUND' },
    });
    expect(state.calls).toEqual([]);
  });
});

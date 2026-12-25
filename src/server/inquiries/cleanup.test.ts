// 문의 정리(A-116, #703)의 차례와 실패 처리. 무엇을 고르는지는 cleanup-store.db.test.ts가 실제 DB로 본다.
// DB 읽기·지우기는 가짜로 바꾸고, 파일 지우기는 가짜를 넘기거나 Storage 클라이언트를 가짜로 바꾼다

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

const state = vi.hoisted(() => ({
  unsent: [] as string[],
  expired: [] as { id: string; photoPaths: string[] }[],
  failUnsent: false,
  failExpired: false,
  /** 지우는 동안 DB 오류가 나는 문의 */
  failDelete: null as string | null,
  /** 그사이 답변해서 지우지 않는 문의 */
  answered: null as string | null,
  reads: [] as unknown[],
  calls: [] as unknown[],
  removeError: null as { message: string } | null,
}));

vi.mock('./cleanup-store', () => ({
  selectUnsentPhotos: async (_db: unknown, input: unknown) => {
    state.reads.push(['unsent', input]);
    if (state.failUnsent) throw new TypeError('relation "storage.objects" does not exist');
    return state.unsent;
  },
  selectExpiredInquiries: async (_db: unknown, input: unknown) => {
    state.reads.push(['expired', input]);
    if (state.failExpired) throw new TypeError('db down');
    return state.expired;
  },
  deleteExpiredInquiry: async (_db: unknown, input: { id: string; now: Date }) => {
    if (input.id === state.failDelete) throw new TypeError('db down');
    state.calls.push(['delete', input]);
    return input.id !== state.answered;
  },
}));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          state.calls.push(['storage', bucket, paths]);
          return { error: state.removeError };
        },
      }),
    },
  }),
}));

const { cleanUpInquiries } = await import('./cleanup');

const db = 'db' as unknown as ReturnType<typeof getDb>;
const NOW = new Date('2029-12-18T04:00:00.000Z');
const NOTHING = {
  unsentPhotos: 0,
  inquiries: 0,
  unsentPhotosFailed: 0,
  inquiriesFailed: 0,
  unread: 0,
};

/** 파일 지우기 가짜. fail에 든 경로가 하나라도 있으면 지우지 못한다 */
const remover =
  (fail: string[] = []) =>
  async (paths: readonly string[]) => {
    state.calls.push(['remove', [...paths]]);
    return !paths.some((path) => fail.includes(path));
  };

beforeEach(() => {
  state.unsent = [];
  state.expired = [];
  state.failUnsent = false;
  state.failExpired = false;
  state.failDelete = null;
  state.answered = null;
  state.reads = [];
  state.calls = [];
  state.removeError = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cleanUpInquiries', () => {
  it('보내지 않은 사진을 지우고, 3년 지난 문의는 사진을 먼저 지운 다음 문의를 지운다', async () => {
    state.unsent = ['customers/c-1/quit.jpg'];
    state.expired = [
      { id: 'q-1', photoPaths: ['customers/c-1/a.jpg', 'customers/c-1/b.png'] },
      { id: 'q-2', photoPaths: [] },
    ];
    expect(await cleanUpInquiries(db, NOW, { remove: remover() })).toEqual({
      ...NOTHING,
      unsentPhotos: 1,
      inquiries: 2,
    });
    // 사진이 없는 문의(q-2)는 파일 지우기를 부르지 않는다
    expect(state.calls).toEqual([
      ['remove', ['customers/c-1/quit.jpg']],
      ['remove', ['customers/c-1/a.jpg', 'customers/c-1/b.png']],
      ['delete', { id: 'q-1', now: NOW }],
      ['delete', { id: 'q-2', now: NOW }],
    ]);
    expect(state.reads).toEqual([
      ['unsent', { now: NOW, limit: 500 }],
      ['expired', { now: NOW, limit: 100 }],
    ]);
  });

  it('지울 것이 없으면 아무것도 지우지 않는다', async () => {
    expect(await cleanUpInquiries(db, NOW, { remove: remover() })).toEqual(NOTHING);
    expect(state.calls).toEqual([]);
  });

  it('사진을 지우지 못한 문의는 남기고 다음 문의를 이어서 지운다(다음 날 다시 한다)', async () => {
    state.expired = [
      { id: 'q-1', photoPaths: ['customers/c-1/a.jpg'] },
      { id: 'q-2', photoPaths: ['owners/o-1/a.jpg'] },
    ];
    expect(await cleanUpInquiries(db, NOW, { remove: remover(['customers/c-1/a.jpg']) })).toEqual({
      ...NOTHING,
      inquiries: 1,
      inquiriesFailed: 1,
    });
    expect(state.calls).not.toContainEqual(['delete', { id: 'q-1', now: NOW }]);
    expect(state.calls).toContainEqual(['delete', { id: 'q-2', now: NOW }]);
  });

  it('저장소에 연결하지 못해 던져도 못 지운 것으로 세고, 문의는 남기고, 사진 경로를 로그에 남기지 않는다', async () => {
    state.unsent = ['customers/c-1/quit.jpg'];
    state.expired = [{ id: 'q-1', photoPaths: ['customers/c-1/a.jpg'] }];
    const remove = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await cleanUpInquiries(db, NOW, { remove })).toEqual({
      ...NOTHING,
      unsentPhotosFailed: 1,
      inquiriesFailed: 1,
    });
    expect(state.calls).toEqual([]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('customers/');
  });

  it('문의를 지우다 실패하면 세고 다음 문의를 이어서 지운다. 그사이 답변한 문의는 세지 않는다', async () => {
    state.expired = [
      { id: 'q-1', photoPaths: [] },
      { id: 'q-2', photoPaths: [] },
      { id: 'q-3', photoPaths: [] },
    ];
    state.failDelete = 'q-1';
    state.answered = 'q-2';
    expect(await cleanUpInquiries(db, NOW, { remove: remover() })).toEqual({
      ...NOTHING,
      inquiries: 1,
      inquiriesFailed: 1,
    });
  });

  it('지울 목록을 읽지 못하면 던지지 않고 세고, 다른 한 가지는 그대로 한다', async () => {
    state.failUnsent = true;
    state.expired = [{ id: 'q-1', photoPaths: [] }];
    expect(await cleanUpInquiries(db, NOW, { remove: remover() })).toEqual({
      ...NOTHING,
      inquiries: 1,
      unread: 1,
    });

    state.failExpired = true;
    expect(await cleanUpInquiries(db, NOW, { remove: remover() })).toEqual({
      ...NOTHING,
      unread: 2,
    });
  });

  it('보내지 않은 사진은 문의 사진 버킷에서 100장씩 나눠 지우고, 실패한 묶음의 장수를 남긴다', async () => {
    const paths = Array.from({ length: 150 }, (_, i) => `customers/c-1/${i}.jpg`);
    state.unsent = paths;
    expect(await cleanUpInquiries(db, NOW)).toEqual({ ...NOTHING, unsentPhotos: 150 });
    expect(state.calls).toEqual([
      ['storage', 'inquiry-photos', paths.slice(0, 100)],
      ['storage', 'inquiry-photos', paths.slice(100)],
    ]);

    state.unsent = paths.slice(0, 100);
    state.calls = [];
    state.removeError = { message: 'storage unavailable' };
    expect(await cleanUpInquiries(db, NOW)).toEqual({ ...NOTHING, unsentPhotosFailed: 100 });
    expect(state.calls).toHaveLength(1);
  });

  it('시간이 다 되면 하던 묶음·한 건까지만 지우고 미룬 수를 남긴다(다음 날 이어서 한다, #1023 서-9)', async () => {
    const timeFor = (count: number) => {
      let left = count;
      return () => left-- > 0;
    };
    const paths = Array.from({ length: 150 }, (_, i) => `customers/c-1/${i}.jpg`);
    state.unsent = paths;
    state.expired = [
      { id: 'q-1', photoPaths: [] },
      { id: 'q-2', photoPaths: [] },
      { id: 'q-3', photoPaths: [] },
    ];
    expect(await cleanUpInquiries(db, NOW, { remove: remover(), hasTime: timeFor(1) })).toEqual({
      ...NOTHING,
      unsentPhotos: 100,
      postponed: 50,
    });
    expect(state.calls).toEqual([['remove', paths.slice(0, 100)]]);

    state.unsent = [];
    expect(await cleanUpInquiries(db, NOW, { remove: remover(), hasTime: timeFor(1) })).toEqual({
      ...NOTHING,
      inquiries: 1,
      postponed: 2,
    });
  });
});

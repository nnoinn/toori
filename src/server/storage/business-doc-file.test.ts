// 등록증 파일 지우기(#723). 저장소는 가짜로 바꾼다. '지움' 표시를 저장하는 것은 review-store.test.ts(실제 DB)가 본다.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { removeBusinessDocFile } from './business-doc-file';

const state = vi.hoisted(() => ({ from: vi.fn(), remove: vi.fn() }));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: (bucket: string) => {
        state.from(bucket);
        return { remove: state.remove };
      },
    },
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('removeBusinessDocFile', () => {
  it('등록증 버킷에서 그 파일 하나만 지운다', async () => {
    state.remove.mockResolvedValue({ error: null });
    await removeBusinessDocFile('users/user-1/doc.jpg');
    expect(state.from).toHaveBeenCalledExactlyOnceWith('business-docs');
    expect(state.remove).toHaveBeenCalledExactlyOnceWith(['users/user-1/doc.jpg']);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['실패를 돌려줘도', async () => ({ error: new Error('저장소 오류') })],
    ['오류를 던져도', async () => Promise.reject(new TypeError('연결 끊김'))],
  ])('저장소가 %s 던지지 않고 기록만 남긴다(반려는 이미 저장됐다)', async (_, remove) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.remove.mockImplementation(remove);
    await expect(removeBusinessDocFile('users/user-1/doc.jpg')).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
  });
});

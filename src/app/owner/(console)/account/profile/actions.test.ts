// 내 디자이너 프로필 저장 (S-415 권한 표, DESIGNER-08). 권한 점검표(docs/security-review.md)의 내 디자이너 프로필 줄.
// 디자이너에 연결된 계정만 부르고, 고치는 디자이너는 화면이 보낸 값이 아니라 로그인한 계정의 연결로 정한다.
// DB 저장은 settings/designers/designer-store.db.test.ts가 본다. 여기서는 DB·로그인을 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { saveMyDesignerProfile } from './actions';

const SHOP = 'shop-a';
const MINJI = '11111111-1111-4111-8111-111111111111';
const SUJIN = '22222222-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({
  auth: null as unknown,
  updated: [] as unknown[],
  updateResult: null as unknown,
}));

vi.mock('@/server/auth', () => ({ requireMember: async () => state.auth }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('../../settings/designers/designer-store', () => ({
  updateDesignerProfile: async (...args: unknown[]) => {
    state.updated.push(args);
    return state.updateResult;
  },
}));

const member = (role: 'owner' | 'manager' | 'designer', designerId: string | null) =>
  ok({ userId: 'user-1', ownerId: 'owner-1', shopId: SHOP, role, designerId });

beforeEach(() => {
  state.auth = member('designer', MINJI);
  state.updated = [];
  state.updateResult = ok(null);
});

describe('saveMyDesignerProfile', () => {
  it('디자이너는 자기 디자이너의 직급·소개만 저장한다. 보낸 이름·디자이너 id는 쓰지 않는다', async () => {
    const result = await saveMyDesignerProfile({
      name: '바꾼 이름',
      designerId: SUJIN,
      title: ' 실장 ',
      intro: '펌을 잘해요',
    });
    expect(result).toEqual({ ok: true });
    expect(state.updated).toEqual([['db', SHOP, MINJI, { title: '실장', intro: '펌을 잘해요' }]]);
  });

  it('디자이너이면서 매니저인 계정도 자기 디자이너를 고친다', async () => {
    state.auth = member('manager', MINJI);
    expect(await saveMyDesignerProfile({ title: '', intro: '' })).toEqual({ ok: true });
    expect(state.updated).toEqual([['db', SHOP, MINJI, { title: null, intro: null }]]);
  });

  it('디자이너에 연결되지 않은 계정(원장님, 매니저만)은 막는다', async () => {
    for (const role of ['owner', 'manager'] as const) {
      state.auth = member(role, null);
      expect(await saveMyDesignerProfile({ title: '실장' })).toMatchObject({
        ok: false,
        error: { code: 'NOT_DESIGNER' },
      });
    }
    expect(state.updated).toEqual([]);
  });

  it('로그인이 풀렸거나 샵 연결이 끝났으면 그 오류를 그대로 돌려주고 저장하지 않는다', async () => {
    state.auth = fail('NO_SHOP', '연결된 샵이 없어요');
    expect(await saveMyDesignerProfile({ title: '실장' })).toMatchObject({
      ok: false,
      error: { code: 'NO_SHOP' },
    });
    expect(state.updated).toEqual([]);
  });

  it('너무 긴 값은 칸마다 알려 주고 저장하지 않는다', async () => {
    const result = await saveMyDesignerProfile({ title: 'ㄱ'.repeat(11), intro: '' });
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT', fieldErrors: { title: expect.any(String) } },
    });
    expect(state.updated).toEqual([]);
  });

  it('그사이 디자이너가 숨겨졌으면 DESIGNER_NOT_FOUND를 돌려준다', async () => {
    state.updateResult = fail('DESIGNER_NOT_FOUND', '디자이너를 찾을 수 없어요. 새로고침해 주세요');
    expect(await saveMyDesignerProfile({ title: '실장' })).toMatchObject({
      ok: false,
      error: { code: 'DESIGNER_NOT_FOUND' },
    });
  });
});

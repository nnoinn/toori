// 내 디자이너 프로필 저장 (S-415 권한 표, DESIGNER-08). 권한 점검표(docs/security-review.md)의 내 디자이너 프로필 줄.
// 디자이너에 연결된 계정만 부르고, 고치는 디자이너는 화면이 보낸 값이 아니라 로그인한 계정의 연결로 정한다.
// 사진은 그 디자이너 폴더 경로만 받고(assertDesignerPhotoPath), 바뀐 예전 사진은 지우고, 저장하지 못하면 확인한 새 사진만 지운다.
// DB 저장은 settings/designers/designer-store.db.test.ts가 본다. 여기서는 DB·로그인·사진 지우기를 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { saveMyDesignerProfile } from './actions';

const SHOP = 'shop-a';
const MINJI = '11111111-1111-4111-8111-111111111111';
const SUJIN = '22222222-2222-4222-8222-222222222222';

const MINJI_PHOTO = `${SHOP}/designers/${MINJI}/new.jpg`;

const state = vi.hoisted(() => ({
  auth: null as unknown,
  updated: [] as unknown[],
  updateResult: null as unknown,
  removed: [] as string[][],
}));

vi.mock('@/server/auth', () => ({ requireMember: async () => state.auth }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/designers/photos', () => ({
  removeDesignerPhotos: async (paths: string[]) => {
    state.removed.push(paths);
  },
}));
// 경로 확인은 진짜 규칙과 같게: 그 샵·그 디자이너 폴더(shopId/designers/designerId/) 아래만 받는다
vi.mock('@/server/storage', () => ({
  assertDesignerPhotoPath: async (owner: { shopId: string; designerId: string }, path: string) =>
    path.startsWith(`${owner.shopId}/designers/${owner.designerId}/`)
      ? { ok: true, data: null }
      : { ok: false, error: { code: 'INVALID_PATH', message: '잘못된 경로' } },
}));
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
  state.updateResult = ok({ replacedPhotoPath: null });
  state.removed = [];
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
    expect(state.updated).toEqual([
      ['tx', SHOP, MINJI, { title: '실장', intro: '펌을 잘해요' }, { kind: 'keep' }],
    ]);
    expect(state.removed).toEqual([]);
  });

  it('디자이너이면서 매니저인 계정도 자기 디자이너를 고친다', async () => {
    state.auth = member('manager', MINJI);
    expect(await saveMyDesignerProfile({ title: '', intro: '' })).toEqual({ ok: true });
    expect(state.updated).toEqual([
      ['tx', SHOP, MINJI, { title: null, intro: null }, { kind: 'keep' }],
    ]);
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

  it('새 사진은 내 디자이너 폴더 경로면 저장하고, 바뀐 예전 사진을 지운다. 본인 사진이라 동의 체크는 보지 않는다', async () => {
    state.updateResult = ok({ replacedPhotoPath: `${SHOP}/old.jpg` });
    const result = await saveMyDesignerProfile(
      { title: '실장', intro: '' },
      { kind: 'set', path: MINJI_PHOTO, consent: false },
    );
    expect(result).toEqual({ ok: true });
    expect(state.updated).toEqual([
      [
        'tx',
        SHOP,
        MINJI,
        { title: '실장', intro: null },
        { kind: 'set', path: MINJI_PHOTO, consent: false },
      ],
    ]);
    expect(state.removed).toEqual([[`${SHOP}/old.jpg`]]);
  });

  it('사진 빼기도 저장하고 뺀 사진을 지운다', async () => {
    state.updateResult = ok({ replacedPhotoPath: MINJI_PHOTO });
    expect(await saveMyDesignerProfile({ title: '' }, { kind: 'remove' })).toEqual({ ok: true });
    expect(state.updated).toEqual([
      ['tx', SHOP, MINJI, { title: null, intro: null }, { kind: 'remove' }],
    ]);
    expect(state.removed).toEqual([[MINJI_PHOTO]]);
  });

  it('다른 디자이너 폴더나 샵 사진 경로는 막고, 남의 사진일 수 있어서 지우지도 않는다', async () => {
    for (const path of [
      `${SHOP}/designers/${SUJIN}/photo.jpg`,
      `${SHOP}/cover.jpg`,
      `other-shop/designers/${MINJI}/photo.jpg`,
    ]) {
      expect(
        await saveMyDesignerProfile({ title: '' }, { kind: 'set', path, consent: true }),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } });
    }
    expect(state.updated).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  it('사진 값 모양이 이상하면 저장하지 않는다', async () => {
    for (const photo of [null, 'keep', { kind: 'set', path: '' }, { kind: 'swap' }]) {
      expect(await saveMyDesignerProfile({ title: '' }, photo)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(state.updated).toEqual([]);
  });

  it('확인한 새 사진을 올렸는데 저장하지 못하면(칸 오류, 그사이 숨김) 그 새 사진만 지운다', async () => {
    const photo = { kind: 'set', path: MINJI_PHOTO, consent: false };
    expect(await saveMyDesignerProfile({ title: 'ㄱ'.repeat(11) }, photo)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    state.updateResult = fail('DESIGNER_NOT_FOUND', '디자이너를 찾을 수 없어요. 새로고침해 주세요');
    expect(await saveMyDesignerProfile({ title: '실장' }, photo)).toMatchObject({
      ok: false,
      error: { code: 'DESIGNER_NOT_FOUND' },
    });
    expect(state.removed).toEqual([[MINJI_PHOTO], [MINJI_PHOTO]]);
  });

  it('디자이너가 아닌 계정이 새 사진 경로를 보내면 막고 지우지 않는다', async () => {
    state.auth = member('owner', null);
    expect(
      await saveMyDesignerProfile({ title: '' }, { kind: 'set', path: MINJI_PHOTO, consent: true }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_DESIGNER' } });
    expect(state.removed).toEqual([]);
  });
});

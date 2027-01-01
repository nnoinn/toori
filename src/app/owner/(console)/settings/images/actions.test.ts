// 샵 사진 정보 저장 서버 함수(saveShopImage, O6, SHOW-60). 저장하지 못했을 때 올린 파일을 지우고 화면을 지금 사진으로 새로 그리는지 본다.
// 장수 세기·바꾸기는 shop-images-store.db.test.ts가, 누가 부를 수 있는지는 ../settings-roles.test.ts가 본다. DB와 Storage는 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok, type Result } from '@/lib/result';

import { saveShopImage } from './actions';
import { SHOP_IMAGE_ERRORS } from './shop-images';

const SHOP_ID = '11111111-1111-4111-8111-111111111111';
const NEW_PATH = `${SHOP_ID}/new.jpg`;
const OLD_PATH = `${SHOP_ID}/old.jpg`;

const state = vi.hoisted(() => ({
  saved: null as unknown,
  /** 화면을 새로 그린 횟수 */
  refreshed: 0,
  /** Storage에서 지운 파일 */
  removed: [] as string[],
}));

vi.mock('next/cache', () => ({
  refresh: () => {
    state.refreshed += 1;
  },
}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/auth', () => ({ requireShopManager: async () => ({ ok: true, data: {} }) }));
vi.mock('@/server/storage', () => ({
  STORAGE_BUCKETS: { shopImages: 'shop-images' },
  assertShopImagePath: async () => ({ ok: true, data: null }),
}));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          state.removed.push(...paths);
          return { error: null };
        },
      }),
    },
  }),
}));
vi.mock('./shop-images-store', () => ({ insertShopImage: async () => state.saved }));

beforeEach(() => {
  state.refreshed = 0;
  state.removed = [];
});

describe('샵 사진 저장 (S-104, SHOW-60)', () => {
  it('다른 기기에서 먼저 10장을 채웠으면 까닭을 알리고, 올린 파일을 지우고, 화면을 지금 사진으로 새로 그린다', async () => {
    const full: Result<never> = fail('STYLE_LIMIT', SHOP_IMAGE_ERRORS.STYLE_LIMIT);
    state.saved = full;
    expect(await saveShopImage(SHOP_ID, { kind: 'style', path: NEW_PATH })).toEqual(full);
    expect(state.removed).toEqual([NEW_PATH]);
    expect(state.refreshed).toBe(1);
  });

  it('저장하면 바꾸기 전 파일만 지우고 화면을 새로 그린다', async () => {
    state.saved = ok({ imageId: 'image', replacedPaths: [OLD_PATH] });
    expect(await saveShopImage(SHOP_ID, { kind: 'main', path: NEW_PATH })).toEqual(ok(null));
    expect(state.removed).toEqual([OLD_PATH]);
    expect(state.refreshed).toBe(1);
  });
});

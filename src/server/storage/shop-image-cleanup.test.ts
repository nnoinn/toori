// 쓰이지 않는 샵·디자이너 사진 지우기(AUTH-37, #1089)의 차례: 나눠 지우기, 시간이 모자랄 때, 목록을 못 읽거나 지우다 실패할 때.
// 무엇을 지울지(고르기)는 shop-image-cleanup.db.test.ts가 실제 DB로 본다. 여기서는 목록과 Storage 지우기를 가짜로 바꾼다.

import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import * as schema from '@/db/schema';

const state = vi.hoisted(() => ({
  removed: [] as string[][],
  removeError: null as { message: string } | null,
}));

vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          state.removed.push([bucket, ...paths]);
          return { error: state.removeError };
        },
      }),
    },
  }),
}));

const { cleanUpShopImages } = await import('./shop-image-cleanup');

const NOW = new Date('2027-01-10T04:00:00.000Z');
const files = (count: number) => Array.from({ length: count }, (_, i) => `shop/${i}.jpg`);

function dbWith(names: string[] | Error) {
  return {
    execute: async () => {
      if (names instanceof Error) throw names;
      return names.map((name) => ({ name }));
    },
  } as unknown as ReturnType<typeof getDb>;
}

beforeEach(() => {
  state.removed = [];
  state.removeError = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('cleanUpShopImages', () => {
  it('고른 사진을 shop-images 버킷에서 지우고 지운 수를 돌려준다', async () => {
    expect(await cleanUpShopImages(dbWith(files(2)), NOW)).toEqual({ deleted: 2, failed: 0 });
    expect(state.removed).toEqual([['shop-images', 'shop/0.jpg', 'shop/1.jpg']]);
  });

  it('지울 것이 없으면 Storage를 부르지 않는다', async () => {
    expect(await cleanUpShopImages(dbWith([]), NOW)).toEqual({ deleted: 0, failed: 0 });
    expect(state.removed).toEqual([]);
  });

  it('100장씩 나눠 모두 지운다. 딱 100장이면 한 번만 부른다', async () => {
    expect(await cleanUpShopImages(dbWith(files(250)), NOW)).toEqual({ deleted: 250, failed: 0 });
    expect(state.removed.map((batch) => batch.length - 1)).toEqual([100, 100, 50]);
    expect(state.removed.flatMap(([, ...paths]) => paths)).toEqual(files(250));

    state.removed = [];
    await cleanUpShopImages(dbWith(files(100)), NOW);
    expect(state.removed).toHaveLength(1);
  });

  it('실패한 묶음은 실패 수로 남기고 나머지 묶음은 지운다(던지지 않는다, 다음 날 다시 한다)', async () => {
    const remove = vi
      .fn<(paths: readonly string[]) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('storage client unavailable'))
      .mockResolvedValueOnce(true);
    expect(await cleanUpShopImages(dbWith(files(210)), NOW, { remove })).toEqual({
      deleted: 10,
      failed: 200,
    });
    state.removeError = { message: 'storage unavailable' };
    expect(await cleanUpShopImages(dbWith(files(3)), NOW)).toEqual({ deleted: 0, failed: 3 });
  });

  it('시간이 다 되면 하던 묶음까지만 지우고 남은 수를 다음 날로 미룬다', async () => {
    const hasTime = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect(await cleanUpShopImages(dbWith(files(250)), NOW, { hasTime })).toEqual({
      deleted: 100,
      failed: 0,
      postponed: 150,
    });
    expect(state.removed).toHaveLength(1);
  });

  it('목록을 읽지 못하면 아무것도 지우지 않고 결과에 남긴다', async () => {
    expect(await cleanUpShopImages(dbWith(new Error('read failed')), NOW)).toEqual({
      error: 'unavailable',
    });
    expect(state.removed).toEqual([]);
  });

  it('로그에 샵 id가 든 사진 경로를 남기지 않는다', async () => {
    state.removeError = { message: 'storage unavailable' };
    await cleanUpShopImages(dbWith(files(1)), NOW);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('shop/0.jpg');
  });
});

describe('사진 경로를 저장하는 칸', () => {
  it('파일 경로 칸이 늘면 shop-images 사진인지 확인하고 여기에 적는다. 맞으면 selectUnusedShopImages에도 더한다(빠뜨리면 쓰는 사진을 지운다)', () => {
    const tables = Object.values(schema).filter((value) =>
      is(value, PgTable),
    ) as unknown as PgTable[];
    const columns = tables
      .flatMap((table) =>
        Object.keys(getTableColumns(table)).map((column) => `${getTableName(table)}.${column}`),
      )
      .filter((column) => /(path|photo|image)s?$/i.test(column))
      .sort();
    expect(columns).toEqual([
      'admin_access_logs.path', // 화면 주소
      'ads.imagePath', // ad-images
      'ads.imageSourcePath', // ad-images
      'business_doc_waits.path', // business-docs
      'designers.photoPath', // shop-images
      'inquiries.photoPaths', // inquiry-photos
      'shop_images.storagePath', // shop-images
      'shops.businessDocPath', // business-docs
    ]);
  });
});

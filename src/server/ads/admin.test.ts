// 운영자 광고 관리(A-110 ②) 서버 함수. 권한, 입력·그림 확인, 한 트랜잭션 안의 저장·처리 기록, 실패 종류를 본다.
// DB는 가짜다(실제 DB 저장은 admin-store.db.test.ts). 버킷에 그림이 있는지는 테스트 DB에 Storage 표가 없어서 여기서 가짜로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const AD_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const NEW_PATH = 'ads/00000000-0000-4000-8000-000000000001.png';
const SOURCE_PATH = 'ads/00000000-0000-4000-8000-000000000002.jpg';
const SEED_PATH = 'seed/cover-light.png';
const CROP = { x: 0, y: 20, width: 100, height: 60 };
const NOW = new Date('2099-01-01T03:00:00Z');

const state = vi.hoisted(() => ({
  admin: null as unknown,
  missing: [] as string[],
  alreadyAdded: false,
  current: null as { imagePath: string; imageSourcePath: string | null } | null,
  enabledResult: 'changed' as 'changed' | 'same' | 'not_found',
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (fn: (tx: string) => Promise<unknown>) => fn('tx'),
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('@/server/storage/signed-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/storage/signed-upload')>()),
  signUpload: async (bucket: string, path: string) => {
    state.calls.push(['sign', { bucket, path }]);
    return { ok: true, data: { path, token: 't', signedUrl: 'u' } };
  },
}));
vi.mock('./admin-store', () => ({
  insertAdRow: async (_db: unknown, input: unknown) => {
    state.calls.push(['insert', input]);
    return !state.alreadyAdded;
  },
  readAdImages: async () => state.current,
  updateAdRow: async (_db: unknown, input: unknown) => {
    state.calls.push(['update', input]);
    return true;
  },
  updateAdEnabled: async (_db: unknown, input: unknown) => {
    state.calls.push(['enabled', input]);
    return state.enabledResult;
  },
  isAdImageStored: async (_db: unknown, path: string) => {
    state.calls.push(['stored?', path]);
    return !state.missing.includes(path);
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { createAd, createAdImageUploadUrl, setAdEnabled, updateAd } = await import('./admin');

const INPUT = {
  adId: AD_ID,
  audience: 'owner',
  placement: 'owner_benefit',
  imagePath: NEW_PATH,
  imageSourcePath: SOURCE_PATH,
  imageCrop: CROP,
  title: '세무 상담 할인',
  description: '배너 자리라 저장하지 않음',
  linkUrl: 'https://example.com/tax',
  startsAt: '2099-01-01T09:00:00+09:00',
  endsAt: '2099-02-01T09:00:00+09:00',
  sortOrder: 2,
  enabled: true,
};

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.missing = [];
  state.alreadyAdded = false;
  state.current = { imagePath: SEED_PATH, imageSourcePath: null };
  state.enabledResult = 'changed';
  state.calls = [];
});

describe('운영자만', () => {
  it('운영자가 아니면 네 함수 모두 막고 DB·저장소를 건드리지 않는다', async () => {
    const forbidden = fail('FORBIDDEN', '운영자만 할 수 있어요');
    state.admin = forbidden;
    expect(await createAdImageUploadUrl({ contentType: 'image/png', size: 10 })).toEqual(forbidden);
    expect(await createAd(INPUT)).toEqual(forbidden);
    expect(await updateAd({ ...INPUT, adId: AD_ID })).toEqual(forbidden);
    expect(await setAdEnabled({ adId: AD_ID, enabled: false })).toEqual(forbidden);
    expect(state.calls).toEqual([]);
  });
});

describe('그림 올릴 주소', () => {
  it('ad-images 버킷의 ads/무작위 이름으로 만들고, 형식이 틀리면 만들지 않는다', async () => {
    const result = await createAdImageUploadUrl({ contentType: 'image/webp', size: 1000 });
    expect(result.ok).toBe(true);
    const [, sign] = state.calls[0] as [string, { bucket: string; path: string }];
    expect(sign.bucket).toBe('ad-images');
    expect(sign.path).toMatch(/^ads\/[0-9a-f-]{36}\.webp$/);
    state.calls = [];
    const pdf = await createAdImageUploadUrl({ contentType: 'application/pdf', size: 1000 });
    expect(pdf.ok ? null : pdf.error.code).toBe('INVALID_FILE_TYPE');
    expect(state.calls).toEqual([]);
  });
});

describe('광고 등록', () => {
  it('저장과 처리 기록(ad.create, "자리: 제목")을 한 트랜잭션에서 남기고, 배너 자리의 설명은 null', async () => {
    expect(await createAd(INPUT)).toEqual({ ok: true, data: { adId: AD_ID } });
    expect(state.calls).toEqual([
      ['stored?', NEW_PATH],
      ['stored?', SOURCE_PATH],
      [
        'insert',
        expect.objectContaining({
          id: AD_ID,
          imagePath: NEW_PATH,
          imageSourcePath: SOURCE_PATH,
          imageCrop: CROP,
          audience: 'owner',
          placement: 'owner_benefit',
          description: null,
          createdBy: ADMIN_ID,
        }),
      ],
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'ad.create',
            targetType: 'ad',
            targetId: AD_ID,
            memo: '원장님 사장님 혜택: 세무 상담 할인',
          },
        },
      ],
    ]);
  });

  it('입력이 틀리면 무엇이 틀렸는지 알리고 저장하지 않는다', async () => {
    const result = await createAd({ ...INPUT, linkUrl: 'http://example.com' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'https로 시작하는 연결 링크를 적어 주세요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('같은 번호로 이미 넣은 광고면 그 번호를 돌려주고 처리 기록을 또 남기지 않는다', async () => {
    state.alreadyAdded = true;
    expect(await createAd(INPUT)).toEqual({ ok: true, data: { adId: AD_ID } });
    expect(state.calls.filter(([name]) => name === 'action')).toEqual([]);
  });

  it('화면이 정한 번호가 없거나 모양이 틀리면 새로 고치라고 알리고 저장하지 않는다', async () => {
    for (const adId of [undefined, '', '1234']) {
      expect(await createAd({ ...INPUT, adId })).toEqual({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: '화면이 오래됐어요. 새로 고친 뒤 다시 저장해 주세요',
        },
      });
    }
    expect(state.calls).toEqual([]);
  });

  it('끝나는 때가 지금이거나 지난 새 광고는 막는다. 지금보다 뒤면 받는다', async () => {
    const startsAt = '2098-12-01T00:00:00Z';
    for (const endsAt of ['2098-12-31T00:00:00Z', NOW.toISOString()]) {
      expect(await createAd({ ...INPUT, startsAt, endsAt }), endsAt).toEqual({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: '끝나는 때가 이미 지났어요. 지금보다 뒤로 정해 주세요',
        },
      });
    }
    expect(state.calls).toEqual([]);
    const soon = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await createAd({ ...INPUT, startsAt, endsAt: soon })).toMatchObject({ ok: true });
  });

  it('서버가 만든 모양이 아닌 경로는 막고, 보일 그림이나 원래 그림이 버킷에 없으면 INVALID_PATH', async () => {
    const seed = await createAd({ ...INPUT, imagePath: SEED_PATH });
    expect(seed.ok ? null : seed.error.code).toBe('INVALID_INPUT');
    for (const path of [NEW_PATH, SOURCE_PATH]) {
      state.missing = [path];
      const missing = await createAd(INPUT);
      expect(missing.ok ? null : missing.error.code, path).toBe('INVALID_PATH');
    }
    expect(state.calls.filter(([name]) => name === 'insert')).toEqual([]);
  });
});

describe('광고 고치기', () => {
  it('이미 끝난 광고도 고칠 수 있다(제목이나 링크를 바로잡을 때)', async () => {
    state.current = { imagePath: NEW_PATH, imageSourcePath: SOURCE_PATH };
    const ended = {
      ...INPUT,
      startsAt: '2098-12-01T00:00:00Z',
      endsAt: '2098-12-31T00:00:00Z',
    };
    expect(await updateAd(ended)).toMatchObject({ ok: true });
  });

  it('그림을 바꾸지 않았으면 원래 경로(시드 그림 포함)를 그대로 두고 버킷을 묻지 않는다', async () => {
    const kept = { imagePath: SEED_PATH, imageSourcePath: null, imageCrop: null };
    expect(await updateAd({ ...INPUT, ...kept, adId: AD_ID })).toEqual({
      ok: true,
      data: { adId: AD_ID },
    });
    expect(state.calls[0][1]).toMatchObject(kept);
    expect(state.calls.map(([name]) => name)).toEqual(['update', 'action']);
    expect(state.calls[1][1]).toMatchObject({ row: { action: 'ad.update', targetId: AD_ID } });
  });

  it('원래 그림에서 영역만 다시 고르면 새로 그린 그림만 버킷에 있는지 본다', async () => {
    state.current = { imagePath: SEED_PATH, imageSourcePath: SOURCE_PATH };
    const recropped = await updateAd({ ...INPUT, adId: AD_ID });
    expect(recropped.ok).toBe(true);
    expect(state.calls.slice(0, 2)).toEqual([
      ['stored?', NEW_PATH],
      [
        'update',
        expect.objectContaining({ imageSourcePath: SOURCE_PATH, imageCrop: CROP, adId: AD_ID }),
      ],
    ]);

    // 예전 광고의 영역을 처음 고르면 지금 그림이 원래 그림이 된다
    state.calls = [];
    state.current = { imagePath: SEED_PATH, imageSourcePath: null };
    const first = await updateAd({ ...INPUT, imageSourcePath: SEED_PATH, adId: AD_ID });
    expect(first.ok).toBe(true);
    expect(state.calls[0]).toEqual(['stored?', NEW_PATH]);
    expect(state.calls[1][1]).toMatchObject({ imageSourcePath: SEED_PATH });
  });

  it('새 그림이면 서버가 만든 모양이고 버킷에 있어야 한다', async () => {
    const other = await updateAd({ ...INPUT, imagePath: 'seed/other.png', adId: AD_ID });
    expect(other.ok ? null : other.error.code).toBe('INVALID_INPUT');
    expect(state.calls).toEqual([]);
    state.missing = [NEW_PATH];
    const result = await updateAd({ ...INPUT, adId: AD_ID });
    expect(result.ok ? null : result.error.code).toBe('INVALID_PATH');
    expect(state.calls.map(([name]) => name)).toEqual(['stored?']);
  });

  it('없는 광고·모양이 틀린 번호는 AD_NOT_FOUND', async () => {
    state.current = null;
    const missing = await updateAd({ ...INPUT, adId: AD_ID });
    expect(missing.ok ? null : missing.error.code).toBe('AD_NOT_FOUND');
    const bad = await updateAd({ ...INPUT, adId: 'nope' });
    expect(bad.ok ? null : bad.error.code).toBe('AD_NOT_FOUND');
    expect(state.calls).toEqual([]);
  });
});

describe('켜기·끄기', () => {
  it('바뀌었을 때만 처리 기록(ad.enable·ad.disable)을 남긴다', async () => {
    expect(await setAdEnabled({ adId: AD_ID, enabled: false })).toEqual({
      ok: true,
      data: { adId: AD_ID, changed: true },
    });
    expect(state.calls[1][1]).toMatchObject({ row: { action: 'ad.disable', memo: null } });
    state.calls = [];
    await setAdEnabled({ adId: AD_ID, enabled: true });
    expect(state.calls[1][1]).toMatchObject({ row: { action: 'ad.enable' } });

    state.calls = [];
    state.enabledResult = 'same';
    expect(await setAdEnabled({ adId: AD_ID, enabled: true })).toEqual({
      ok: true,
      data: { adId: AD_ID, changed: false },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['enabled']);
  });

  it('없는 광고는 AD_NOT_FOUND', async () => {
    state.enabledResult = 'not_found';
    const result = await setAdEnabled({ adId: AD_ID, enabled: true });
    expect(result.ok ? null : result.error.code).toBe('AD_NOT_FOUND');
  });
});

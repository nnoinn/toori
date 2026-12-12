// 진짜 AI를 부르지 않는다. AI 공통 함수(readFilesWithAi)는 가짜로 바꿔 넣고, 받은 값만 본다(기술 가이드 2장 'AI 비용 안전장치').
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail } from '@/lib/result';

import { MENU_PHOTO_ERRORS } from './menu-photo';
import { getMenuPhotoReader } from './menu-photo-reader';

const readFilesWithAi = vi.hoisted(() => vi.fn());
vi.mock(import('@/server/ai/read-files'), async (importOriginal) => ({
  ...(await importOriginal()),
  readFilesWithAi,
}));

const photo = { bytes: new Uint8Array([1]), mediaType: 'image/jpeg' as const };
const OWNER_ID = '00000000-0000-4000-8000-000000000001';

describe('메뉴판 사진 읽기 함수 고르기 (S-109)', () => {
  beforeEach(() => {
    // 내 컴퓨터의 키가 테스트에 섞이지 않게 테스트마다 정한다
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '');
    readFilesWithAi.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('AI 키가 없으면(비었거나 공백뿐) 읽기 함수가 없다(버튼이 숨는다). 배포 주소에서는 DEV_FAKE_MENU_PHOTO를 적어도 같다', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(getMenuPhotoReader()).toBeNull();
    vi.stubEnv('ANTHROPIC_API_KEY', '   ');
    expect(getMenuPhotoReader()).toBeNull();
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '1');
    expect(getMenuPhotoReader()).toBeNull();
  });

  it('로컬 개발에서도 키가 없고 DEV_FAKE_MENU_PHOTO가 없거나 다른 값이면 읽기 함수가 없다', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(getMenuPhotoReader()).toBeNull();
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', 'yes');
    expect(getMenuPhotoReader()).toBeNull();
  });

  it('AI 키가 있으면 AI 공통 함수로 읽는다: 메뉴판 용도와 부르게 한 원장님을 넘기고, 실패는 메뉴판 안내로 바꾼다', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    readFilesWithAi.mockResolvedValue(fail('AI_LIMIT', 'AI 읽기 한도를 넘었어요'));

    const reader = getMenuPhotoReader();
    expect(reader).not.toBeNull();
    expect(await reader!(photo, 'hair', OWNER_ID)).toEqual(
      fail('MENU_PHOTO_UNAVAILABLE', MENU_PHOTO_ERRORS.unavailable),
    );
    expect(readFilesWithAi).toHaveBeenCalledTimes(1);
    expect(readFilesWithAi.mock.calls[0][0]).toMatchObject({
      purpose: 'menu_photo',
      ownerId: OWNER_ID,
      files: [photo],
    });
  });

  it('로컬 개발에서 DEV_FAKE_MENU_PHOTO가 1이면 키가 있어도 AI를 부르지 않고 업종에 맞는 예시 결과, unreadable이면 읽지 못했다는 실패를 돌려준다', async () => {
    vi.useFakeTimers();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '1');
    const sample = getMenuPhotoReader()!(photo, 'nail_lash', OWNER_ID);
    await vi.runAllTimersAsync();
    const result = await sample;
    expect(result.ok && result.data.map((item) => item.name)).toContain('젤네일 원컬러');

    vi.stubEnv('DEV_FAKE_MENU_PHOTO', 'unreadable');
    expect(await getMenuPhotoReader()!(photo, 'hair', OWNER_ID)).toEqual({
      ok: false,
      error: { code: 'MENU_PHOTO_UNREADABLE', message: MENU_PHOTO_ERRORS.unreadable },
    });
    expect(readFilesWithAi).not.toHaveBeenCalled();
  });
});

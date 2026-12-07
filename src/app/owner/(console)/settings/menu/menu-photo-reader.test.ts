import { afterEach, describe, expect, it, vi } from 'vitest';

import { MENU_PHOTO_ERRORS } from './menu-photo';
import { getMenuPhotoReader } from './menu-photo-reader';

const photo = { bytes: new Uint8Array([1]), mediaType: 'image/jpeg' as const };

describe('메뉴판 사진 읽기 함수 고르기 (S-109, 진짜 AI 읽기 전)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('배포 주소(production)에서는 DEV_FAKE_MENU_PHOTO를 적어도 읽기 함수가 없다(버튼이 숨는다)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '1');
    expect(getMenuPhotoReader()).toBeNull();
  });

  it('로컬 개발에서도 DEV_FAKE_MENU_PHOTO가 없거나 다른 값이면 읽기 함수가 없다', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '');
    expect(getMenuPhotoReader()).toBeNull();
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', 'yes');
    expect(getMenuPhotoReader()).toBeNull();
  });

  it('로컬 개발에서 1이면 업종에 맞는 예시 결과, unreadable이면 읽지 못했다는 실패를 돌려준다', async () => {
    vi.useFakeTimers();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_MENU_PHOTO', '1');
    const sample = getMenuPhotoReader()!(photo, 'nail_lash');
    await vi.runAllTimersAsync();
    const result = await sample;
    expect(result.ok && result.data.map((item) => item.name)).toContain('젤네일 원컬러');

    vi.stubEnv('DEV_FAKE_MENU_PHOTO', 'unreadable');
    expect(await getMenuPhotoReader()!(photo, 'hair')).toEqual({
      ok: false,
      error: { code: 'MENU_PHOTO_UNREADABLE', message: MENU_PHOTO_ERRORS.unreadable },
    });
  });
});

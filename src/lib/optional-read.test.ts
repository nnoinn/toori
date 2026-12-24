// 화면에 덧붙는 것을 읽다가 실패하면 그 부분만 빠진다 (3-1, 12/24)

import { notFound, redirect } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { optionalRead } = await import('./optional-read');

const log = vi.spyOn(console, 'error');
beforeEach(() => {
  log.mockImplementation(() => {});
});
afterEach(() => {
  log.mockReset();
});

describe('optionalRead', () => {
  it('읽은 값을 그대로 준다', async () => {
    expect(await optionalRead('공지', async () => 'a')).toBe('a');
    expect(await optionalRead('공지', async () => null)).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('실패하면 null이고, 서버 기록에는 이름만 남긴다(값이 섞인 오류 글은 남기지 않는다)', async () => {
    const failed = await optionalRead('공지', async () => {
      throw new TypeError('column "010-0000-0000" does not exist');
    });
    expect(failed).toBeNull();
    expect(log).toHaveBeenCalledExactlyOnceWith('[공지] 읽기 실패:', 'TypeError');
  });

  it('다른 화면으로 보내기와 404는 삼키지 않는다', async () => {
    await expect(optionalRead('공지', async () => redirect('/login'))).rejects.toThrow(
      'NEXT_REDIRECT',
    );
    await expect(optionalRead('공지', async () => notFound())).rejects.toThrow(/NEXT_/);
    expect(log).not.toHaveBeenCalled();
  });
});

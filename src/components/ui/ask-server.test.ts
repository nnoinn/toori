// 화면이 저절로 묻는 것을 주소로 묻는 도우미(SHOW-56). 주소와 물음을 맞게 보내고, 답하지 못하면 던져서 부른 쪽이 지금 표시를 그대로 두게 한다

import { afterEach, describe, expect, it, vi } from 'vitest';

import { askServer } from './ask-server';

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);

afterEach(() => fetchMock.mockReset());

describe('askServer', () => {
  it('물음을 주소에 붙여 묻고 답을 그대로 준다. 브라우저가 답을 기억하지 않게 한다', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, data: 3 }));
    expect(await askServer('/api/notifications/unread', { account: 'owner' })).toEqual({
      ok: true,
      data: 3,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications/unread?account=owner', {
      cache: 'no-store',
    });
  });

  it('시각처럼 특별한 글자가 든 값도 그대로 간다', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, data: null }));
    const since = '2026-12-29T09:00:00.000+09:00';
    await askServer('/api/notifications/new', { since, account: 'customer' });
    const asked = new URL(String(fetchMock.mock.calls[0][0]), 'https://toori.kr');
    expect(asked.pathname).toBe('/api/notifications/new');
    expect(Object.fromEntries(asked.searchParams)).toEqual({ since, account: 'customer' });
  });

  it('물을 것이 없으면 주소만 부른다', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(null));
    expect(await askServer('/api/ratings/prompt')).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ratings/prompt');
  });

  it('서버 오류나 전체 점검(503)이면 답으로 쓰지 않고 던진다', async () => {
    for (const status of [500, 503]) {
      const body = { ok: false, error: { code: 'MAINTENANCE', message: '점검 중이에요' } };
      fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
      await expect(askServer('/api/holds/mine'), String(status)).rejects.toThrow(String(status));
    }
  });

  it('인터넷이 끊겨도 던진다', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(askServer('/api/holds/mine')).rejects.toThrow('Failed to fetch');
  });
});

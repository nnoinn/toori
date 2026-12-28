// 바깥 서비스를 정한 시간까지만 기다리는지 본다(3-1 공-6). 답하지 않는 가짜 서버를 내 컴퓨터에 띄운다.

import { getEventListeners } from 'node:events';

import { afterEach, describe, expect, it } from 'vitest';

import {
  answeringServer,
  type FakeAuthServer,
  silentServer,
} from '../../tests/auth/fake-auth-server';
import { beforeStop, fetchWithTimeout } from './timeout';

let server: FakeAuthServer | undefined;
afterEach(() => server?.close());

describe('fetchWithTimeout', () => {
  it('답하지 않으면 정한 시간에 끊는다', async () => {
    server = await silentServer();
    const startedAt = performance.now();
    await expect(fetchWithTimeout(200)(server.url)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it('시간 안에 답하면 그대로 받는다', async () => {
    server = await answeringServer(200, { ok: 1 });
    expect(await (await fetchWithTimeout(2000)(server.url)).json()).toEqual({ ok: 1 });
  });

  it('stop이 이미 끊겼으면 요청을 보내지 않고, 부르는 쪽이 넘긴 signal도 그대로 듣는다', async () => {
    server = await silentServer();
    await expect(fetchWithTimeout(5000, AbortSignal.abort())(server.url)).rejects.toThrow();
    await expect(
      fetchWithTimeout(5000)(server.url, { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(server.calls()).toBe(0);
  });
});

describe('beforeStop', () => {
  it('먼저 끝나면 그 값, 끊기면 null이다', async () => {
    expect(await beforeStop(Promise.resolve('끝'), AbortSignal.timeout(1000))).toBe('끝');
    expect(await beforeStop(new Promise(() => {}), AbortSignal.timeout(50))).toBeNull();
    expect(await beforeStop(new Promise(() => {}), AbortSignal.abort())).toBeNull();
  });

  it('기다리던 일이 실패하면 그 오류를 그대로 던진다', async () => {
    const failed = Promise.reject(new Error('down'));
    await expect(beforeStop(failed, AbortSignal.timeout(1000))).rejects.toThrow('down');
  });

  it('일이 끝나면 stop을 더 듣지 않는다(한 요청에서 여러 번 기다려도 듣는 곳이 쌓이지 않는다)', async () => {
    const { signal } = new AbortController();
    await beforeStop(Promise.resolve('끝'), signal);
    await expect(beforeStop(Promise.reject(new Error('down')), signal)).rejects.toThrow('down');
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });
});

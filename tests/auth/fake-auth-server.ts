// 테스트용 가짜 로그인 서버(3-1 공-6). 진짜 Supabase를 부르지 않고, 답하지 않거나 고장 난 상황을 만든다.
// 연결은 받지만 답하지 않는 서버, 정해 둔 답을 주는 서버, 서명까지 맞는 로그인 토큰을 만든다.

import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, createServer, type Server } from 'node:net';

export type FakeAuthServer = {
  url: string;
  /** 지금까지 온 요청 수 */
  calls: () => number;
  close: () => void;
};

async function listen(server: Server, calls: () => number, close: () => void) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls, close };
}

/** 연결만 받고 아무 답도 하지 않는다 */
export async function silentServer(): Promise<FakeAuthServer> {
  let calls = 0;
  const sockets = new Set<{ destroy: () => void }>();
  const server = createServer((socket) => {
    calls += 1;
    sockets.add(socket);
    // 부른 쪽이 끊으면 나는 오류. 여기서는 볼 것이 없다
    socket.on('error', () => {});
  });
  return listen(
    server,
    () => calls,
    () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  );
}

/** 모든 요청에 같은 답을 준다. delayMs를 넘기면 그만큼 늦게 답한다 */
export async function answeringServer(
  status: number,
  body: unknown,
  delayMs = 0,
): Promise<FakeAuthServer> {
  let calls = 0;
  const server = createHttpServer((_request, response) => {
    calls += 1;
    setTimeout(() => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    }, delayMs);
  });
  return listen(
    server,
    () => calls,
    () => {
      server.closeAllConnections();
      server.close();
    },
  );
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * 서명까지 맞는 로그인 토큰과 그 서명 키(JWKS). 라이브러리가 받은 키를 이름(kid)으로 기억하므로 테스트마다 다른 kid를 쓴다
 */
export async function signedToken({
  userId,
  kid,
  expiresAt,
}: {
  userId: string;
  kid: string;
  expiresAt: number;
}): Promise<{ token: string; jwks: { keys: object[] } }> {
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  const pair = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const head = `${encode({ alg: 'ES256', kid, typ: 'JWT' })}.${encode({ sub: userId, exp: expiresAt })}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    new TextEncoder().encode(head),
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    token: `${head}.${Buffer.from(signature).toString('base64url')}`,
    jwks: { keys: [{ ...jwk, kid, alg: 'ES256', use: 'sig', key_ops: ['verify'] }] },
  };
}

/** 로그인 쿠키. 127.0.0.1에 띄운 가짜 서버로 만든 Supabase 연결이 읽는 이름이다 */
export function loginCookie(token: string, expiresAt: number): string {
  const session = {
    access_token: token,
    refresh_token: 'refresh-1',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
    user: { id: 'user-1' },
  };
  return `sb-127-auth-token=base64-${encode(session)}`;
}

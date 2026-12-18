// 초대 링크 토큰 (S-415, 연결 34). 32바이트 무작위 값을 주소에 쓰고, DB에는 SHA-256 해시(16진수 64자)만 남긴다.
// 그래서 링크 주소는 만든 직후에만 알 수 있다(#898).

import { createHash, randomBytes } from 'node:crypto';

/** base64url로 쓴 32바이트(43자) */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 새 토큰과 그 해시 */
export function newInviteToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInviteToken(token) };
}

/** 주소에서 받은 값이 토큰 모양인지. 아니면 DB를 보지 않고 '쓸 수 없는 링크'로 답한다 */
export function isInviteToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_SHAPE.test(value);
}

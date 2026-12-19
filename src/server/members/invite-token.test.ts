// 초대 링크 토큰 (S-415, MEMBER-01): 주소에 쓰는 토큰은 DB에 그대로 두지 않고 해시만 남긴다.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { hashInviteToken, isInviteToken, newInviteToken } from './invite-token';

describe('초대 링크 토큰', () => {
  it('새 토큰은 43자 base64url이고, 해시는 토큰의 SHA-256 16진수 64자다', () => {
    const { token, tokenHash } = newInviteToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashInviteToken(token)).toBe(tokenHash);
    expect(tokenHash).not.toContain(token);
  });

  it('만들 때마다 다른 토큰이다', () => {
    const tokens = new Set(Array.from({ length: 20 }, () => newInviteToken().token));
    expect(tokens.size).toBe(20);
  });

  it('토큰 모양이 아니면 DB를 보기 전에 거른다', () => {
    expect(isInviteToken(newInviteToken().token)).toBe(true);
    expect(isInviteToken('a'.repeat(42))).toBe(false);
    expect(isInviteToken('a'.repeat(44))).toBe(false);
    expect(isInviteToken(`${'a'.repeat(42)}=`)).toBe(false);
    expect(isInviteToken(`${'a'.repeat(42)}/`)).toBe(false);
    expect(isInviteToken(123)).toBe(false);
    expect(isInviteToken(null)).toBe(false);
  });
});

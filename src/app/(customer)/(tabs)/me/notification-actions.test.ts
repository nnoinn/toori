import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import { setOptionalConsent } from '@/server/auth/customer-account';
import { changeInterestArea } from '@/server/notifications/interest-areas';

import { changeOptionalConsent, pickInterestArea } from './notification-actions';

// 관심 동네와 동의를 저장하는 강규민님 함수는 흉내 낸다. 여기서는 "누른 동네 하나만 넘기는지, 저장한 뒤 화면을 새로 읽는지"를 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/server/auth/customer-account', () => ({ setOptionalConsent: vi.fn() }));
vi.mock('@/server/notifications/interest-areas', () => ({ changeInterestArea: vi.fn() }));

const SANGNOK = '41271';
const DANWON = '41273';
const changeAreaMock = vi.mocked(changeInterestArea);
const setConsentMock = vi.mocked(setOptionalConsent);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('pickInterestArea (관심 동네 하나 더하기·빼기)', () => {
  it('화면이 아는 목록이 아니라 누른 동네 하나만 넘기고, 저장된 목록을 돌려준 뒤 화면을 새로 읽는다', async () => {
    const saved = ok({ sigunguCodes: [SANGNOK, DANWON] });
    changeAreaMock.mockResolvedValue(saved);
    expect(await pickInterestArea(SANGNOK, true)).toBe(saved);
    expect(changeAreaMock).toHaveBeenLastCalledWith(SANGNOK, true);
    expect(await pickInterestArea(DANWON, false)).toBe(saved);
    expect(changeAreaMock).toHaveBeenLastCalledWith(DANWON, false);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('저장하지 못하면(로그인 안 함, 동네 목록에 없는 코드 등) 그 이유를 그대로 돌려주고 화면은 그대로 둔다', async () => {
    const failed = fail('UNAUTHENTICATED', '로그인해 주세요');
    changeAreaMock.mockResolvedValueOnce(failed);
    expect(await pickInterestArea(SANGNOK, true)).toBe(failed);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('changeOptionalConsent (선택 동의 켜기·끄기)', () => {
  it('저장한 뒤 화면을 새로 읽는다. 뒤로 가기로 돌아온 화면의 스위치도 방금 바꾼 대로다', async () => {
    const saved = ok({ agreed: true, agreedAt: new Date(), withdrawnAt: null });
    setConsentMock.mockResolvedValueOnce(saved);
    expect(await changeOptionalConsent('interest_alert', true)).toBe(saved);
    expect(setConsentMock).toHaveBeenCalledWith('interest_alert', true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('저장하지 못하면 이유를 그대로 돌려주고 화면은 그대로 둔다', async () => {
    const failed = fail('UNAUTHENTICATED', '로그인해 주세요');
    setConsentMock.mockResolvedValueOnce(failed);
    expect(await changeOptionalConsent('marketing', false)).toBe(failed);
    expect(refresh).not.toHaveBeenCalled();
  });
});

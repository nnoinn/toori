import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import { setOptionalConsent } from '@/server/auth/customer-account';
import { getInterestAreas, setInterestAreas } from '@/server/notifications/interest-areas';

import { changeOptionalConsent, pickInterestArea } from './notification-actions';

// 관심 동네와 동의를 읽고 저장하는 강규민님 함수는 흉내 낸다. 여기서는 "누른 동네 하나만 바꾸는지, 저장한 뒤 화면을 새로 읽는지"를 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/server/auth/customer-account', () => ({ setOptionalConsent: vi.fn() }));
vi.mock('@/server/notifications/interest-areas', () => ({
  getInterestAreas: vi.fn(),
  setInterestAreas: vi.fn(),
}));

const SANGNOK = '41271';
const DANWON = '41273';
const getAreasMock = vi.mocked(getInterestAreas);
const setAreasMock = vi.mocked(setInterestAreas);
const setConsentMock = vi.mocked(setOptionalConsent);

beforeEach(() => {
  vi.clearAllMocks();
  getAreasMock.mockResolvedValue(ok({ sigunguCodes: [DANWON] }));
  setAreasMock.mockImplementation(async (codes) => ok({ sigunguCodes: codes }));
});

describe('pickInterestArea (관심 동네 하나 더하기·빼기)', () => {
  it('다른 탭이나 기기에서 먼저 더한 동네를 지우지 않고 누른 동네만 더한다', async () => {
    expect(await pickInterestArea(SANGNOK, true)).toEqual(ok({ sigunguCodes: [DANWON, SANGNOK] }));
    expect(setAreasMock).toHaveBeenCalledWith([DANWON, SANGNOK]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('뺄 때도 누른 동네만 뺀다', async () => {
    getAreasMock.mockResolvedValueOnce(ok({ sigunguCodes: [SANGNOK, DANWON] }));
    expect(await pickInterestArea(SANGNOK, false)).toEqual(ok({ sigunguCodes: [DANWON] }));
    expect(setAreasMock).toHaveBeenCalledWith([DANWON]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('다른 탭에서 이미 더했거나 뺀 동네면 다시 저장하지 않고 지금 목록을 돌려준다', async () => {
    expect(await pickInterestArea(DANWON, true)).toEqual(ok({ sigunguCodes: [DANWON] }));
    expect(await pickInterestArea(SANGNOK, false)).toEqual(ok({ sigunguCodes: [DANWON] }));
    expect(setAreasMock).not.toHaveBeenCalled();
    // 이 화면의 목록이 예전 것이므로 화면은 새로 읽는다
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('관심 동네를 읽지 못하면(로그인 안 함 등) 저장하지 않고 그 이유를 돌려준다', async () => {
    getAreasMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const result = await pickInterestArea(SANGNOK, true);
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(setAreasMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('저장이 거절되면(동네 목록에 없는 코드 등) 그 이유를 그대로 돌려주고 화면은 그대로 둔다', async () => {
    setAreasMock.mockResolvedValueOnce(fail('INVALID_REGION', '고를 수 없는 동네예요'));
    const result = await pickInterestArea('99999', true);
    expect(!result.ok && result.error.code).toBe('INVALID_REGION');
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

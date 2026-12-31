import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import { getOptionalConsents } from '@/server/auth/customer-account';
import { changeInterestArea } from '@/server/notifications/interest-areas';

import { watchListArea } from './actions';

// 관심 동네 저장(강규민님 함수)과 동의 읽기는 흉내 낸다.
// 여기서는 "보고 있는 동네 하나만 더하는지, 동의 여부를 어떻게 돌려주는지"를 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/server/auth/customer-account', () => ({ getOptionalConsents: vi.fn() }));
vi.mock('@/server/notifications/interest-areas', () => ({ changeInterestArea: vi.fn() }));

const changeAreaMock = vi.mocked(changeInterestArea);
const consentMock = vi.mocked(getOptionalConsents);

const one = (agreed: boolean) => ({
  agreed,
  agreedAt: agreed ? new Date() : null,
  withdrawnAt: null,
});
// 이벤트·혜택·밤에도 받기 동의는 일부러 반대 값으로 둬서, 관심 동네·팔로우한 샵 알림 동의를 보는지 확인한다
const consent = (agreed: boolean) =>
  ok({ interest_alert: one(agreed), marketing: one(!agreed), night_alert: one(!agreed) });

beforeEach(() => {
  vi.clearAllMocks();
  changeAreaMock.mockResolvedValue(ok({ sigunguCodes: ['41271', '41273'] }));
  consentMock.mockResolvedValue(consent(true));
});

describe('watchListArea', () => {
  it('이 동네 하나만 관심 동네에 더하고 화면을 새로 읽는다(있던 동네는 서버가 그대로 둔다)', async () => {
    expect(await watchListArea('41271')).toEqual(ok({ interestAlertAgreed: true }));
    expect(changeAreaMock).toHaveBeenCalledExactlyOnceWith('41271', true);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('관심 동네·팔로우한 샵 알림에 동의하지 않았으면 동네는 저장하고 동의 안 함을 알려 준다(동의는 화면에서 따로)', async () => {
    consentMock.mockResolvedValueOnce(consent(false));
    expect(await watchListArea('41271')).toEqual(ok({ interestAlertAgreed: false }));
    expect(changeAreaMock).toHaveBeenCalledTimes(1);
  });

  it('동의 여부를 읽지 못해도 저장은 성공으로 두고, 동의 안 함으로 본다', async () => {
    consentMock.mockResolvedValueOnce(fail('LOAD_FAILED', '불러오지 못했어요'));
    expect(await watchListArea('41271')).toEqual(ok({ interestAlertAgreed: false }));
  });

  it('저장하지 못하면(로그인 안 함, 개수 초과 등) 그 이유를 그대로 돌려주고 동의는 읽지 않는다', async () => {
    const failed = fail('TOO_MANY_AREAS', '관심 동네는 50곳까지 고를 수 있어요');
    changeAreaMock.mockResolvedValueOnce(failed);
    expect(await watchListArea('41271')).toEqual(failed);
    expect(consentMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

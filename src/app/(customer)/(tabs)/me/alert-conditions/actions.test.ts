import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import {
  createAlertCondition,
  deleteAlertCondition,
  updateAlertCondition,
} from '@/server/notifications/alert-conditions';

import { EMPTY_ALERT_CONDITION } from './alert-condition-rules';
import { removeAlertCondition, saveAlertCondition } from './actions';

// 조건을 저장하고 지우는 강규민님 함수(#750)는 흉내 낸다. 여기서는 "저장한 뒤와 목록이 이미 바뀐 때 화면을 새로 읽는지"를 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/server/notifications/alert-conditions', () => ({
  createAlertCondition: vi.fn(),
  updateAlertCondition: vi.fn(),
  deleteAlertCondition: vi.fn(),
}));

const ID = '00000000-0000-4000-8000-000000000001';
const values = { ...EMPTY_ALERT_CONDITION, weekdays: [0, 6] };
const saved = ok({ id: ID, ...values, createdAt: new Date(), updatedAt: new Date() });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createAlertCondition).mockResolvedValue(saved);
  vi.mocked(updateAlertCondition).mockResolvedValue(saved);
  vi.mocked(deleteAlertCondition).mockResolvedValue(ok({ conditionId: ID }));
});

describe('saveAlertCondition (조건 만들기·고치기)', () => {
  it('새 조건은 만들고 화면을 새로 읽는다. 뒤로 가기로 돌아온 내 정보의 조건 수도 새 수다', async () => {
    expect(await saveAlertCondition(null, values)).toBe(saved);
    expect(createAlertCondition).toHaveBeenCalledWith(values);
    expect(updateAlertCondition).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('있던 조건은 그 조건을 고치고 화면을 새로 읽는다', async () => {
    expect(await saveAlertCondition(ID, values)).toBe(saved);
    expect(updateAlertCondition).toHaveBeenCalledWith(ID, values);
    expect(createAlertCondition).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(['CONDITION_NOT_FOUND', 'TOO_MANY_CONDITIONS'])(
    '%s면 다른 탭이나 기기에서 목록이 바뀐 것이라 이유를 돌려주고 화면도 새로 읽는다',
    async (code) => {
      const failed = fail(code, '이유');
      vi.mocked(updateAlertCondition).mockResolvedValueOnce(failed);
      expect(await saveAlertCondition(ID, values)).toBe(failed);
      expect(refresh).toHaveBeenCalledTimes(1);
    },
  );

  it('입력이 틀렸거나 로그인하지 않았으면 이유만 돌려준다', async () => {
    vi.mocked(createAlertCondition).mockResolvedValueOnce(
      fail('UNAUTHENTICATED', '로그인해 주세요'),
    );
    const result = await saveAlertCondition(null, values);
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('removeAlertCondition (조건 지우기)', () => {
  it('지우고 화면을 새로 읽는다', async () => {
    expect(await removeAlertCondition(ID)).toEqual(ok({ conditionId: ID }));
    expect(deleteAlertCondition).toHaveBeenCalledWith(ID);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('다른 탭에서 이미 지웠어도 화면을 새로 읽어 그 줄이 남지 않는다', async () => {
    vi.mocked(deleteAlertCondition).mockResolvedValueOnce(fail('CONDITION_NOT_FOUND', '이유'));
    const result = await removeAlertCondition(ID);
    expect(!result.ok && result.error.code).toBe('CONDITION_NOT_FOUND');
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

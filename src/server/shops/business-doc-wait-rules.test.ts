// 등록증 가리기 대기(A-115, #907)에서 다음에 다시 할 시각. 기댓값은 #907 '다시 가리는 방법'에서 정한다.

import { describe, expect, it } from 'vitest';

import { docWaitDeadline, nextDocTryAt } from './business-doc-wait-rules';

/** 12월 10일 오후 3시(한국 시간)에 올림 */
const UPLOADED = new Date('2026-12-10T15:00:00+09:00');
const at = (text: string) => new Date(`${text}+09:00`);

describe('nextDocTryAt 다음에 다시 할 시각', () => {
  it('AI 오류는 앞 시도가 아니라 올린 시각부터 1시간·6시간·1일·3일·5일 뒤에 한다', () => {
    const tries = [0, 1, 2, 3, 4].map((attempts) =>
      nextDocTryAt({ reason: 'ai_unavailable', uploadedAt: UPLOADED, attempts, now: UPLOADED }),
    );
    expect(tries).toEqual([
      at('2026-12-10T16:00:00'),
      at('2026-12-10T21:00:00'),
      at('2026-12-11T15:00:00'),
      at('2026-12-13T15:00:00'),
      at('2026-12-15T15:00:00'),
    ]);
  });

  it('정기 작업이 오래 멈췄다가 다시 돌면 이미 지난 때는 건너뛴다. 남은 기회를 이어서 쓰지 않는다', () => {
    const next = (attempts: number, now: Date) =>
      nextDocTryAt({ reason: 'ai_unavailable', uploadedAt: UPLOADED, attempts, now });
    // 이틀 뒤에 처음 다시 했다: 6시간·1일은 지났으니 3일째에 한다
    expect(next(1, at('2026-12-12T15:00:00'))).toEqual(at('2026-12-13T15:00:00'));
    // 바로 그 시각이면 이미 된 때다. 다음 것으로 넘어간다
    expect(next(1, at('2026-12-10T21:00:00'))).toEqual(at('2026-12-11T15:00:00'));
    // 남은 때가 모두 지났으면 7일째다
    expect(next(2, at('2026-12-16T09:00:00'))).toEqual(at('2026-12-17T15:00:00'));
  });

  it('다섯 번을 다 썼으면 원본을 지우는 7일째가 다음 때다', () => {
    const next = nextDocTryAt({
      reason: 'ai_unavailable',
      uploadedAt: UPLOADED,
      attempts: 5,
      now: at('2026-12-15T15:00:00'),
    });
    expect(next).toEqual(at('2026-12-17T15:00:00'));
    expect(next).toEqual(docWaitDeadline(UPLOADED));
  });

  it('한도에 걸렸으면 다음 달 1일 0시(한국 시간)에 다시 한다. 해가 바뀌어도 같다', () => {
    const limit = (uploadedAt: Date) =>
      nextDocTryAt({ reason: 'ai_limit', uploadedAt, attempts: 0, now: uploadedAt });
    expect(limit(at('2026-11-28T10:00:00'))).toEqual(at('2026-12-01T00:00:00'));
    expect(limit(at('2026-12-31T23:59:00'))).toEqual(at('2027-01-01T00:00:00'));
    // UTC로는 아직 11월 30일이지만 한국은 12월 1일이라, 다음 달은 1월이다(7일이 먼저 온다)
    expect(limit(at('2026-12-01T00:00:00'))).toEqual(at('2026-12-08T00:00:00'));
  });

  it('한도가 풀리기 전에 7일이 지나면 7일째가 다음 때다', () => {
    expect(
      nextDocTryAt({ reason: 'ai_limit', uploadedAt: UPLOADED, attempts: 0, now: UPLOADED }),
    ).toEqual(at('2026-12-17T15:00:00'));
  });

  it('입점 신청 직후에는 30분 뒤다. AI 심사가 중간에 멈췄을 때 정기 작업이 이어받는다', () => {
    expect(
      nextDocTryAt({ reason: 'reviewing', uploadedAt: UPLOADED, attempts: 0, now: UPLOADED }),
    ).toEqual(at('2026-12-10T15:30:00'));
  });
});

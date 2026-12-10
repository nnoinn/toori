// 광고 배너·보인 수 세기(A-110, 연결 27 #751)의 순수 규칙.
// 기댓값의 근거: #751 12/5(한 화면에서 같은 광고는 한 번만, 다시 열거나 다른 화면으로 가면 다시 센다),
// 12/6 nnoinn(여러 개면 돌아가며, 손으로 넘기기, 몇 번째인지, 멈춤·동작 줄이기), 12/10 기본값(1초 모아 20개씩)

import { describe, expect, it } from 'vitest';

import {
  adPositionLabel,
  chunkAdIds,
  createImpressionTracker,
  nextAdIndex,
  shouldAutoRotate,
} from './ad-banner-rules';

describe('돌아가며 보이기', () => {
  it('다음은 끝에서 처음으로, 이전은 처음에서 끝으로 돈다', () => {
    expect(nextAdIndex(0, 3, 1)).toBe(1);
    expect(nextAdIndex(2, 3, 1)).toBe(0);
    expect(nextAdIndex(0, 3, -1)).toBe(2);
    expect(nextAdIndex(1, 3, -1)).toBe(0);
    expect(nextAdIndex(0, 0, 1)).toBe(0);
  });

  it('몇 번째인지 "1 / 3"', () => {
    expect(adPositionLabel(0, 3)).toBe('1 / 3');
    expect(adPositionLabel(2, 3)).toBe('3 / 3');
  });

  const base = { count: 2, paused: false, reducedMotion: false, onScreen: true };

  it('광고가 둘 이상이고 멈춤·동작 줄이기가 없고 화면에 보일 때만 저절로 넘긴다', () => {
    expect(shouldAutoRotate(base)).toBe(true);
    expect(shouldAutoRotate({ ...base, count: 1 })).toBe(false);
    expect(shouldAutoRotate({ ...base, paused: true })).toBe(false);
    expect(shouldAutoRotate({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldAutoRotate({ ...base, onScreen: false })).toBe(false);
  });
});

describe('보인 수 모아 보내기', () => {
  it('max개씩 나눈다', () => {
    expect(chunkAdIds(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(chunkAdIds([], 2)).toEqual([]);
  });

  function setup(batchMax = 20) {
    const sent: string[][] = [];
    const timers: { run: () => void; ms: number }[] = [];
    const tracker = createImpressionTracker({
      send: (ids) => sent.push(ids),
      flushMs: 1000,
      batchMax,
      setTimer: (run, ms) => timers.push({ run, ms }),
    });
    /** 걸어 둔 차례를 모두 돌린다(돌리는 동안 새로 건 것은 다음에) */
    const runTimers = () => {
      const due = timers.splice(0);
      for (const timer of due) timer.run();
    };
    return { tracker, sent, timers, runTimers };
  }

  it('한 화면에서 같은 광고는 한 번만 세고, flushMs 뒤에 모아 한 번에 보낸다', () => {
    const { tracker, sent, timers, runTimers } = setup();
    tracker.mount('/');
    expect(tracker.seen('a')).toBe(true);
    expect(tracker.seen('a')).toBe(false);
    expect(tracker.seen('b')).toBe(true);
    expect(sent).toEqual([]);
    expect(timers.map((timer) => timer.ms)).toEqual([1000]);
    runTimers();
    expect(sent).toEqual([['a', 'b']]);
  });

  it('batchMax개가 넘으면 나눠 보낸다', () => {
    const { tracker, sent, runTimers } = setup(2);
    tracker.mount('/');
    for (const id of ['a', 'b', 'c']) tracker.seen(id);
    runTimers();
    expect(sent).toEqual([['a', 'b'], ['c']]);
  });

  it('보낸 뒤 새로 보인 광고는 다음 차례에 보낸다', () => {
    const { tracker, sent, runTimers } = setup();
    tracker.mount('/');
    tracker.seen('a');
    runTimers();
    tracker.seen('b');
    runTimers();
    expect(sent).toEqual([['a'], ['b']]);
  });

  it('다른 화면(주소)으로 가면 같은 광고를 다시 센다', () => {
    const { tracker } = setup();
    const release = tracker.mount('/');
    tracker.seen('a');
    release();
    tracker.mount('/slots');
    expect(tracker.seen('a')).toBe(true);
  });

  it('칸이 모두 빠졌다가(다른 화면에 갔다가) 같은 주소로 다시 열면 다시 센다', () => {
    const { tracker, runTimers } = setup();
    const release = tracker.mount('/');
    tracker.seen('a');
    release();
    runTimers();
    tracker.mount('/');
    expect(tracker.seen('a')).toBe(true);
  });

  it('같은 화면에서 카드가 바뀌며 칸이 잠깐 모두 빠졌다 들어오면 다시 세지 않는다', () => {
    const { tracker, runTimers } = setup();
    const release = tracker.mount('/');
    tracker.seen('a');
    release();
    tracker.mount('/');
    runTimers();
    expect(tracker.seen('a')).toBe(false);
  });

  it('칸이 하나라도 남아 있으면 다른 칸이 빠져도 센 기록을 지키고, 같은 칸을 두 번 빼도 한 번만 뺀다', () => {
    const { tracker, runTimers } = setup();
    const releaseA = tracker.mount('/');
    tracker.mount('/');
    tracker.seen('a');
    releaseA();
    releaseA();
    runTimers();
    expect(tracker.seen('a')).toBe(false);
  });
});

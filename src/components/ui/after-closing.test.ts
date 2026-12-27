import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { afterClosing } from './after-closing';

// 화면에 떠 있는 창들. 진짜 창(radix)처럼 data-state가 open → closed로 바뀌고, 흐려지는 시간이 지나면 화면에서 빠진다.
// 진짜 브라우저에서 창이 사라진 뒤에 읽는지는 tests/e2e/option-refund-request.spec.ts가 본다
const FADE_MS = 150;
let layers: { state: 'open' | 'closed'; hidden?: boolean }[];
const page = {
  querySelectorAll: () =>
    layers.map((layer) => ({
      getAttribute: () => layer.state,
      getClientRects: () => (layer.hidden ? [] : [{}]),
    })),
} as unknown as Document;

function openLayer() {
  const layer: (typeof layers)[number] = { state: 'open' };
  layers.push(layer);
  return {
    close() {
      layer.state = 'closed';
      setTimeout(() => {
        layers = layers.filter((each) => each !== layer);
      }, FADE_MS);
    },
  };
}

/** 부른 순간 화면에 남아 있던 창의 수. 아직 부르지 않았으면 null */
function watchRun(options?: Parameters<typeof afterClosing>[1]) {
  const seen: { left: number | null; done: boolean } = { left: null, done: false };
  void afterClosing(() => void (seen.left = layers.length), options, page).then(
    () => void (seen.done = true),
  );
  return seen;
}

beforeEach(() => {
  layers = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('afterClosing (닫는 창이 사라진 뒤에 할 일, ERR-07)', () => {
  it('떠 있는 창이 없으면 기다리지 않고 바로 한다', () => {
    expect(watchRun().left).toBe(0);
  });

  it('닫는 창이 흐려지는 동안에는 하지 않고, 화면에서 빠진 뒤에 한다', async () => {
    const dialog = openLayer();
    dialog.close();
    const seen = watchRun();
    await vi.advanceTimersByTimeAsync(FADE_MS - 10);
    expect(seen.left).toBeNull();
    await vi.advanceTimersByTimeAsync(60);
    expect(seen).toEqual({ left: 0, done: true });
  });

  it('닫으라고 한 바로 뒤라 아직 열려 있어도, 닫히기 시작하는 것을 보고 끝까지 기다린다', async () => {
    const dialog = openLayer();
    const seen = watchRun();
    // React가 닫으라는 값을 화면에 옮기기까지 잠깐 걸린다
    setTimeout(() => dialog.close(), 20);
    await vi.advanceTimersByTimeAsync(20 + FADE_MS - 10);
    expect(seen.left).toBeNull();
    await vi.advanceTimersByTimeAsync(60);
    expect(seen.left).toBe(0);
  });

  it('열어 두고 결과를 보여 주는 창이면 오래 기다리지 않는다', async () => {
    openLayer();
    const seen = watchRun();
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.left).toBe(1);
  });

  it('화면이 스스로 할 때(waitForOpen)는 열려 있는 창이 닫히고 사라질 때까지 기다린다', async () => {
    const dialog = openLayer();
    const seen = watchRun({ waitForOpen: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen.left).toBeNull();
    dialog.close();
    await vi.advanceTimersByTimeAsync(FADE_MS - 40);
    expect(seen.left).toBeNull();
    await vi.advanceTimersByTimeAsync(90);
    expect(seen.left).toBe(0);
  });

  it('다른 화면으로 옮겨서 숨은 화면에 열린 채 남은 창은 기다리지 않는다', () => {
    // Next.js는 앞 화면을 지우지 않고 숨겨 둔다. 거기 남은 창을 세면 지금 화면은 영영 기다린다
    layers.push({ state: 'open', hidden: true });
    expect(watchRun({ waitForOpen: true }).left).toBe(1);
  });

  it('기다리는 동안 그만두라고 하면(signal) 창이 닫혀도 하지 않는다', async () => {
    const dialog = openLayer();
    const stop = new AbortController();
    const seen = watchRun({ waitForOpen: true, signal: stop.signal });
    await vi.advanceTimersByTimeAsync(100);
    stop.abort();
    dialog.close();
    await vi.advanceTimersByTimeAsync(FADE_MS + 100);
    expect(seen).toEqual({ left: null, done: true });
    // 더 기다리지 않는다
    expect(vi.getTimerCount()).toBe(0);
  });

  it('겹쳐 뜬 창 중 위의 것만 닫으면 그 창이 사라진 뒤에 한다', async () => {
    openLayer();
    openLayer().close();
    const seen = watchRun();
    await vi.advanceTimersByTimeAsync(FADE_MS - 10);
    expect(seen.left).toBeNull();
    await vi.advanceTimersByTimeAsync(60);
    expect(seen.left).toBe(1);
  });

  it('다른 까닭으로 닫힌 채 남은 창이 있어도 1초 뒤에는 한다. 영영 새로 읽지 못하는 일이 없다', async () => {
    layers.push({ state: 'closed' });
    const seen = watchRun();
    await vi.advanceTimersByTimeAsync(900);
    expect(seen.left).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(seen.left).toBe(1);
  });
});

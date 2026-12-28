import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createLeavableTask, linkedPath } from './leavable-task';

// 버튼을 누른 뒤 서버의 답을 기다리는 일(HOLD-21). 진짜 브라우저에서 바로 나가지는지는 tests/e2e/reserve-leave.spec.ts가 본다

/** 부르는 쪽이 원할 때 답하는 서버 */
function server() {
  let answer: (value: string) => void = () => {};
  let cut: (error: Error) => void = () => {};
  const reply = new Promise<string>((resolve, reject) => {
    answer = resolve;
    cut = reject;
  });
  return { reply, answer: (value: string) => answer(value), cut: (error: Error) => cut(error) };
}

/** 이어진 약속이 모두 끝날 때까지 기다린다 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const waiting: boolean[] = [];
const fail = vi.fn();
const afterLeaving = vi.fn();
let task: ReturnType<typeof createLeavableTask>;

beforeEach(() => {
  waiting.length = 0;
  fail.mockReset();
  afterLeaving.mockReset();
  task = createLeavableTask({ setWaiting: (value) => waiting.push(value), fail });
});

describe('createLeavableTask', () => {
  it('누르면 바로 시작해서 답이 올 때까지 기다리는 중이고, 끝나면 풀린다', async () => {
    const { reply, answer } = server();
    const shown: string[] = [];
    let started = false;
    void task.run(async () => {
      started = true;
      shown.push(await reply);
    }, afterLeaving);
    expect(started).toBe(true);
    expect(waiting).toEqual([true]);

    answer('자리를 잡았어요');
    await settle();
    expect(shown).toEqual(['자리를 잡았어요']);
    expect(waiting).toEqual([true, false]);
    expect(afterLeaving).not.toHaveBeenCalled();
  });

  it('기다리는 동안 또 눌러도 한 번만 하고, 끝난 뒤에는 다시 할 수 있다', async () => {
    const { reply, answer } = server();
    const work = vi.fn(async () => void (await reply));
    void task.run(work);
    void task.run(work);
    expect(work).toHaveBeenCalledTimes(1);

    answer('');
    await settle();
    void task.run(work);
    expect(work).toHaveBeenCalledTimes(2);
  });

  it('떠나면 바로 풀리고, 늦게 온 답은 떠난 것을 안다. 떠난 뒤에 할 일만 한 번 한다', async () => {
    const { reply, answer } = server();
    const shown: string[] = [];
    void task.run(async (signal) => {
      const value = await reply;
      if (!signal.aborted) shown.push(value);
    }, afterLeaving);
    task.leave();
    expect(waiting).toEqual([true, false]);
    expect(afterLeaving).not.toHaveBeenCalled();

    answer('자리를 잡았어요');
    await settle();
    expect(shown).toEqual([]);
    expect(afterLeaving).toHaveBeenCalledTimes(1);
  });

  it('떠났다가 답이 오기 전에 돌아와 다시 누르면 새로 하고, 앞의 답이 뒤의 기다림을 끝내지 않는다', async () => {
    const first = server();
    const second = server();
    const shown: string[] = [];
    const wait = (reply: Promise<string>) => async (signal: AbortSignal) => {
      const value = await reply;
      if (!signal.aborted) shown.push(value);
    };
    void task.run(wait(first.reply), afterLeaving);
    task.leave();
    void task.run(wait(second.reply), afterLeaving);
    expect(waiting).toEqual([true, false, true]);

    first.answer('앞의 답');
    await settle();
    expect(shown).toEqual([]);
    expect(waiting).toEqual([true, false, true]);

    second.answer('뒤의 답');
    await settle();
    expect(shown).toEqual(['뒤의 답']);
    expect(waiting).toEqual([true, false, true, false]);
  });

  it('잡지 않은 오류는 화면에 있을 때만 오류 화면으로 보낸다. 떠난 뒤의 오류로 보던 화면을 바꾸지 않는다', async () => {
    const here = server();
    const error = new Error('끊김');
    void task.run(async () => void (await here.reply), afterLeaving);
    here.cut(error);
    await settle();
    expect(fail).toHaveBeenCalledExactlyOnceWith(error);
    expect(waiting).toEqual([true, false]);

    const gone = server();
    void task.run(async () => void (await gone.reply), afterLeaving);
    task.leave();
    gone.cut(error);
    await settle();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(afterLeaving).toHaveBeenCalledTimes(1);
  });

  it('기다리는 일이 없을 때 떠나면 아무것도 하지 않는다', () => {
    task.leave();
    expect(waiting).toEqual([]);
  });
});

describe('떠나도 답을 끝까지 기다리는 일(keepWaiting)', () => {
  beforeEach(() => {
    task = createLeavableTask(
      { setWaiting: (value) => waiting.push(value), fail },
      { keepWaiting: true },
    );
  });

  it('떠났다가 답이 오기 전에 돌아와 다시 눌러도 한 번만 하고, 답이 오면 그대로 적고 풀린다', async () => {
    const { reply, answer } = server();
    const shown: string[] = [];
    const save = vi.fn(async () => void shown.push(await reply));
    void task.run(save, afterLeaving);
    task.leave();
    void task.run(save, afterLeaving);
    expect(save).toHaveBeenCalledTimes(1);
    expect(waiting).toEqual([true]);

    answer('저장했어요');
    await settle();
    expect(shown).toEqual(['저장했어요']);
    expect(waiting).toEqual([true, false]);
    expect(afterLeaving).toHaveBeenCalledTimes(1);

    // 끝난 뒤에는 다시 할 수 있다
    void task.run(save, afterLeaving);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('떠난 것은 알려서, 화면을 옮기는 일은 하지 않을 수 있다', async () => {
    const { reply, answer } = server();
    const moves: string[] = [];
    void task.run(async (signal) => {
      const next = await reply;
      if (!signal.aborted) moves.push(next);
    });
    task.leave();
    answer('/login');
    await settle();
    expect(moves).toEqual([]);
  });

  it('떠나지 않았으면 떠난 뒤에 할 일을 하지 않는다. 떠난 뒤에 난 잡지 않은 오류는 보던 화면을 오류 화면으로 바꾸지 않고 풀린다', async () => {
    const stayed = server();
    void task.run(async () => void (await stayed.reply), afterLeaving);
    stayed.answer('');
    await settle();
    expect(afterLeaving).not.toHaveBeenCalled();

    const left = server();
    void task.run(async () => void (await left.reply), afterLeaving);
    task.leave();
    left.cut(new Error('끊김'));
    await settle();
    expect(fail).not.toHaveBeenCalled();
    expect(afterLeaving).toHaveBeenCalledTimes(1);
    expect(waiting).toEqual([true, false, true, false]);
  });
});

describe('linkedPath', () => {
  /** 링크 안의 아이콘을 눌렀다 */
  const inLink = { closest: () => ({ pathname: '/home' }) } as unknown as EventTarget;
  const elsewhere = { closest: () => null } as unknown as EventTarget;

  it('앱 안의 링크를 누르면 갈 곳을 알려 준다', () => {
    expect(linkedPath({ defaultPrevented: true, target: inLink })).toBe('/home');
  });

  it('새 탭으로 여는 링크와 링크가 아닌 버튼은 떠나는 것이 아니다', () => {
    expect(linkedPath({ defaultPrevented: false, target: inLink })).toBeUndefined();
    expect(linkedPath({ defaultPrevented: true, target: elsewhere })).toBeUndefined();
    expect(linkedPath({ defaultPrevented: true, target: null })).toBeUndefined();
  });
});

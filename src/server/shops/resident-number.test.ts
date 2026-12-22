// 주민등록번호 뒷자리 가리기(A-115, 12/16). 진짜 AI를 부르지 않고 정해 둔 답을 차례로 돌려주는 가짜 읽기를 쓴다.

import { describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';
import { RESIDENT_NUMBER_MASK } from '@/server/policy';

import {
  maskRects,
  maskResidentNumber,
  RESIDENT_NUMBER_INSTRUCTION,
  type ResidentNumberAnswer,
  residentNumberAnswerSchema,
  type ResidentNumberBox,
  usableBoxes,
} from './resident-number';

const BOX: ResidentNumberBox = { left: 0.7, top: 0.3, right: 0.8, bottom: 0.32 };
const OTHER_BOX: ResidentNumberBox = { left: 0.5, top: 0.4, right: 0.6, bottom: 0.42 };

describe('usableBoxes 쓸 수 있는 자리', () => {
  it('사진 안의 자리는 그대로 둔다. 사진 끝에 닿아도 된다', () => {
    const edge = { left: 0.9, top: 0, right: 1, bottom: 0.05 };
    expect(usableBoxes([BOX, edge])).toEqual([BOX, edge]);
  });

  it.each<[string, Partial<ResidentNumberBox>]>([
    ['픽셀로 적음', { left: 1400, top: 600, right: 1600, bottom: 640 }],
    ['사진 왼쪽 밖', { left: -0.1 }],
    ['사진 아래 밖', { bottom: 1.01 }],
    ['좌우가 뒤집힘', { left: 0.8, right: 0.7 }],
    ['위아래가 뒤집힘', { top: 0.32, bottom: 0.3 }],
    ['너비가 없음', { right: 0.7 }],
    ['높이가 없음', { bottom: 0.3 }],
    ['숫자가 아님', { left: Number.NaN }],
  ])('%s이면 뺀다', (_, change) => {
    expect(usableBoxes([{ ...BOX, ...change }, OTHER_BOX])).toEqual([OTHER_BOX]);
  });

  it('사진의 정책값 넓이를 넘는 자리는 잘못 찾은 것으로 보고 뺀다(등록증을 통째로 가리지 않는다)', () => {
    const { maxArea } = RESIDENT_NUMBER_MASK;
    const exact = { left: 0, top: 0, right: 1, bottom: maxArea };
    expect(usableBoxes([exact])).toEqual([exact]);
    expect(usableBoxes([{ ...exact, bottom: maxArea + 0.01 }])).toEqual([]);
  });
});

describe('maskRects 칠할 네모', () => {
  it('자리를 사방으로 정책값만큼 넓혀 픽셀로 바꾼다', () => {
    const { marginX, marginY } = RESIDENT_NUMBER_MASK;
    const [rect] = maskRects([BOX], { width: 1000, height: 2000 });
    expect(rect.left).toBeLessThanOrEqual((BOX.left - marginX) * 1000);
    expect(rect.top).toBeLessThanOrEqual((BOX.top - marginY) * 2000);
    expect(rect.left + rect.width).toBeGreaterThanOrEqual((BOX.right + marginX) * 1000 - 0.001);
    expect(rect.top + rect.height).toBeGreaterThanOrEqual((BOX.bottom + marginY) * 2000 - 0.001);
    // 넓힌 폭보다 1픽셀 넘게 더 칠하지 않는다
    expect(rect.width).toBeLessThanOrEqual((BOX.right - BOX.left + marginX * 2) * 1000 + 2);
    expect(rect.height).toBeLessThanOrEqual((BOX.bottom - BOX.top + marginY * 2) * 2000 + 2);
  });

  it('사진 끝에서는 사진 안까지만 칠하고, 자리마다 하나씩 만든다', () => {
    const corners = [
      { left: 0, top: 0, right: 0.1, bottom: 0.01 },
      { left: 0.9, top: 0.99, right: 1, bottom: 1 },
    ];
    const [first, last] = maskRects(corners, { width: 800, height: 600 });
    expect(first).toMatchObject({ left: 0, top: 0 });
    expect(last.left + last.width).toBe(800);
    expect(last.top + last.height).toBe(600);
  });
});

describe('RESIDENT_NUMBER_INSTRUCTION 확인 지시문', () => {
  it('번호를 답에 적지 말라고 하고, 법인등록번호는 아니라고 하고, 답 모양에는 번호 칸이 없다', () => {
    expect(RESIDENT_NUMBER_INSTRUCTION).toContain('숫자는 답 어디에도 적지 마세요');
    expect(RESIDENT_NUMBER_INSTRUCTION).toContain('법인등록번호는 주민등록번호가 아니에요');
    expect(Object.keys(residentNumberAnswerSchema.shape)).toEqual([
      'residentNumberVisible',
      'residentNumberBoxes',
    ]);
  });
});

describe('maskResidentNumber 가리고 확인하기', () => {
  type Reply = Awaited<ReturnType<ReadFilesWithAi<ResidentNumberAnswer>>>;
  const original: AiFile = { bytes: new Uint8Array([0]), mediaType: 'image/jpeg' };
  const painted = (n: number): AiFile => ({ bytes: new Uint8Array([n]), mediaType: 'image/jpeg' });
  const hidden: Reply = ok({
    value: { residentNumberVisible: false, residentNumberBoxes: [] },
    model: 'm',
  });
  const visible = (...boxes: ResidentNumberBox[]): Reply =>
    ok({ value: { residentNumberVisible: true, residentNumberBoxes: boxes }, model: 'm' });
  const down: Reply = fail('AI_UNAVAILABLE', '지금은 AI로 읽을 수 없어요');

  /** 정해 둔 답을 차례로 돌려준다. 남은 답이 없는데 부르면 실패한다 */
  function reader(...replies: Reply[]) {
    return vi.fn<ReadFilesWithAi<ResidentNumberAnswer>>(async () => {
      const reply = replies.shift();
      if (!reply) throw new Error('부르지 않아야 하는 읽기를 불렀어요');
      return reply;
    });
  }
  function deps(check: ReturnType<typeof reader>, recheck: ReturnType<typeof reader> | null) {
    let count = 0;
    return { check, recheck, paint: vi.fn(async () => painted(++count)) };
  }
  const run = (d: ReturnType<typeof deps>, found: ResidentNumberBox[] = [BOX]) =>
    maskResidentNumber(d, { ownerId: 'owner-1', file: original, found });

  it('찾은 자리를 칠하고 첫 모델로 확인해서 안 보이면 끝낸다', async () => {
    const recheck = reader();
    const d = deps(reader(hidden), recheck);
    expect(await run(d)).toEqual({ kind: 'masked', file: painted(1) });
    expect(d.paint).toHaveBeenCalledExactlyOnceWith(original, [BOX]);
    expect(d.check).toHaveBeenCalledExactlyOnceWith({
      purpose: 'business_doc',
      ownerId: 'owner-1',
      files: [painted(1)],
      instruction: RESIDENT_NUMBER_INSTRUCTION,
      schema: residentNumberAnswerSchema,
    });
    expect(recheck).not.toHaveBeenCalled();
  });

  it('아직 보이면 2차 모델이 원본에서 자리를 다시 찾아 원본에 칠하고, 2차 모델로 확인한다', async () => {
    const recheck = reader(visible(OTHER_BOX), hidden);
    const d = deps(reader(visible(BOX)), recheck);
    expect(await run(d)).toEqual({ kind: 'masked', file: painted(2) });
    expect(d.check).toHaveBeenCalledTimes(1);
    expect(recheck.mock.calls.map(([input]) => input.files)).toEqual([[original], [painted(2)]]);
    expect(d.paint).toHaveBeenLastCalledWith(original, [OTHER_BOX]);
  });

  it('쓸 수 있는 자리가 없으면 칠하지 않고 바로 2차 모델에게 묻는다', async () => {
    const check = reader();
    const d = deps(check, reader(visible(OTHER_BOX), hidden));
    expect(await run(d, [{ left: 900, top: 10, right: 950, bottom: 20 }])).toEqual({
      kind: 'masked',
      file: painted(1),
    });
    expect(check).not.toHaveBeenCalled();
    expect(d.paint).toHaveBeenCalledExactlyOnceWith(original, [OTHER_BOX]);
  });

  it.each<[string, Reply[], boolean]>([
    [
      '2차로 가려도 보이면 가리지 못한 것이고 다시 해도 같다',
      [visible(OTHER_BOX), visible(OTHER_BOX)],
      false,
    ],
    ['2차 모델이 자리를 찾지 못하면 가리지 못한 것이고 다시 해도 같다', [visible()], false],
    ['2차 모델을 부르지 못하면 가리지 못한 것이고 나중에 다시 할 수 있다', [down], true],
  ])('%s', async (_, replies, retryable) => {
    const d = deps(reader(visible(BOX)), reader(...replies));
    expect(await run(d)).toEqual({ kind: 'failed', retryable });
  });

  it('2차 모델이 없으면(운영이 아님) 첫 모델로 가리지 못했을 때 바로 실패다', async () => {
    const failed = { kind: 'failed', retryable: false };
    expect(await run(deps(reader(visible(BOX)), null))).toEqual(failed);
    expect(await run(deps(reader(), null), [])).toEqual(failed);
  });

  it('가렸는데 확인을 부르지 못하면 가린 사진을 주고 확인하지 못했다고 한다', async () => {
    const first = deps(reader(down), reader());
    expect(await run(first)).toEqual({ kind: 'unchecked', file: painted(1) });
    const second = deps(reader(visible(BOX)), reader(visible(OTHER_BOX), down));
    expect(await run(second)).toEqual({ kind: 'unchecked', file: painted(2) });
  });

  it('확인한 답의 모양이 다르면 확인하지 못한 것이다', async () => {
    const odd = ok({ value: { residentNumberVisible: 'no' }, model: 'm' }) as unknown as Reply;
    expect(await run(deps(reader(odd), reader()))).toEqual({ kind: 'unchecked', file: painted(1) });
  });

  it('두 모델의 답이 엇갈리면(2차 모델은 원본에 없다고 함) 가리지 못한 것이고 다시 해도 같다(12/22)', async () => {
    const failed = { kind: 'failed', retryable: false };
    // 첫 모델이 자리를 못 찾았을 때
    const notFound = deps(reader(), reader(hidden));
    expect(await run(notFound, [])).toEqual(failed);
    expect(notFound.paint).not.toHaveBeenCalled();
    // 첫 모델이 찾은 자리를 칠했는데도 아직 보인다고 할 때
    expect(await run(deps(reader(visible(BOX)), reader(hidden)))).toEqual(failed);
    // 2차 모델이 없다면서 자리를 적어도 그 자리를 칠하지 않는다
    const odd = ok({
      value: { residentNumberVisible: false, residentNumberBoxes: [OTHER_BOX] },
      model: 'm',
    });
    const withBox = deps(reader(), reader(odd));
    expect(await run(withBox, [])).toEqual(failed);
    expect(withBox.paint).not.toHaveBeenCalled();
  });
});

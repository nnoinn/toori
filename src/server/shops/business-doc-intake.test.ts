// 심사 없이 저장되는 새 등록증 가리기(A-115). 진짜 AI와 저장소는 쓰지 않고 가짜를 넘긴다.

import { describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { AiFile } from '@/server/ai/read-files';

import {
  applicationDocWait,
  DOC_INTAKE_ERRORS,
  type DocIntakeDeps,
  intakeNewBusinessDoc,
  maskNewBusinessDoc,
  scanBusinessDoc,
} from './business-doc-intake';
import type { ResidentNumberAnswer } from './resident-number';

vi.mock('server-only', () => ({}));

const PATH = 'shops/shop-1/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf';
const input = { ownerId: 'owner-1', path: PATH };

const file = (name: string, mediaType: AiFile['mediaType'] = 'image/jpeg'): AiFile => ({
  bytes: new TextEncoder().encode(name),
  mediaType,
});
const hidden: ResidentNumberAnswer = { residentNumberVisible: false, residentNumberBoxes: [] };
const shown: ResidentNumberAnswer = {
  residentNumberVisible: true,
  residentNumberBoxes: [{ left: 0.5, top: 0.4, right: 0.7, bottom: 0.44 }],
};

function deps(overrides: Partial<DocIntakeDeps> = {}) {
  const base = {
    aiAvailable: () => true,
    production: true,
    download: vi.fn(async () => file('original', 'application/pdf')),
    prepare: vi.fn(async (f: AiFile) => ({ file: f, morePages: false })),
    look: vi.fn(async () => ok({ value: hidden, model: 'haiku' })),
    mask: {
      check: vi.fn(async () => ok({ value: hidden, model: 'haiku' })),
      recheck: null,
      paint: vi.fn(async () => file('painted')),
    },
    storage: {
      upload: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    },
  } satisfies DocIntakeDeps;
  return { ...base, ...overrides } as typeof base & DocIntakeDeps;
}

describe('scanBusinessDoc 등록증 훑기(정기 작업도 쓴다)', () => {
  const seen = () => vi.fn(async () => ok({ value: shown, model: 'haiku' }));

  it('가렸으면 새 사진을 올리고 그 경로를 준다. 원본은 지우지 않는다(샵을 바꾼 뒤 부른 쪽이 지운다)', async () => {
    const d = deps({ look: seen() });
    const scan = await scanBusinessDoc(input, d);
    if (scan.kind !== 'checked') throw new Error('가려져야 한다');
    expect(scan.path).toMatch(/^shops\/shop-1\/[0-9a-f-]{36}\.jpg$/);
    expect(d.storage.upload).toHaveBeenCalledWith(scan.path, file('painted'));
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('다시 해도 가리지 못하는 파일도 여기서 지우지 않는다', async () => {
    const d = deps({ look: seen(), mask: { check: seen(), recheck: null, paint: vi.fn() } });
    d.mask.paint.mockResolvedValue(file('painted'));
    expect(await scanBusinessDoc(input, d)).toEqual({ kind: 'not_masked' });
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('파일을 받지 못한 것(나중에 될 수 있음)과 열 수 없는 파일(다시 해도 같음)을 나눈다', async () => {
    const notDownloaded = deps({ download: vi.fn(async () => null) });
    expect(await scanBusinessDoc(input, notDownloaded)).toEqual({ kind: 'not_downloaded' });
    const unreadable = deps({ prepare: vi.fn(async () => null) });
    expect(await scanBusinessDoc(input, unreadable)).toEqual({ kind: 'unreadable' });
  });
});

describe('maskNewBusinessDoc 새 등록증 가리기', () => {
  it('뒷자리가 안 보이면 받은 경로 그대로 저장하고 파일은 건드리지 않는다', async () => {
    const d = deps();
    expect(await maskNewBusinessDoc(input, d)).toEqual(ok({ path: PATH }));
    expect(d.look).toHaveBeenCalledOnce();
    expect(d.storage.upload).not.toHaveBeenCalled();
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('뒷자리가 보이면 가린 사진을 같은 폴더에 올리고 새 경로를 돌려주고 원본을 지운다', async () => {
    const d = deps({ look: vi.fn(async () => ok({ value: shown, model: 'haiku' })) });
    const result = await maskNewBusinessDoc(input, d);
    if (!result.ok) throw new Error('가려져야 한다');
    expect(result.data.path).toMatch(/^shops\/shop-1\/[0-9a-f-]{36}\.jpg$/);
    expect(result.data.path).not.toBe(PATH);
    expect(d.storage.upload).toHaveBeenCalledWith(result.data.path, file('painted'));
    expect(d.storage.remove).toHaveBeenCalledWith(PATH);
  });

  it('가린 뒤 AI로 다시 확인하지 못해도(unchecked) 칠한 사진은 저장한다', async () => {
    const d = deps({
      look: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
      mask: {
        check: vi.fn(async () => fail('AI_UNAVAILABLE', '지금은 AI로 읽을 수 없어요')),
        recheck: null,
        paint: vi.fn(async () => file('painted')),
      },
    });
    const result = await maskNewBusinessDoc(input, d);
    expect(result.ok).toBe(true);
    expect(d.storage.upload).toHaveBeenCalledOnce();
  });

  it('가리지 못하면 저장을 막고 받은 파일을 바로 지우고, 다시 발급하는 방법을 알려 준다', async () => {
    const d = deps({
      look: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
      // 칠한 뒤에도 보이고, 2차 모델이 없어 더 시도하지 못한다
      mask: {
        check: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
        recheck: null,
        paint: vi.fn(async () => file('painted')),
      },
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_NOT_MASKED', '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.'),
    );
    expect(d.storage.upload).not.toHaveBeenCalled();
    expect(d.storage.remove).toHaveBeenCalledExactlyOnceWith(PATH);
  });

  it('받은 파일을 지우지 못해도 저장은 막고 같은 안내를 한다', async () => {
    const d = deps({
      look: vi.fn(async () =>
        ok({ value: { residentNumberVisible: true, residentNumberBoxes: [] }, model: 'haiku' }),
      ),
      storage: { upload: vi.fn(async () => true), remove: vi.fn(async () => false) },
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_NOT_MASKED', DOC_INTAKE_ERRORS.DOC_NOT_MASKED),
    );
  });

  it('2차 모델을 부르지 못해 가리지 못했으면 나중에 다시 할 수 있으니 파일을 지우지 않는다', async () => {
    const d = deps({
      look: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
      mask: {
        check: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
        recheck: vi.fn(async () => fail('AI_UNAVAILABLE', '지금은 AI로 읽을 수 없어요')),
        paint: vi.fn(async () => file('painted')),
      },
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_CHECK_UNAVAILABLE', DOC_INTAKE_ERRORS.DOC_CHECK_UNAVAILABLE),
    );
    expect(d.storage.upload).not.toHaveBeenCalled();
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('가린 사진을 올리지 못하면 저장을 막고 원본을 지우지 않는다', async () => {
    const d = deps({
      look: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
      storage: { upload: vi.fn(async () => false), remove: vi.fn(async () => true) },
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_CHECK_UNAVAILABLE', DOC_INTAKE_ERRORS.DOC_CHECK_UNAVAILABLE),
    );
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('가리다가 뜻밖의 오류가 나면 저장을 막되, 파일을 지우거나 다시 발급하라고 하지 않는다', async () => {
    const d = deps({
      look: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
      mask: {
        check: vi.fn(),
        recheck: null,
        paint: vi.fn(async () => {
          throw new Error('sharp');
        }),
      },
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_CHECK_UNAVAILABLE', DOC_INTAKE_ERRORS.DOC_CHECK_UNAVAILABLE),
    );
    expect(d.storage.upload).not.toHaveBeenCalled();
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('한도에 걸리면 저장을 막고 파일은 둔다(한도 문구)', async () => {
    const d = deps({ look: vi.fn(async () => fail('AI_LIMIT', 'AI 읽기 한도를 넘었어요')) });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_CHECK_LIMIT', DOC_INTAKE_ERRORS.DOC_CHECK_LIMIT),
    );
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('AI를 부르지 못하면 저장을 막는다(일시 오류 문구)', async () => {
    const d = deps({
      look: vi.fn(async () => fail('AI_UNAVAILABLE', '지금은 AI로 읽을 수 없어요')),
    });
    expect(await maskNewBusinessDoc(input, d)).toEqual(
      fail('DOC_CHECK_UNAVAILABLE', DOC_INTAKE_ERRORS.DOC_CHECK_UNAVAILABLE),
    );
    expect(d.storage.upload).not.toHaveBeenCalled();
  });

  it('파일을 받지 못하거나 열 수 없으면 저장을 막는다', async () => {
    const unreadable = fail('DOC_UNREADABLE', DOC_INTAKE_ERRORS.DOC_UNREADABLE);
    expect(await maskNewBusinessDoc(input, deps({ download: vi.fn(async () => null) }))).toEqual(
      unreadable,
    );
    expect(await maskNewBusinessDoc(input, deps({ prepare: vi.fn(async () => null) }))).toEqual(
      unreadable,
    );
  });

  it('PDF가 두 장 이상이면 AI가 보지 않은 뒷장을 버리고 첫 장 사진만 보관한다', async () => {
    const first = file('first-page');
    const d = deps({ prepare: vi.fn(async () => ({ file: first, morePages: true })) });
    const result = await maskNewBusinessDoc(input, d);
    if (!result.ok) throw new Error('첫 장으로 바뀌어야 한다');
    expect(result.data.path).toMatch(/\.jpg$/);
    expect(d.storage.upload).toHaveBeenCalledWith(result.data.path, first);
    expect(d.storage.remove).toHaveBeenCalledWith(PATH);
  });

  describe('AI 키가 없을 때', () => {
    it('운영이면 저장을 막는다', async () => {
      const d = deps({ aiAvailable: () => false, production: true });
      expect((await maskNewBusinessDoc(input, d)).ok).toBe(false);
      expect(d.download).not.toHaveBeenCalled();
    });

    it('개발·미리보기·테스트면 훑지 않고 그대로 저장한다', async () => {
      const d = deps({ aiAvailable: () => false, production: false });
      expect(await maskNewBusinessDoc(input, d)).toEqual(ok({ path: PATH }));
      expect(d.download).not.toHaveBeenCalled();
      expect(d.look).not.toHaveBeenCalled();
    });
  });
});

describe("intakeNewBusinessDoc 못 가리면 '가리기 대기'로 받기 (AIREVIEW-12)", () => {
  const seeing = (over: Partial<DocIntakeDeps> = {}) =>
    deps({ look: vi.fn(async () => ok({ value: shown, model: 'haiku' })), ...over });
  const aiFail = (code: string) => vi.fn(async () => fail(code, '실패')) as never;

  it('안 보이면 받은 경로, 가렸으면 새 경로로 바로 저장하게 한다', async () => {
    expect(await intakeNewBusinessDoc(input, deps())).toEqual(ok({ path: PATH, wait: null }));
    const masked = await intakeNewBusinessDoc(input, seeing());
    if (!masked.ok) throw new Error('가려져야 한다');
    expect(masked.data.wait).toBeNull();
    expect(masked.data.path).not.toBe(PATH);
  });

  it.each<[string, string, () => ReturnType<typeof deps>]>([
    ['AI 한도에 걸리면', 'ai_limit', () => deps({ look: aiFail('AI_LIMIT') })],
    ['AI 오류면', 'ai_unavailable', () => deps({ look: aiFail('AI_UNAVAILABLE') })],
    ['운영에서 AI 키가 없으면', 'ai_unavailable', () => deps({ aiAvailable: () => false })],
    [
      '가린 사진을 올리지 못하면',
      'ai_unavailable',
      () =>
        seeing({ storage: { upload: vi.fn(async () => false), remove: vi.fn(async () => true) } }),
    ],
    [
      '2차 모델을 부르지 못하면',
      'ai_unavailable',
      () =>
        seeing({
          mask: {
            check: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
            recheck: aiFail('AI_UNAVAILABLE'),
            paint: vi.fn(async () => file('painted')),
          },
        }),
    ],
  ])('%s 막지 않고 원본 경로와 이유를 준다. 파일은 지우지 않는다', async (_, wait, make) => {
    const d = make();
    expect(await intakeNewBusinessDoc(input, d)).toEqual(ok({ path: PATH, wait }));
    expect(d.storage.remove).not.toHaveBeenCalled();
  });

  it('다시 해도 가리지 못할 파일과 열 수 없는 파일은 대기로 받지 않고 막는다', async () => {
    const notMasked = seeing({
      mask: {
        check: vi.fn(async () => ok({ value: shown, model: 'haiku' })),
        recheck: null,
        paint: vi.fn(async () => file('painted')),
      },
    });
    expect(await intakeNewBusinessDoc(input, notMasked)).toEqual(
      fail('DOC_NOT_MASKED', DOC_INTAKE_ERRORS.DOC_NOT_MASKED),
    );
    expect(notMasked.storage.remove).toHaveBeenCalledExactlyOnceWith(PATH);
    expect(await intakeNewBusinessDoc(input, deps({ download: vi.fn(async () => null) }))).toEqual(
      fail('DOC_UNREADABLE', DOC_INTAKE_ERRORS.DOC_UNREADABLE),
    );
  });

  it('두 모델의 답이 엇갈리면 원본을 저장하거나 대기로 받지 않고, 지운 뒤 다시 발급하라고 안내한다(12/22)', async () => {
    const d = deps({
      look: vi.fn(async () =>
        ok({ value: { residentNumberVisible: true, residentNumberBoxes: [] }, model: 'haiku' }),
      ),
      mask: {
        check: vi.fn(async () => ok({ value: hidden, model: 'haiku' })),
        recheck: vi.fn(async () => ok({ value: hidden, model: 'sonnet' })),
        paint: vi.fn(async () => file('painted')),
      },
    });
    expect(await intakeNewBusinessDoc(input, d)).toEqual(
      fail('DOC_NOT_MASKED', DOC_INTAKE_ERRORS.DOC_NOT_MASKED),
    );
    expect(d.storage.upload).not.toHaveBeenCalled();
    expect(d.storage.remove).toHaveBeenCalledExactlyOnceWith(PATH);
  });

  it('AI 키가 없는 개발·미리보기에서는 훑지 않고 바로 저장하게 한다', async () => {
    const d = deps({ aiAvailable: () => false, production: false });
    expect(await intakeNewBusinessDoc(input, d)).toEqual(ok({ path: PATH, wait: null }));
    expect(d.download).not.toHaveBeenCalled();
  });
});

describe('applicationDocWait 입점 신청의 등록증', () => {
  it('AI 심사가 가릴 때까지 기다린다. AI 키가 없는 개발·미리보기만 기다리지 않는다', () => {
    const wait = (ai: boolean, production: boolean) =>
      applicationDocWait({ aiAvailable: () => ai, production });
    expect(wait(true, true)).toBe('reviewing');
    expect(wait(true, false)).toBe('reviewing');
    expect(wait(false, true)).toBe('reviewing');
    expect(wait(false, false)).toBeNull();
  });
});

// 심사 없이 저장되는 새 등록증 가리기(A-115). 진짜 AI와 저장소는 쓰지 않고 가짜를 넘긴다.

import { describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { AiFile } from '@/server/ai/read-files';

import { DOC_INTAKE_ERRORS, type DocIntakeDeps, maskNewBusinessDoc } from './business-doc-intake';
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
      fail(
        'DOC_NOT_MASKED',
        "[홈택스]에서 [사업자등록증명]을 주민등록번호 공개여부를 '비공개'로 다시 발급해서 올려 주세요.",
      ),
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

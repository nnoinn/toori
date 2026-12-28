// 등록증 한 장을 읽고 뒷자리를 가리고 다시 읽는 차례(A-115). 진짜 AI와 사진 도구는 쓰지 않고 가짜를 넘긴다.

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ShopReviewReadValues } from '@/db/schema/shops';
import { fail, ok } from '@/lib/result';
import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';

import type { AppliedBusinessInfo, BusinessDocAnswer } from './business-doc-ai';
import {
  type BusinessDocReviewDeps,
  type PreparedDoc,
  reviewBusinessDoc,
} from './business-doc-review';
import type { ResidentNumberAnswer } from './resident-number';

const picture = (name: string): AiFile => ({
  bytes: new TextEncoder().encode(name),
  mediaType: 'image/jpeg',
});
const uploaded: AiFile = { bytes: new Uint8Array([1]), mediaType: 'application/pdf' };
const prepared = picture('첫 장');
const painted = picture('가린 사진');

const applied: AppliedBusinessInfo = {
  businessRegistrationNumber: '123-45-67890',
  businessName: '샘플 헤어',
  representativeName: '김샘플',
  openedOn: '2021-03-15',
  roadAddress: '경기 안산시 단원구 고잔로 12',
  jibunAddress: null,
  category: 'hair',
};
const matching: ShopReviewReadValues = {
  businessRegistrationNumber: '123-45-67890',
  businessName: '샘플 헤어',
  representativeName: '김샘플',
  openedOn: '2021-03-15',
  address: '경기도 안산시 단원구 고잔로 12, 2층 201호 (고잔동)',
  businessType: '서비스업',
  businessItem: '일반미용업',
};
const BOX = { left: 0.7, top: 0.3, right: 0.8, bottom: 0.32 };
const SEEN = { residentNumberVisible: true, residentNumberBoxes: [BOX] };

type DocReader = ReadFilesWithAi<BusinessDocAnswer>;
const reader = (result: Awaited<ReturnType<DocReader>>) => vi.fn<DocReader>(async () => result);
const answer = (model: string, change: Partial<BusinessDocAnswer>) =>
  reader(
    ok({
      value: {
        isBusinessRegistration: true,
        ...matching,
        residentNumberVisible: false,
        residentNumberBoxes: [],
        ...change,
      },
      model,
    }),
  );
const haiku = (change: Partial<BusinessDocAnswer> = {}) => answer('claude-haiku-5-5', change);
const sonnet = (change: Partial<BusinessDocAnswer> = {}) => answer('claude-sonnet-5-5', change);
const look = (visible: boolean) =>
  vi.fn<ReadFilesWithAi<ResidentNumberAnswer>>(async () =>
    ok({
      value: { residentNumberVisible: visible, residentNumberBoxes: visible ? [BOX] : [] },
      model: 'm',
    }),
  );

function deps(change: Partial<BusinessDocReviewDeps> = {}) {
  return {
    readFiles: haiku(),
    recheck: null,
    prepare: vi.fn(async (): Promise<PreparedDoc | null> => ({ file: prepared, morePages: false })),
    mask: { check: look(false), recheck: null, paint: vi.fn(async () => painted) },
    ...change,
  } satisfies BusinessDocReviewDeps;
}
const review = (d: BusinessDocReviewDeps) =>
  reviewBusinessDoc(d, { ownerId: 'owner-1', file: uploaded, applied });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('2차 확인 (12/15 nnoinn, #857)', () => {
  it('첫 결과가 모두 맞으면 다시 읽지 않는다', async () => {
    const recheck = sonnet();
    const { read } = await review(deps({ recheck }));
    expect(read).toMatchObject({ ok: true, model: 'claude-haiku-5-5' });
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each<[string, ReturnType<typeof reader>]>([
    ['칸이 다르면', haiku({ openedOn: '2021-03-16' })],
    ['칸을 읽지 못했으면', haiku({ businessRegistrationNumber: null })],
    ['업종이 아니면', haiku({ businessItem: '한식' })],
    ['업종 확인이 필요하면', haiku({ businessItem: '피부미용업' })],
    ['등록증이 아니라고 했으면', haiku({ isBusinessRegistration: false })],
    ['읽지 못했으면(AI_UNREADABLE)', reader(fail('AI_UNREADABLE', '읽지 못했어요'))],
  ])('%s 같은 사진을 한 번 더 읽고 그 결과로 판단한다', async (_, readFiles) => {
    const recheck = sonnet();
    const { read } = await review(deps({ readFiles, recheck }));
    expect(readFiles).toHaveBeenCalledTimes(1);
    expect(recheck).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ purpose: 'business_doc', ownerId: 'owner-1', files: [prepared] }),
    );
    expect(read).toMatchObject({ ok: true, model: 'claude-sonnet-5-5', readValues: matching });
  });

  it('두 번째도 걸리면 두 번째 결과의 걸린 이유로 남긴다', async () => {
    const recheck = sonnet({ representativeName: '박샘플' });
    const second = await review(deps({ readFiles: haiku({ openedOn: null }), recheck }));
    expect(second.read).toMatchObject({
      ok: true,
      model: 'claude-sonnet-5-5',
      readValues: { ...matching, representativeName: '박샘플' },
    });
    expect(recheck).toHaveBeenCalledTimes(1);

    const unreadable = await review(
      deps({
        readFiles: haiku({ openedOn: null }),
        recheck: reader(fail('AI_UNREADABLE', '읽지 못했어요')),
      }),
    );
    expect(unreadable.read).toEqual({ ok: false, issue: { code: 'doc_unreadable' } });
  });

  it.each([
    ['AI_LIMIT', 'ai_limit'],
    ['AI_UNAVAILABLE', 'ai_failed'],
  ])('첫 읽기가 %s면 다시 읽지 않고 %s로 둔다', async (error, code) => {
    const recheck = sonnet();
    const { read } = await review(deps({ readFiles: reader(fail(error, '실패')), recheck }));
    expect(read).toEqual({ ok: false, issue: { code } });
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each(['AI_LIMIT', 'AI_UNAVAILABLE'])(
    '두 번째를 부르지 못하면(%s) 첫 결과를 쓴다. 걸린 칸이 남아 운영자 확인이다',
    async (error) => {
      const { read } = await review(
        deps({
          readFiles: haiku({ openedOn: '2021-03-16' }),
          recheck: reader(fail(error, '실패')),
        }),
      );
      expect(read).toMatchObject({
        ok: true,
        model: 'claude-haiku-5-5',
        readValues: { ...matching, openedOn: '2021-03-16' },
      });
    },
  );

  it('2차 모델이 없으면(운영이 아님) 걸려도 첫 결과 그대로다', async () => {
    const readFiles = haiku({ openedOn: '2021-03-16' });
    const { read } = await review(deps({ readFiles }));
    expect(read).toMatchObject({ ok: true, model: 'claude-haiku-5-5' });
    expect(readFiles).toHaveBeenCalledTimes(1);
  });
});

describe('주민등록번호 뒷자리 (12/16 nnoinn, #723)', () => {
  it('보이지 않으면 칠하지 않고 바꿀 사진도 없다. 받은 파일이 아니라 준비한 사진을 읽는다', async () => {
    const d = deps();
    expect(await review(d)).toMatchObject({ residentNumber: 'none', replacement: null });
    expect(d.prepare).toHaveBeenCalledExactlyOnceWith(uploaded);
    expect(d.readFiles).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ files: [prepared] }),
    );
    expect(d.mask.paint).not.toHaveBeenCalled();
  });

  it('보이면 AI가 읽은 사진에 칠하고, 가린 사진을 바꿀 사진으로 준다', async () => {
    const d = deps({ readFiles: haiku(SEEN) });
    expect(await review(d)).toMatchObject({
      read: { ok: true, readValues: matching },
      residentNumber: 'masked',
      replacement: painted,
    });
    expect(d.mask.paint).toHaveBeenCalledExactlyOnceWith(prepared, [BOX]);
  });

  it('등록증이 아닌 문서라도 보이면 가린다', async () => {
    const d = deps({ readFiles: haiku({ ...SEEN, isBusinessRegistration: false }) });
    expect(await review(d)).toMatchObject({ residentNumber: 'masked', replacement: painted });
  });

  it('가린 뒤 2차 확인에는 원본이 아니라 가린 사진을 보낸다', async () => {
    const recheck = sonnet();
    const d = deps({ readFiles: haiku({ ...SEEN, openedOn: '2021-03-16' }), recheck });
    expect(await review(d)).toMatchObject({
      read: { model: 'claude-sonnet-5-5' },
      residentNumber: 'masked',
      replacement: painted,
    });
    expect(recheck).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ files: [painted] }));
    expect(d.mask.paint).toHaveBeenCalledTimes(1);
  });

  it('첫 모델이 놓친 것을 2차 모델이 찾으면 그때 가린다', async () => {
    const readFiles = reader(fail('AI_UNREADABLE', '읽지 못했어요'));
    const d = deps({ readFiles, recheck: sonnet(SEEN) });
    expect(await review(d)).toMatchObject({ residentNumber: 'masked', replacement: painted });
    expect(d.mask.paint).toHaveBeenCalledExactlyOnceWith(prepared, [BOX]);
  });

  it('가리지 못하면 원본을 더 보내지 않고 바꿀 사진도 없다', async () => {
    const recheck = sonnet();
    const d = deps({ readFiles: haiku({ ...SEEN, openedOn: null }), recheck });
    d.mask.check = look(true);
    expect(await review(d)).toMatchObject({
      read: { model: 'claude-haiku-5-5' },
      residentNumber: 'failed',
      replacement: null,
    });
    expect(recheck).not.toHaveBeenCalled();
  });

  it('사진으로 바꾸지 못한 파일은 받은 그대로 읽고, 뒷자리가 보이면 가리지 못한 것이다', async () => {
    const d = deps({ readFiles: haiku(SEEN), prepare: vi.fn(async () => null) });
    expect(await review(d)).toMatchObject({ residentNumber: 'failed', replacement: null });
    expect(d.readFiles).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ files: [uploaded] }),
    );
    const clean = deps({ prepare: vi.fn(async () => null) });
    expect(await review(clean)).toMatchObject({ residentNumber: 'none', replacement: null });
  });

  it('칠하다가 오류가 나면 던지지 않고 가리지 못한 것으로 둔다. 기록에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = deps({ readFiles: haiku(SEEN) });
    d.mask.paint = vi.fn(async () => {
      throw new TypeError('비밀 내용');
    });
    expect(await review(d)).toMatchObject({ residentNumber: 'failed', replacement: null });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      '[ai-review] 주민등록번호 가리기 실패',
      'TypeError',
    );
  });

  it('결론이 나면 기다릴 이유가 없고, 뒷자리를 확인하지 못했으면 그 이유를 준다(AIREVIEW-12)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const wait = async (change: Partial<BusinessDocReviewDeps>) =>
      (await review(deps(change))).wait;
    const seen = haiku(SEEN);
    const aiError = (code: string) => reader(fail(code, '실패') as never);
    // 결론이 남: 안 보임, 가림, 다시 해도 가리지 못함, 첫 모델은 못 읽었지만 2차 모델이 읽음
    expect(await wait({})).toBeNull();
    expect(await wait({ readFiles: seen })).toBeNull();
    const stillSeen = { check: look(true), recheck: null, paint: vi.fn(async () => painted) };
    expect(await wait({ readFiles: seen, mask: stillSeen })).toBeNull();
    expect(await wait({ readFiles: aiError('AI_UNREADABLE'), recheck: sonnet() })).toBeNull();
    // 첫 모델이 안 보인다고 답했으면, 2차 모델이 글자를 못 읽어도 답을 받은 것이다
    expect(
      await wait({
        readFiles: haiku({ businessName: '다른 상호' }),
        recheck: aiError('AI_UNREADABLE'),
      }),
    ).toBeNull();
    // 확인하지 못함
    expect(await wait({ readFiles: aiError('AI_LIMIT') })).toBe('ai_limit');
    expect(await wait({ readFiles: aiError('AI_UNAVAILABLE') })).toBe('ai_unavailable');
    expect(await wait({ readFiles: aiError('AI_UNREADABLE') })).toBe('ai_unavailable');
    // 보이는데 2차 모델을 부르지 못하거나 칠하다가 오류가 남
    const noRecheck = {
      ...stillSeen,
      recheck: vi.fn(async () => fail('AI_UNAVAILABLE', '실패')) as never,
    };
    expect(await wait({ readFiles: seen, mask: noRecheck })).toBe('ai_unavailable');
    const broken = {
      check: look(false),
      recheck: null,
      paint: vi.fn(async () => Promise.reject(new Error('오류'))),
    };
    expect(await wait({ readFiles: seen, mask: broken })).toBe('ai_unavailable');
  });

  it('뒷자리가 보이는지 두 모델의 답이 엇갈리면 가리지 못한 것으로 보고, 기다리지 않는다(12/22)', async () => {
    const readFiles = haiku({ residentNumberVisible: true, residentNumberBoxes: [] });
    const d = deps({ readFiles });
    expect(await review({ ...d, mask: { ...d.mask, recheck: look(false) } })).toMatchObject({
      residentNumber: 'failed',
      replacement: null,
      wait: null,
    });
  });

  it('두 장이 넘는 PDF는 뒷장을 읽지 않았으니, 등록증으로 읽힌 첫 장만 보관한다', async () => {
    const prepare = vi.fn(async () => ({ file: prepared, morePages: true }));
    expect(await review(deps({ prepare }))).toMatchObject({
      residentNumber: 'none',
      replacement: prepared,
    });
    const other = deps({ prepare, readFiles: haiku({ isBusinessRegistration: false }) });
    expect((await review(other)).replacement).toBeNull();
    const down = deps({ prepare, readFiles: reader(fail('AI_UNAVAILABLE', '실패')) });
    expect((await review(down)).replacement).toBeNull();
    const seen = deps({ prepare, readFiles: haiku(SEEN) });
    expect((await review(seen)).replacement).toBe(painted);
  });
});

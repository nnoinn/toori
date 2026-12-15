// AI 입점 심사(A-115)의 등록증 읽기·비교 테스트. 진짜 AI를 부르지 않고 정해 둔 답을 돌려주는 가짜 공통 함수를 쓴다.

import { describe, expect, it, vi } from 'vitest';

import type { ShopReviewReadValues } from '@/db/schema/shops';
import { fail, ok } from '@/lib/result';
import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';

import {
  type AppliedBusinessInfo,
  BUSINESS_DOC_INSTRUCTION,
  type BusinessDocAnswer,
  businessDocAnswerSchema,
  compareBusinessDoc,
  readBusinessDoc,
  readBusinessDocWithRecheck,
} from './business-doc-ai';

const file: AiFile = { bytes: new Uint8Array([1]), mediaType: 'application/pdf' };

const applied: AppliedBusinessInfo = {
  businessRegistrationNumber: '123-45-67890',
  businessName: '샘플 헤어',
  representativeName: '김샘플',
  openedOn: '2021-03-15',
  roadAddress: '경기 안산시 단원구 고잔로 12',
  jibunAddress: '경기 안산시 단원구 고잔동 512-3',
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

const compare = (values: Partial<ShopReviewReadValues>, info: Partial<AppliedBusinessInfo> = {}) =>
  compareBusinessDoc(
    { isBusinessRegistration: true, readValues: { ...matching, ...values } },
    { ...applied, ...info },
  );

describe('readBusinessDoc 등록증 읽기', () => {
  const answer: BusinessDocAnswer = {
    isBusinessRegistration: true,
    ...matching,
    businessName: '  샘플 헤어 ',
    businessItem: '',
  };

  it('등록증 하나를 등록증 지시문·답 모양으로 공통 함수에 넘기고, 읽은 값을 다듬어 모델과 함께 돌려준다', async () => {
    const readFiles = vi.fn<ReadFilesWithAi<BusinessDocAnswer>>(async () =>
      ok({ value: answer, model: 'claude-haiku-5-5' }),
    );
    expect(await readBusinessDoc(readFiles, { ownerId: 'owner-1', file })).toEqual({
      ok: true,
      isBusinessRegistration: true,
      readValues: { ...matching, businessName: '샘플 헤어', businessItem: null },
      model: 'claude-haiku-5-5',
    });
    expect(readFiles).toHaveBeenCalledWith({
      purpose: 'business_doc',
      ownerId: 'owner-1',
      files: [file],
      instruction: BUSINESS_DOC_INSTRUCTION,
      schema: businessDocAnswerSchema,
    });
  });

  it("업태·종목 앞에 붙은 칸 이름('업태 ', '종목:')은 떼고, 떼고 나서 비면 null", async () => {
    const labeled: BusinessDocAnswer = {
      ...answer,
      businessType: '업태 서비스업, 도매 및 소매업',
      businessItem: '종목: ',
    };
    const readFiles = vi.fn<ReadFilesWithAi<BusinessDocAnswer>>(async () =>
      ok({ value: labeled, model: 'claude-haiku-5-5' }),
    );
    const read = await readBusinessDoc(readFiles, { ownerId: 'owner-1', file });
    expect(read.ok && read.readValues).toMatchObject({
      businessType: '서비스업, 도매 및 소매업',
      businessItem: null,
    });
    // 칸 이름이 값 가운데에 있으면 그대로 둔다
    readFiles.mockResolvedValueOnce(
      ok({ value: { ...answer, businessItem: '네일 종목 미용업' }, model: 'claude-haiku-5-5' }),
    );
    const again = await readBusinessDoc(readFiles, { ownerId: 'owner-1', file });
    expect(again.ok && again.readValues.businessItem).toBe('네일 종목 미용업');
  });

  it('원장님이 적은 값은 지시문에 넣지 않는다(AI는 등록증만 본다)', () => {
    for (const value of Object.values(applied)) {
      if (value) expect(BUSINESS_DOC_INSTRUCTION).not.toContain(value);
    }
  });

  it('공통 함수가 실패하면 걸린 이유 하나로 바꾼다', async () => {
    const issueOf = async (code: string) => {
      const read = await readBusinessDoc(async () => fail(code, '문구'), { ownerId: 'o', file });
      return read.ok ? null : read.issue;
    };
    expect(await issueOf('AI_LIMIT')).toEqual({ code: 'ai_limit' });
    expect(await issueOf('AI_UNREADABLE')).toEqual({ code: 'doc_unreadable' });
    expect(await issueOf('AI_UNAVAILABLE')).toEqual({ code: 'ai_failed' });
    expect(await issueOf('SOMETHING_ELSE')).toEqual({ code: 'ai_failed' });
  });

  it('공통 함수가 준 값이 모양과 다르면 읽지 못한 것으로 본다', async () => {
    const read = await readBusinessDoc(
      async () => ok({ value: { isBusinessRegistration: 'yes' } as never, model: 'm' }),
      { ownerId: 'o', file },
    );
    expect(read).toEqual({ ok: false, issue: { code: 'doc_unreadable' } });
  });
});

describe('readBusinessDocWithRecheck 2차 확인 (12/15 nnoinn, #857)', () => {
  const reader = (result: Awaited<ReturnType<ReadFilesWithAi<BusinessDocAnswer>>>) =>
    vi.fn<ReadFilesWithAi<BusinessDocAnswer>>(async () => result);
  const haiku = (change: Partial<BusinessDocAnswer> = {}) =>
    reader(
      ok({
        value: { isBusinessRegistration: true, ...matching, ...change },
        model: 'claude-haiku-5-5',
      }),
    );
  const sonnet = (change: Partial<BusinessDocAnswer> = {}) =>
    reader(
      ok({
        value: { isBusinessRegistration: true, ...matching, ...change },
        model: 'claude-sonnet-5-5',
      }),
    );
  const input = { ownerId: 'owner-1', file, applied };

  it('첫 결과가 모두 맞으면 다시 읽지 않는다', async () => {
    const recheck = sonnet();
    const read = await readBusinessDocWithRecheck({ readFiles: haiku(), recheck }, input);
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
  ])('%s 같은 파일을 한 번 더 읽고 그 결과로 판단한다', async (_, readFiles) => {
    const recheck = sonnet();
    const read = await readBusinessDocWithRecheck({ readFiles, recheck }, input);
    expect(readFiles).toHaveBeenCalledTimes(1);
    expect(recheck).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ purpose: 'business_doc', ownerId: 'owner-1', files: [file] }),
    );
    expect(read).toMatchObject({ ok: true, model: 'claude-sonnet-5-5', readValues: matching });
  });

  it('두 번째도 걸리면 두 번째 결과의 걸린 이유로 남긴다', async () => {
    const recheck = sonnet({ representativeName: '박샘플' });
    const read = await readBusinessDocWithRecheck(
      { readFiles: haiku({ openedOn: null }), recheck },
      input,
    );
    expect(read).toMatchObject({
      ok: true,
      model: 'claude-sonnet-5-5',
      readValues: { ...matching, representativeName: '박샘플' },
    });
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(
      await readBusinessDocWithRecheck(
        {
          readFiles: haiku({ openedOn: null }),
          recheck: reader(fail('AI_UNREADABLE', '읽지 못했어요')),
        },
        input,
      ),
    ).toEqual({ ok: false, issue: { code: 'doc_unreadable' } });
  });

  it.each([
    ['AI_LIMIT', 'ai_limit'],
    ['AI_UNAVAILABLE', 'ai_failed'],
  ])('첫 읽기가 %s면 다시 읽지 않고 %s로 둔다', async (error, code) => {
    const recheck = sonnet();
    expect(
      await readBusinessDocWithRecheck({ readFiles: reader(fail(error, '실패')), recheck }, input),
    ).toEqual({ ok: false, issue: { code } });
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each(['AI_LIMIT', 'AI_UNAVAILABLE'])(
    '두 번째를 부르지 못하면(%s) 첫 결과를 쓴다. 걸린 칸이 남아 운영자 확인이다',
    async (error) => {
      const read = await readBusinessDocWithRecheck(
        { readFiles: haiku({ openedOn: '2021-03-16' }), recheck: reader(fail(error, '실패')) },
        input,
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
    const read = await readBusinessDocWithRecheck({ readFiles, recheck: null }, input);
    expect(read).toMatchObject({ ok: true, model: 'claude-haiku-5-5' });
    expect(readFiles).toHaveBeenCalledTimes(1);
  });
});

describe('compareBusinessDoc 원장님이 적은 값과 비교', () => {
  it('모두 맞으면 걸린 이유가 없다', () => {
    expect(compare({})).toEqual([]);
  });

  it('등록증이 아니거나 읽기 어려우면 doc_unreadable 하나만 둔다', () => {
    expect(
      compareBusinessDoc(
        {
          isBusinessRegistration: false,
          readValues: { ...matching, businessName: '다른 상호' },
        },
        applied,
      ),
    ).toEqual([{ code: 'doc_unreadable' }]);
  });

  it('등록번호·개업일자는 숫자만 비교한다', () => {
    expect(compare({ businessRegistrationNumber: '1234567890', openedOn: '2021.03.15' })).toEqual(
      [],
    );
    expect(compare({ businessRegistrationNumber: '123-45-67891' })).toEqual([
      { code: 'number_mismatch', applied: '123-45-67890', document: '123-45-67891' },
    ]);
    expect(compare({ openedOn: '2021-03-16' })).toEqual([
      { code: 'opened_on_mismatch', applied: '2021-03-15', document: '2021-03-16' },
    ]);
  });

  it('상호·대표자는 띄어쓰기와 글자 모양(㈜·전각)을 맞춰 비교한다', () => {
    expect(compare({ businessName: '샘플헤어', representativeName: '김 샘플' })).toEqual([]);
    expect(compare({ businessName: '㈜샘플 ＨＡＩＲ' }, { businessName: '(주)샘플 hair' })).toEqual(
      [],
    );
    expect(compare({ businessName: '샘플 네일' })).toEqual([
      { code: 'business_name_mismatch', applied: '샘플 헤어', document: '샘플 네일' },
    ]);
    expect(compare({ representativeName: '김샘풀' })).toEqual([
      { code: 'representative_mismatch', applied: '김샘플', document: '김샘풀' },
    ]);
  });

  it('상호는 앞뒤의 법인 표시(주식회사·(주)·㈜·유한회사)를 빼고 비교한다. 대표자에는 쓰지 않는다', () => {
    for (const [document, info] of [
      ['주식회사 견본뷰티', '견본뷰티'],
      ['견본뷰티', '㈜견본뷰티'],
      ['견본뷰티 주식회사', '(주) 견본뷰티'],
      ['유한회사 견본뷰티', '견본뷰티'],
    ]) {
      expect(compare({ businessName: document }, { businessName: info })).toEqual([]);
    }
    // 법인 표시를 빼도 다른 이름, 가운데에 든 말, 법인 표시뿐인 이름은 같다고 하지 않는다
    for (const [document, info] of [
      ['주식회사 견본네일', '견본뷰티'],
      ['견본주식회사뷰티', '견본뷰티'],
      ['주식회사', '유한회사'],
    ]) {
      expect(compare({ businessName: document }, { businessName: info })).toEqual([
        { code: 'business_name_mismatch', applied: info, document },
      ]);
    }
    expect(compare({ representativeName: '주식회사 김샘플' }).map((issue) => issue.code)).toEqual([
      'representative_mismatch',
    ]);
  });

  it('AI가 읽지 못한 칸(null)은 확인하지 못한 것이라 그 칸이 걸린다', () => {
    expect(
      compare({
        businessRegistrationNumber: null,
        businessName: null,
        representativeName: null,
        openedOn: null,
        address: null,
      }),
    ).toEqual([
      { code: 'number_mismatch', applied: '123-45-67890' },
      { code: 'business_name_mismatch', applied: '샘플 헤어' },
      { code: 'representative_mismatch', applied: '김샘플' },
      { code: 'opened_on_mismatch', applied: '2021-03-15' },
      { code: 'address_mismatch', applied: '경기 안산시 단원구 고잔로 12' },
    ]);
  });

  it('등록증 주소가 샵 도로명이나 지번 주소로 시작하면 층·호수·괄호가 달라도 같은 곳으로 본다', () => {
    expect(compare({ address: '경기 안산시 단원구 고잔로 12' })).toEqual([]);
    expect(compare({ address: '경기도 안산시 단원구 고잔로 12 3층' })).toEqual([]);
    expect(compare({ address: '경기도 안산시 단원구 고잔동 512-3 샘플빌딩' })).toEqual([]);
    expect(compare({ address: '경기도 안산시 단원구 고잔로12,(고잔동)' })).toEqual([]);
  });

  it('건물 번호가 다르거나 다른 길·다른 시면 address_mismatch', () => {
    const issue = (document: string) => [
      { code: 'address_mismatch', applied: '경기 안산시 단원구 고잔로 12', document },
    ];
    for (const document of [
      '경기도 안산시 단원구 고잔로 123',
      '경기도 안산시 단원구 고잔로 12-1',
      '경기도 안산시 단원구 중앙대로 12',
      '경기도 시흥시 고잔로 12',
      '안산시 단원구 고잔로 12',
    ]) {
      expect(compare({ address: document })).toEqual(issue(document));
    }
  });

  it('지번 주소가 없는 샵은 도로명으로만 본다', () => {
    expect(
      compare({ address: '경기도 안산시 단원구 고잔동 512-3' }, { jibunAddress: null }),
    ).toEqual([
      {
        code: 'address_mismatch',
        applied: '경기 안산시 단원구 고잔로 12',
        document: '경기도 안산시 단원구 고잔동 512-3',
      },
    ]);
  });

  it('업태·종목에 미용실·헤어·두발·네일·손톱·속눈썹이 있으면 허용 업종이다(띄어 써도 같다)', () => {
    for (const [businessType, businessItem] of [
      ['서비스업', '미용실'],
      [null, '헤어샵'],
      ['서비스업', '두발 미용업'],
      ['서비스', '네일아트'],
      ['서비스업', '미용업(손톱·발톱)'],
      ['서비스업', '속눈썹 연장'],
      ['서비스업', '피부미용업, 속 눈썹'],
    ]) {
      expect(compare({ businessType, businessItem })).toEqual([]);
    }
  });

  it("앞에 다른 말 없이 '미용업'·'일반미용업'·'종합미용업'으로 적혔으면 허용 업종이다. 여러 개면 하나만 그래도 된다", () => {
    for (const [businessType, businessItem] of [
      ['서비스업', '미용업'],
      ['미용업', null],
      ['서비스업', '일반 미용업'],
      ['서비스업', '종합미용업'],
      ['서비스업', '화장품 소매, 미용업'],
      ['서비스업', '피부미용업/일반미용업'],
    ]) {
      expect(compare({ businessType, businessItem })).toEqual([]);
    }
  });

  it('투리 업종일 수도 아닐 수도 있는 말(피부·화장·기타 미용업, 이용업)만 있으면 category_unclear', () => {
    for (const businessItem of [
      '피부미용업',
      '피부 미용업',
      '화장·분장 미용업',
      '기타 미용업',
      '이용업',
      '피부미용업, 이용업',
    ]) {
      expect(compare({ businessItem })).toEqual([
        { code: 'category_unclear', document: `서비스업 / ${businessItem}` },
      ]);
    }
  });

  it('업종 말이 없으면 category_not_allowed, 읽지 못했으면 등록증 값 없이 남긴다', () => {
    expect(compare({ businessType: '음식점업', businessItem: '한식' })).toEqual([
      { code: 'category_not_allowed', document: '음식점업 / 한식' },
    ]);
    expect(compare({ businessType: null, businessItem: null })).toEqual([
      { code: 'category_not_allowed' },
    ]);
  });

  it("'미용'만 있고 '미용업'이 아니면(미용재료 도소매 등) 허용 업종이 아니다", () => {
    expect(compare({ businessType: '도소매', businessItem: '미용재료' })).toEqual([
      { code: 'category_not_allowed', document: '도소매 / 미용재료' },
    ]);
    expect(compare({ businessType: '도매 및 소매업', businessItem: '미용재료 도소매' })).toEqual([
      { code: 'category_not_allowed', document: '도매 및 소매업 / 미용재료 도소매' },
    ]);
  });

  it('여러 칸이 다르면 칸마다 한 줄씩 정해진 순서로 남긴다', () => {
    expect(
      compare({ representativeName: '박샘플', businessItem: '소매' }).map((issue) => issue.code),
    ).toEqual(['representative_mismatch', 'category_not_allowed']);
  });
});

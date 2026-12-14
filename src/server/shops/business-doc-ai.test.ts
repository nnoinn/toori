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

  it('업태·종목에 미용업·헤어·네일·속눈썹이 있으면 허용 업종이다(띄어 써도 같다)', () => {
    for (const [businessType, businessItem] of [
      ['서비스업', '일반미용업'],
      ['서비스업', '피부 미용업'],
      ['서비스', '네일아트'],
      ['서비스업', '속눈썹 연장'],
      ['미용업', null],
      [null, '헤어샵'],
    ]) {
      expect(compare({ businessType, businessItem })).toEqual([]);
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

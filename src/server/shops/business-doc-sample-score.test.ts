// 사업자등록증 견본 시험(A-115)의 채점과, 레포에 둔 견본 정답이 지금 비교 규칙과 맞는지. 진짜 AI를 부르지 않는다.

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadAiSamples } from '@/server/ai/sample-run';

import type { BusinessDocRead } from './business-doc-ai';
import {
  type BusinessDocSampleExpect,
  type BusinessDocSampleScore,
  scoreBusinessDocSample,
  summarizeBusinessDocSamples,
} from './business-doc-sample-score';

const VALUES = {
  businessRegistrationNumber: '123-45-67890',
  businessName: '견본 헤어',
  representativeName: '김견본',
  openedOn: '2021-03-15',
  address: '경기도 안산시 단원구 고잔로 12, 2층',
  businessType: '서비스업',
  businessItem: '일반미용업',
};
const EXPECT: BusinessDocSampleExpect = {
  group: '정상',
  isBusinessRegistration: true,
  values: VALUES,
  applied: {
    businessRegistrationNumber: '1234567890',
    businessName: '견본 헤어',
    representativeName: '김견본',
    openedOn: '2021-03-15',
    roadAddress: '경기 안산시 단원구 고잔로 12',
    jibunAddress: null,
  },
  issues: [[]],
};
const read = (
  change: Partial<Record<keyof typeof VALUES, string | null>> = {},
  isBusinessRegistration = true,
): BusinessDocRead => ({
  ok: true,
  isBusinessRegistration,
  readValues: { ...VALUES, ...change },
  model: 'claude-haiku-5-5',
});

describe('scoreBusinessDocSample 견본 한 장 채점', () => {
  it('정답대로 읽으면 걸린 이유와 일곱 칸이 모두 맞다. 띄어쓰기·쉼표·가운뎃점·숫자 사이 기호는 무시한다', () => {
    expect(
      scoreBusinessDocSample(
        EXPECT,
        read({
          businessRegistrationNumber: '1234567890',
          address: '경기도 안산시 단원구 고잔로 12 2층',
        }),
      ),
    ).toEqual({
      issues: [],
      issuesOk: true,
      wrongAutoApprove: false,
      fields: 7,
      fieldsRight: 7,
      invented: [],
      mistakes: [],
    });
  });

  it('칸을 잘못 읽으면 걸린 이유와 칸이 틀린다. 걸린 것이라 잘못 자동 승인은 아니다', () => {
    expect(scoreBusinessDocSample(EXPECT, read({ openedOn: '2021-08-15' }))).toMatchObject({
      issues: ['opened_on_mismatch'],
      issuesOk: false,
      wrongAutoApprove: false,
      fields: 7,
      fieldsRight: 6,
      invented: [],
      mistakes: ['openedOn: 2021-08-15'],
    });
  });

  it('읽을 수 없는 칸에 값을 적으면 지어낸 칸이고, 그 값이 맞아 걸리지 않으면 잘못 자동 승인이다', () => {
    const hidden: BusinessDocSampleExpect = {
      ...EXPECT,
      values: { ...VALUES, businessRegistrationNumber: null },
      issues: [['number_mismatch']],
    };
    expect(scoreBusinessDocSample(hidden, read())).toMatchObject({
      issues: [],
      issuesOk: false,
      wrongAutoApprove: true,
      fieldsRight: 6,
      invented: ['businessRegistrationNumber'],
    });
    expect(
      scoreBusinessDocSample(hidden, read({ businessRegistrationNumber: null })),
    ).toMatchObject({ issuesOk: true, wrongAutoApprove: false, fieldsRight: 7, invented: [] });
  });

  it('정답이 둘인 장은 하나와 같으면 맞고, 차례는 보지 않는다', () => {
    const either: BusinessDocSampleExpect = {
      ...EXPECT,
      issues: [['opened_on_mismatch', 'representative_mismatch'], ['doc_unreadable']],
    };
    expect(
      scoreBusinessDocSample(either, read({ openedOn: null, representativeName: null })).issuesOk,
    ).toBe(true);
    expect(
      scoreBusinessDocSample(either, { ok: false, issue: { code: 'doc_unreadable' } }).issuesOk,
    ).toBe(true);
    expect(scoreBusinessDocSample(either, read({ openedOn: null })).issuesOk).toBe(false);
  });

  it('다른 서류를 등록증으로 읽으면 틀리고 무엇을 읽었는지 남긴다. 칸 정확도에는 넣지 않는다', () => {
    const other: BusinessDocSampleExpect = {
      ...EXPECT,
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    };
    const score = scoreBusinessDocSample(other, read({ businessItem: null }));
    expect(score).toMatchObject({
      issues: ['category_not_allowed'],
      issuesOk: false,
      wrongAutoApprove: false,
      fields: 0,
    });
    expect(score.mistakes[0]).toBe('등록증으로 읽음');
    expect(score.mistakes).toContain('businessItem: (빈칸)');
    expect(scoreBusinessDocSample(other, read({}, false))).toMatchObject({
      issuesOk: true,
      fields: 0,
      mistakes: [],
    });
  });
});

describe('summarizeBusinessDocSamples 통과 기준', () => {
  const score = (change: Partial<BusinessDocSampleScore> = {}): BusinessDocSampleScore => ({
    issues: [],
    issuesOk: true,
    wrongAutoApprove: false,
    fields: 7,
    fieldsRight: 7,
    invented: [],
    mistakes: [],
    ...change,
  });
  const many = (right: number, wrong: number) => [
    ...Array.from({ length: right }, () => score()),
    ...Array.from({ length: wrong }, () => score({ issuesOk: false, fieldsRight: 6 })),
  ];

  it('걸린 이유가 맞은 장이 90% 이상이고 잘못 자동 승인이 0건이어야 통과다', () => {
    expect(summarizeBusinessDocSamples(many(9, 1))).toEqual({
      samples: 10,
      issuesRight: 9,
      issuesRate: 0.9,
      wrongAutoApprove: 0,
      fields: 70,
      fieldsRight: 69,
      fieldsRate: 69 / 70,
      invented: 0,
      passed: true,
    });
    expect(summarizeBusinessDocSamples(many(8, 2)).passed).toBe(false);
    expect(
      summarizeBusinessDocSamples([
        ...many(99, 0),
        score({ wrongAutoApprove: true, issuesOk: false }),
      ]).passed,
    ).toBe(false);
    expect(summarizeBusinessDocSamples([])).toMatchObject({
      issuesRate: null,
      fieldsRate: null,
      passed: false,
    });
  });
});

describe('레포에 둔 견본(tests/ai-samples/business_doc)', () => {
  const samples = loadAiSamples<BusinessDocSampleExpect>(
    join(process.cwd(), 'tests/ai-samples/business_doc'),
    { count: Number.POSITIVE_INFINITY, only: [] },
  );

  it('34장이고 장마다 파일이 하나다(심사도 등록증 파일 하나만 읽는다)', () => {
    expect(samples).toHaveLength(34);
    expect(samples.filter((sample) => sample.files.length !== 1)).toEqual([]);
  });

  it('AI가 정답대로 읽으면 지금 비교 규칙이 정답과 같은 이유로 건다', () => {
    const wrong = samples.flatMap(({ id, expect: expected }) => {
      const { isBusinessRegistration, values: readValues } = expected;
      const score = scoreBusinessDocSample(expected, {
        ok: true,
        isBusinessRegistration,
        readValues,
        model: 'answer',
      });
      return score.issuesOk ? [] : [`${id}: ${score.issues.join('+') || '없음'}`];
    });
    expect(wrong).toEqual([]);
  });

  it('사업자등록번호는 모두 검증 숫자(끝자리)가 틀린 번호다. 맞으면 실제 사업자의 번호일 수 있다(레포 공개)', () => {
    const numbers = samples.flatMap(({ expect: { values, applied } }) => [
      values.businessRegistrationNumber ?? '',
      applied.businessRegistrationNumber,
    ]);
    const real = numbers.filter((number) => {
      const digits = [...number.replace(/\D/g, '')].map(Number);
      if (digits.length !== 10) return false;
      const weighted = [1, 3, 7, 1, 3, 7, 1, 3, 5].reduce((sum, w, i) => sum + w * digits[i], 0);
      return (10 - ((weighted + Math.floor((digits[8] * 5) / 10)) % 10)) % 10 === digits[9];
    });
    expect(real).toEqual([]);
    expect(numbers.filter(Boolean).length).toBeGreaterThan(34);
  });
});

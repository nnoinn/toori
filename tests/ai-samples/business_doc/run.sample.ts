// 사업자등록증 견본 품질 시험(A-115, docs/stage3-spec.md '자동 승인 켜고 끄기와 견본 품질 시험'). 진짜 AI(Claude API)를 부른다.
// 레포의 등록증 읽기(readBusinessDoc)와 비교(compareBusinessDoc)를 그대로 쓴다. 견본 고르기·모델·토큰·결과표는 공통 부분(../run-samples.ts)
// 견본·정답은 samples.json, 견본 파일은 files/에 있다(make-samples.mjs로 만든다). 실행법은 tests/ai-samples/README.md
//
// 보는 것
// - 칸 정확도: 등록증으로 읽은 장에서 일곱 칸이 정답과 맞은 비율. 정답이 '비어 있음'인데 값을 적은 칸(지어냄)은 따로 센다
// - 걸린 이유: 장마다 걸린 이유 묶음이 정답(대안 포함)과 같은지. 기준 🟡 90% 이상
// - 잘못 자동 승인: 정답은 걸려야 하는데 걸린 이유가 하나도 없는 장. 기준 🟡 0건
// - 규칙 차이: AI가 정답대로 읽었어도 지금 비교 규칙이 정답과 다르게 거는 장. AI 잘못이 아니라 따로 보여 준다

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import type { ShopReviewReadValues } from '@/db/schema/shops';
import {
  type AppliedBusinessInfo,
  type BusinessDocAnswer,
  compareBusinessDoc,
  readBusinessDoc,
} from '@/server/shops/business-doc-ai';

import { type AiSample, percent, runAiSamples } from '../run-samples';

// samples.json 모양: 가상 사업자(people)에 견본마다 다르게 찍은 값(print)·원장님이 적은 값(apply)을 덮는다
type Person = {
  number: string;
  name: string;
  rep: string;
  opened: string;
  address: string;
  type: string;
  item: string;
  applied: { name?: string; roadAddress: string; jibunAddress: string | null };
};
type RawSample = {
  id: string;
  file: string;
  group: string;
  title: string;
  person: string;
  print?: Partial<Person>;
  apply?: Partial<{ number: string; name: string; rep: string; opened: string }>;
  expect: {
    isBusinessRegistration: boolean;
    unreadable?: (keyof ShopReviewReadValues)[];
    issues: string[][];
  };
  ruleGap?: boolean;
  note?: string;
};

/** 등록증 견본의 정답 */
type BusinessDocExpect = {
  /** 정상·걸려야 함·다른 서류·사진 상태 */
  group: string;
  isBusinessRegistration: boolean;
  /** AI가 읽어야 할 일곱 칸. 사진에서 읽을 수 없는 칸은 null */
  values: ShopReviewReadValues;
  /** 원장님이 신청에 적은 값 */
  applied: AppliedBusinessInfo;
  /** 받아 주는 걸린 이유 묶음(대안 포함). 빈 묶음은 '걸린 이유 없음' */
  issues: string[][];
};
type Sample = AiSample<BusinessDocExpect>;
type Read = Awaited<ReturnType<typeof readBusinessDoc>>;

const FIELDS: (keyof ShopReviewReadValues)[] = [
  'businessRegistrationNumber',
  'businessName',
  'representativeName',
  'openedOn',
  'address',
  'businessType',
  'businessItem',
];

/** samples.json의 한 장을 공통 견본 모양({ id, about, files, expect })으로 바꾼다 */
function toSample(raw: RawSample, person: Person): Sample {
  const printed = { ...person, ...raw.print };
  const values: ShopReviewReadValues = {
    businessRegistrationNumber: printed.number,
    businessName: printed.name,
    representativeName: printed.rep,
    openedOn: printed.opened,
    address: printed.address,
    businessType: printed.type,
    businessItem: printed.item,
  };
  for (const field of raw.expect.unreadable ?? []) values[field] = null;
  return {
    id: raw.id,
    about: raw.title,
    files: [raw.file],
    expect: {
      group: raw.group,
      isBusinessRegistration: raw.expect.isBusinessRegistration,
      values,
      applied: {
        businessRegistrationNumber: raw.apply?.number ?? person.number,
        businessName: raw.apply?.name ?? person.applied.name ?? person.name,
        representativeName: raw.apply?.rep ?? person.rep,
        openedOn: raw.apply?.opened ?? person.opened,
        roadAddress: person.applied.roadAddress,
        jibunAddress: person.applied.jibunAddress,
      },
      issues: raw.expect.issues,
    },
  };
}

/** 칸 비교용: 숫자 칸은 숫자만, 글자 칸은 모양 통일(NFKC)·띄어쓰기·쉼표·가운뎃점을 없앤다 */
function normalizeField(field: keyof ShopReviewReadValues, value: string): string {
  if (field === 'businessRegistrationNumber' || field === 'openedOn')
    return value.replace(/\D/g, '');
  return value
    .normalize('NFKC')
    .replace(/[\s,·]/g, '')
    .toLowerCase();
}

const sameIssues = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().every((code, i) => code === [...b].sort()[i]);

type Outcome = {
  sample: Sample;
  issues: string[];
  issuesOk: boolean;
  wrongAutoApprove: boolean;
  ruleIssues: string[];
  ruleGap: boolean;
  fieldsChecked: number;
  fieldsRight: number;
  wrongFields: string[];
  invented: string[];
};

function judge(sample: Sample, read: Read): Outcome {
  const { values, applied, issues: accepted } = sample.expect;
  const issues = (read.ok ? compareBusinessDoc(read, applied) : [read.issue]).map((i) => i.code);
  const ruleIssues = (
    sample.expect.isBusinessRegistration
      ? compareBusinessDoc({ isBusinessRegistration: true, readValues: values }, applied)
      : [{ code: 'doc_unreadable' }]
  ).map((i) => i.code);
  const outcome: Outcome = {
    sample,
    issues,
    issuesOk: accepted.some((alt) => sameIssues(alt, issues)),
    wrongAutoApprove: issues.length === 0 && !accepted.some((alt) => alt.length === 0),
    ruleIssues,
    ruleGap: !accepted.some((alt) => sameIssues(alt, ruleIssues)),
    fieldsChecked: 0,
    fieldsRight: 0,
    wrongFields: [],
    invented: [],
  };
  // 칸 정확도는 정답이 등록증이고 AI도 등록증으로 읽은 장만 센다
  if (sample.expect.isBusinessRegistration && read.ok && read.isBusinessRegistration) {
    for (const field of FIELDS) {
      const want = values[field];
      const got = read.readValues[field];
      outcome.fieldsChecked += 1;
      const right =
        want === null
          ? got === null
          : got !== null && normalizeField(field, want) === normalizeField(field, got);
      if (right) outcome.fieldsRight += 1;
      else outcome.wrongFields.push(`${field}: ${got ?? '(빈칸)'}`);
      if (want === null && got !== null) outcome.invented.push(field);
    }
  } else if (!sample.expect.isBusinessRegistration && read.ok && read.isBusinessRegistration) {
    // 등록증이 아닌데(또는 읽을 수 없는데) 등록증으로 읽은 장: 무엇을 읽었는지 보여 준다(지어냈는지 보려고)
    const read7 = FIELDS.map((field) => `${field}: ${read.readValues[field] ?? '(빈칸)'}`);
    outcome.wrongFields.push('등록증으로 읽음', ...read7);
  }
  return outcome;
}

function report(outcomes: Outcome[]): string[] {
  const scored = outcomes.filter((o) => !o.ruleGap);
  const scoredOk = scored.filter((o) => o.issuesOk).length;
  const fieldsChecked = outcomes.reduce((sum, o) => sum + o.fieldsChecked, 0);
  const fieldsRight = outcomes.reduce((sum, o) => sum + o.fieldsRight, 0);
  const wrongApprove = outcomes.filter((o) => o.wrongAutoApprove);
  return [
    `- 칸 정확도: ${fieldsRight}/${fieldsChecked} (${percent(fieldsRight, fieldsChecked)}), 지어낸 칸 ${outcomes.reduce((s, o) => s + o.invented.length, 0)}개`,
    `- 걸린 이유가 정답과 같음(규칙 차이 장 빼고): ${scoredOk}/${scored.length} (${percent(scoredOk, scored.length)}) — 🟡 기준 90% 이상`,
    `- 잘못 자동 승인: ${wrongApprove.length}건(AI 때문 ${wrongApprove.filter((o) => !o.ruleGap).length}건, 규칙 차이 때문 ${wrongApprove.filter((o) => o.ruleGap).length}건) — 🟡 기준 0건`,
    `- 규칙 차이(AI가 정답대로 읽어도 지금 규칙이 다르게 거는 장): ${outcomes.filter((o) => o.ruleGap).length}장`,
    '',
    '| 견본 | 무리 | 정답 | 결과 | 맞음 | 칸 | 틀린 칸 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...outcomes.map((o) => {
      const want = o.sample.expect.issues.map((alt) => alt.join('+') || '없음').join(' 또는 ');
      const got = o.issues.join('+') || '없음';
      const mark = o.wrongAutoApprove
        ? `❌ 잘못 자동 승인${o.ruleGap ? '(규칙 차이)' : ''}`
        : o.ruleGap
          ? `규칙 차이(규칙: ${o.ruleIssues.join('+') || '없음'})`
          : o.issuesOk
            ? '✅'
            : '❌';
      const fields = o.fieldsChecked ? `${o.fieldsRight}/${o.fieldsChecked}` : '-';
      return `| ${o.sample.id} ${o.sample.about} | ${o.sample.expect.group} | ${want} | ${got} | ${mark} | ${fields} | ${o.wrongFields.join('<br>')} |`;
    }),
  ];
}

describe('사업자등록증 견본 품질 시험 (진짜 AI)', () => {
  it('견본을 읽고 정답과 맞춰 본다', async () => {
    const dir = new URL('./', import.meta.url);
    const { people, samples } = JSON.parse(
      await readFile(new URL('samples.json', dir), 'utf8'),
    ) as { people: Record<string, Person>; samples: RawSample[] };

    const outcomes = await runAiSamples<BusinessDocAnswer, BusinessDocExpect, Read, Outcome>({
      title: '사업자등록증',
      dir,
      samples: samples.map((raw) => toSample(raw, people[raw.person])),
      fakeAnswer: ({ expect: e }) => ({
        isBusinessRegistration: e.isBusinessRegistration,
        ...e.values,
      }),
      read: (readFiles, files) =>
        readBusinessDoc(readFiles, { ownerId: 'ai-sample-test', file: files[0] }),
      judge,
      logLine: (sample, o) =>
        `${sample.id} ${o.issuesOk ? '맞음' : '다름'} 결과=${o.issues.join('+') || '없음'}` +
        (o.wrongFields.length ? ` 틀린 칸=${o.wrongFields.join(' / ')}` : ''),
      report,
    });
    expect(outcomes.length).toBeGreaterThan(0);
  });
});

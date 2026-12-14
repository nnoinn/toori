// 사업자등록증 견본 품질 시험(A-115, docs/stage3-spec.md '자동 승인 켜고 끄기와 견본 품질 시험'). 진짜 AI(Claude API)를 부른다.
// 레포의 등록증 읽기(readBusinessDoc)와 비교(compareBusinessDoc)를 그대로 쓰고, 한도 세기·기록만 DB 대신 메모리에 둔다.
// 견본·정답은 samples.json, 견본 파일은 files/에 있다(make-samples.mjs로 만든다). 실행법은 tests/ai-samples/README.md
//
// 보는 것
// - 칸 정확도: 등록증으로 읽은 장에서 일곱 칸이 정답과 맞은 비율. 정답이 '비어 있음'인데 값을 적은 칸(지어냄)은 따로 센다
// - 걸린 이유: 장마다 걸린 이유 묶음이 정답(대안 포함)과 같은지. 기준 🟡 90% 이상
// - 잘못 자동 승인: 정답은 걸려야 하는데 걸린 이유가 하나도 없는 장. 기준 🟡 0건
// - 규칙 차이: AI가 정답대로 읽었어도 지금 비교 규칙이 정답과 다르게 거는 장(ruleGap). AI 잘못이 아니라 따로 보여 준다

import { readFile, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import type { ShopReviewReadValues } from '@/db/schema/shops';
import {
  type AiFile,
  type CallModel,
  createClaudeCaller,
  type ReadFilesInput,
  readFilesWith,
} from '@/server/ai/read-files';
import { AI_MODELS, type AiModelName } from '@/server/policy';
import {
  type AppliedBusinessInfo,
  type BusinessDocAnswer,
  compareBusinessDoc,
  readBusinessDoc,
} from '@/server/shops/business-doc-ai';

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
type Sample = {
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

const HERE = new URL('./', import.meta.url);
const FIELDS: (keyof ShopReviewReadValues)[] = [
  'businessRegistrationNumber',
  'businessName',
  'representativeName',
  'openedOn',
  'address',
  'businessType',
  'businessItem',
];
const MEDIA_TYPES: Record<string, AiFile['mediaType']> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** 원장님이 신청에 적은 값: 사람·샵 값에 그 장만의 값(apply)을 덮는다 */
function appliedOf(person: Person, sample: Sample): AppliedBusinessInfo {
  return {
    businessRegistrationNumber: sample.apply?.number ?? person.number,
    businessName: sample.apply?.name ?? person.applied.name ?? person.name,
    representativeName: sample.apply?.rep ?? person.rep,
    openedOn: sample.apply?.opened ?? person.opened,
    roadAddress: person.applied.roadAddress,
    jibunAddress: person.applied.jibunAddress,
  };
}

/** AI가 읽어야 할 값: 견본에 찍은 값(사람·샵 값 + print). 읽을 수 없는 칸은 null */
function expectedRead(person: Person, sample: Sample): ShopReviewReadValues {
  const printed = { ...person, ...sample.print };
  const read: ShopReviewReadValues = {
    businessRegistrationNumber: printed.number,
    businessName: printed.name,
    representativeName: printed.rep,
    openedOn: printed.opened,
    address: printed.address,
    businessType: printed.type,
    businessItem: printed.item,
  };
  for (const field of sample.expect.unreadable ?? []) read[field] = null;
  return read;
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
  read: Awaited<ReturnType<typeof readBusinessDoc>>;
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

function judge(sample: Sample, person: Person, read: Outcome['read']): Outcome {
  const applied = appliedOf(person, sample);
  const issues = (read.ok ? compareBusinessDoc(read, applied) : [read.issue]).map((i) => i.code);
  const expected = expectedRead(person, sample);
  const ruleIssues = (
    sample.expect.isBusinessRegistration
      ? compareBusinessDoc({ isBusinessRegistration: true, readValues: expected }, applied)
      : [{ code: 'doc_unreadable' }]
  ).map((i) => i.code);
  const accepted = sample.expect.issues;
  const outcome: Outcome = {
    sample,
    read,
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
      const want = expected[field];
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
    const values = FIELDS.map((field) => `${field}: ${read.readValues[field] ?? '(빈칸)'}`);
    outcome.wrongFields.push('등록증으로 읽음', ...values);
  }
  return outcome;
}

const percent = (n: number, d: number) => (d === 0 ? '-' : `${Math.round((n / d) * 1000) / 10}%`);

function report(
  outcomes: Outcome[],
  model: string,
  tokens: { input: number; output: number; calls: number },
) {
  const scored = outcomes.filter((o) => !o.ruleGap);
  const fieldsChecked = outcomes.reduce((sum, o) => sum + o.fieldsChecked, 0);
  const fieldsRight = outcomes.reduce((sum, o) => sum + o.fieldsRight, 0);
  const lines = [
    `# 사업자등록증 견본 시험 결과`,
    '',
    `- 모델: ${model}, 견본 ${outcomes.length}장, 부른 횟수 ${tokens.calls}번(다시 부르기 포함)`,
    `- 토큰: 입력 ${tokens.input.toLocaleString()} · 출력 ${tokens.output.toLocaleString()}`,
    `- 칸 정확도: ${fieldsRight}/${fieldsChecked} (${percent(fieldsRight, fieldsChecked)}), 지어낸 칸 ${outcomes.reduce((s, o) => s + o.invented.length, 0)}개`,
    `- 걸린 이유가 정답과 같음(규칙 차이 장 빼고): ${scored.filter((o) => o.issuesOk).length}/${scored.length} (${percent(scored.filter((o) => o.issuesOk).length, scored.length)}) — 🟡 기준 90% 이상`,
    `- 잘못 자동 승인: ${outcomes.filter((o) => o.wrongAutoApprove).length}건(AI 때문 ${outcomes.filter((o) => o.wrongAutoApprove && !o.ruleGap).length}건, 규칙 차이 때문 ${outcomes.filter((o) => o.wrongAutoApprove && o.ruleGap).length}건) — 🟡 기준 0건`,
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
      return `| ${o.sample.id} ${o.sample.title} | ${o.sample.group} | ${want} | ${got} | ${mark} | ${fields} | ${o.wrongFields.join('<br>')} |`;
    }),
  ];
  return lines.join('\n');
}

describe('사업자등록증 견본 품질 시험 (진짜 AI)', () => {
  it('견본을 읽고 정답과 맞춰 본다', async () => {
    if (process.env.CI || process.env.GITHUB_ACTIONS || process.env.VERCEL) {
      throw new Error(
        '견본 시험은 진짜 AI를 불러 돈이 들어서 GitHub 검사·Vercel에서는 돌리지 않아요',
      );
    }
    const count = process.env.AI_SAMPLE_COUNT;
    const ids = process.env.AI_SAMPLE_IDS?.split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (!count && !ids?.length) {
      throw new Error(
        '부를 장수를 정해 주세요: AI_SAMPLE_COUNT=5(또는 all), 또는 AI_SAMPLE_IDS=n01,q02',
      );
    }
    // dry: AI를 부르지 않고 정답을 그대로 돌려주는 가짜로 돌린다(돈이 들지 않음). 실행기와 규칙 차이를 미리 볼 때 쓴다
    const dry = process.env.AI_SAMPLE_MODEL === 'dry';
    const modelName = (dry ? 'haiku' : (process.env.AI_SAMPLE_MODEL ?? 'haiku')) as AiModelName;
    const model = AI_MODELS[modelName];
    if (!model) throw new Error(`AI_SAMPLE_MODEL은 haiku, sonnet, dry 중 하나예요: ${modelName}`);

    const { people, samples } = JSON.parse(
      await readFile(new URL('samples.json', HERE), 'utf8'),
    ) as {
      people: Record<string, Person>;
      samples: Sample[];
    };
    const picked = ids?.length
      ? samples.filter((s) => ids.includes(s.id))
      : count === 'all'
        ? samples
        : samples.slice(0, Number(count));
    if (picked.length === 0) throw new Error('고른 견본이 없어요');

    const tokens = { input: 0, output: 0, calls: 0 };
    let current: Sample = picked[0];
    const fakeCall: CallModel = async () => {
      const read = expectedRead(people[current.person], current);
      const answer = { isBusinessRegistration: current.expect.isBusinessRegistration, ...read };
      return {
        kind: 'answer',
        text: JSON.stringify(answer),
        stopReason: 'end_turn',
        inputTokens: 0,
        outputTokens: 0,
      };
    };
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!dry && !apiKey) throw new Error('.env.local에 ANTHROPIC_API_KEY가 없어요');
    const callModel = dry ? fakeCall : createClaudeCaller(apiKey ?? '');
    const readFiles = (input: ReadFilesInput<BusinessDocAnswer>) =>
      readFilesWith<BusinessDocAnswer>(
        {
          model,
          callModel,
          // 한도는 시험에서 세지 않는다(장수는 위에서 정한다). 기록은 토큰만 메모리에 모은다
          countCalls: async () => ({ monthTotal: 0, ownerMonth: 0, ownerDay: 0 }),
          recordCall: async (record) => {
            tokens.calls += 1;
            tokens.input += record.inputTokens;
            tokens.output += record.outputTokens;
          },
        },
        input,
      );

    const outcomes: Outcome[] = [];
    for (const sample of picked) {
      current = sample;
      const bytes = new Uint8Array(await readFile(new URL(`files/${sample.file}`, HERE)));
      const mediaType = MEDIA_TYPES[sample.file.split('.').pop() ?? ''];
      const read = await readBusinessDoc(readFiles, {
        ownerId: 'ai-sample-test',
        file: { bytes, mediaType },
      });
      const outcome = judge(sample, people[sample.person], read);
      outcomes.push(outcome);
      console.log(
        `${sample.id} ${outcome.issuesOk ? '맞음' : '다름'} 결과=${outcome.issues.join('+') || '없음'}` +
          (outcome.wrongFields.length ? ` 틀린 칸=${outcome.wrongFields.join(' / ')}` : ''),
      );
    }

    const text = report(
      outcomes,
      dry ? '가짜(정답을 그대로 돌려줌, AI 부르지 않음)' : model,
      tokens,
    );
    console.log(`\n${text}`);
    if (process.env.AI_SAMPLE_OUT) await writeFile(process.env.AI_SAMPLE_OUT, `${text}\n`);
    expect(outcomes).toHaveLength(picked.length);
  });
});

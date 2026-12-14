// AI 견본 품질 시험의 공통 부분(A-115 등록증, S-109 메뉴판, #756). 진짜 AI(Claude API)를 불러 돈이 든다.
// 목적마다 `<목적>/run.sample.ts`가 견본 목록·읽기·채점·결과표 본문만 정하고 runAiSamples를 부른다. 실행법은 tests/ai-samples/README.md
//
// 여기서 하는 것
// - GitHub 검사·Vercel에서는 바로 멈춘다
// - 부를 장수: AI_SAMPLE_COUNT(숫자 또는 all)나 AI_SAMPLE_IDS(쉼표로 이어서)를 정하지 않으면 AI를 부르지 않는다
// - 모델: AI_SAMPLE_MODEL=haiku(기본)|sonnet|dry. dry는 AI 대신 정답 모양의 답(fakeAnswer)을 돌려준다(돈이 들지 않음)
//   AI_MODEL_OVERRIDE는 NODE_ENV=development에서만 따르는데 Vitest는 test라서, 모델은 여기서 readFilesWith에 직접 넘긴다
// - 읽기: 레포의 공통 함수(readFilesWith)와 진짜 모델 부르기(createClaudeCaller)를 그대로 쓴다.
//   한도 세기는 건너뛰고(장수는 위에서 정한다), 기록은 DB 대신 부른 횟수·토큰만 메모리에 모은다
// - 결과: 견본마다 한 줄 로그, 끝에 결과표(마크다운). AI_SAMPLE_OUT이 있으면 그 파일에도 쓴다

import { readFile, writeFile } from 'node:fs/promises';

import {
  type AiFile,
  type CallModel,
  createClaudeCaller,
  type ReadFilesWithAi,
  readFilesWith,
} from '@/server/ai/read-files';
import { AI_MODELS, type AiModelName } from '@/server/policy';

/** 견본 하나. 정답(expect)의 모양만 목적마다 다르다 */
export type AiSample<Expect> = {
  id: string;
  /** 결과표에 쓰는 한 줄 설명 */
  about: string;
  /** 견본 파일 이름(목적 폴더의 files/ 아래). 한 번에 읽히는 파일들이다 */
  files: string[];
  expect: Expect;
};

/** 목적마다 정하는 것 */
export type AiSampleRun<Answer, Expect, Read, Outcome> = {
  /** 결과표 제목. 예: '사업자등록증' → '# 사업자등록증 견본 시험 결과' */
  title: string;
  /** 목적 폴더. run.sample.ts에서 new URL('./', import.meta.url) */
  dir: URL;
  samples: AiSample<Expect>[];
  /** AI_SAMPLE_MODEL=dry일 때 AI 대신 돌려줄 답(정답 그대로). 실행기와 채점을 돈 없이 볼 때 쓴다 */
  fakeAnswer: (sample: AiSample<Expect>) => Answer;
  /** 레포의 읽기 함수(readBusinessDoc·readMenuPhoto 등)를 부른다 */
  read: (
    readFiles: ReadFilesWithAi<Answer>,
    files: AiFile[],
    sample: AiSample<Expect>,
  ) => Promise<Read>;
  /** 읽은 결과를 정답과 맞춰 본다 */
  judge: (sample: AiSample<Expect>, read: Read) => Outcome;
  /** 견본마다 찍을 한 줄 로그 */
  logLine: (sample: AiSample<Expect>, outcome: Outcome) => string;
  /** 결과표 본문(제목·모델·토큰 줄 아래) */
  report: (outcomes: Outcome[]) => string[];
};

const MEDIA_TYPES: Record<string, AiFile['mediaType']> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** 결과표에 쓰는 비율. 0으로 나누면 '-' */
export const percent = (n: number, d: number) =>
  d === 0 ? '-' : `${Math.round((n / d) * 1000) / 10}%`;

/** 정해진 장수·id로 견본을 고른다. 정하지 않았으면 부르지 않게 멈춘다 */
function pickSamples<S extends { id: string }>(samples: S[]): S[] {
  const count = process.env.AI_SAMPLE_COUNT?.trim();
  const ids = process.env.AI_SAMPLE_IDS?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!count && !ids?.length) {
    throw new Error(
      '부를 장수를 정해 주세요: AI_SAMPLE_COUNT=5(또는 all), 또는 AI_SAMPLE_IDS=n01,q02',
    );
  }
  const picked = ids?.length
    ? samples.filter((sample) => ids.includes(sample.id))
    : count === 'all'
      ? samples
      : samples.slice(0, Number(count));
  if (picked.length === 0) throw new Error('고른 견본이 없어요');
  return picked;
}

async function loadFile(dir: URL, name: string): Promise<AiFile> {
  const mediaType = MEDIA_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];
  if (!mediaType) throw new Error(`견본 파일 종류를 모르겠어요: ${name}`);
  const bytes = new Uint8Array(await readFile(new URL(`files/${name}`, dir)));
  return { bytes, mediaType };
}

/** 견본을 하나씩 읽고 채점해 결과표를 낸다. 채점 결과를 견본 순서대로 돌려준다 */
export async function runAiSamples<Answer, Expect, Read, Outcome>(
  run: AiSampleRun<Answer, Expect, Read, Outcome>,
): Promise<Outcome[]> {
  if (process.env.CI || process.env.GITHUB_ACTIONS || process.env.VERCEL) {
    throw new Error(
      '견본 시험은 진짜 AI를 불러 돈이 들어서 GitHub 검사·Vercel에서는 돌리지 않아요',
    );
  }
  const picked = pickSamples(run.samples);

  const dry = process.env.AI_SAMPLE_MODEL === 'dry';
  const modelName = (dry ? 'haiku' : (process.env.AI_SAMPLE_MODEL ?? 'haiku')) as AiModelName;
  const model = AI_MODELS[modelName];
  if (!model) throw new Error(`AI_SAMPLE_MODEL은 haiku, sonnet, dry 중 하나예요: ${modelName}`);
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!dry && !apiKey) throw new Error('.env.local에 ANTHROPIC_API_KEY가 없어요');

  const tokens = { calls: 0, input: 0, output: 0 };
  let current = picked[0];
  const fakeCall: CallModel = async () => ({
    kind: 'answer',
    text: JSON.stringify(run.fakeAnswer(current)),
    stopReason: 'end_turn',
    inputTokens: 0,
    outputTokens: 0,
  });
  const callModel = dry ? fakeCall : createClaudeCaller(apiKey ?? '');
  const readFiles: ReadFilesWithAi<Answer> = (input) =>
    readFilesWith<Answer>(
      {
        model,
        callModel,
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
    const files = await Promise.all(sample.files.map((name) => loadFile(run.dir, name)));
    const outcome = run.judge(sample, await run.read(readFiles, files, sample));
    outcomes.push(outcome);
    console.log(run.logLine(sample, outcome));
  }

  const text = [
    `# ${run.title} 견본 시험 결과`,
    '',
    `- 모델: ${dry ? '가짜(정답을 그대로 돌려줌, AI 부르지 않음)' : model}, 견본 ${outcomes.length}장, 부른 횟수 ${tokens.calls}번(다시 부르기 포함)`,
    `- 토큰: 입력 ${tokens.input.toLocaleString()} · 출력 ${tokens.output.toLocaleString()}`,
    ...run.report(outcomes),
  ].join('\n');
  console.log(`\n${text}`);
  if (process.env.AI_SAMPLE_OUT) await writeFile(process.env.AI_SAMPLE_OUT, `${text}\n`);
  return outcomes;
}

// 사업자등록증 견본 시험(A-115, #723). 진짜 AI를 부른다: npm test·GitHub 검사에서는 돌지 않고 이 명령으로만 돈다.
//   npm run ai-samples -- business-doc                                           앞의 3장만(기본, Haiku)
//   AI_SAMPLE_ONLY=n01,m01,q06 npm run ai-samples -- business-doc                고른 장만
//   AI_SAMPLE_COUNT=all AI_SAMPLE_MODEL=cascade npm run ai-samples -- business-doc  모두, 운영과 같은 방식(걸린 장만 2차 모델로 한 번 더)
// 견본과 정답은 tests/ai-samples/business_doc/(make-samples.mjs로 만든다). 결과표는 화면에 찍고, AI_SAMPLE_REPORT에 파일 경로를 주면 거기에도 쓴다
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertSampleRunAllowed,
  createSampleReadFiles,
  loadAiSamples,
  sampleSelectionFromEnv,
  sumCalls,
} from '@/server/ai/sample-run';
import { AI_RECHECK_MODEL_BY_PURPOSE } from '@/server/policy';

import { type BusinessDocAnswer, readBusinessDocWithRecheck } from './business-doc-ai';
import {
  BUSINESS_DOC_SAMPLE_PASS,
  type BusinessDocSampleExpect,
  type BusinessDocSampleScore,
  scoreBusinessDocSample,
  summarizeBusinessDocSamples,
} from './business-doc-sample-score';

assertSampleRunAllowed(process.env);
const selection = sampleSelectionFromEnv(process.env);
const DIR = join(process.cwd(), 'tests/ai-samples/business_doc');
const samples = loadAiSamples<BusinessDocSampleExpect>(DIR, selection);
/** 견본을 모두 돌렸는지. 모두 돌렸을 때만 통과 기준으로 판단한다 */
const all = samples.length === readdirSync(DIR).filter((name) => name.endsWith('.json')).length;

/** 운영과 같은 방식: 첫 읽기는 가장 싼 모델, 걸린 장만 정책값의 2차 모델 */
const cascade = process.env.AI_SAMPLE_MODEL === 'cascade';
const recheckModel = cascade ? AI_RECHECK_MODEL_BY_PURPOSE.business_doc : null;
const first = createSampleReadFiles<BusinessDocAnswer>(
  'business_doc',
  cascade ? { ...process.env, AI_MODEL_OVERRIDE: undefined } : process.env,
);
const second = recheckModel
  ? createSampleReadFiles<BusinessDocAnswer>('business_doc', process.env, undefined, recheckModel)
  : null;
const title = second ? `${first.model} → 걸린 장만 ${second.model}` : first.model;

type Result = {
  id: string;
  about: string;
  expected: BusinessDocSampleExpect;
  rechecked: boolean;
  seconds: number;
  score: BusinessDocSampleScore;
};
const results: Result[] = [];

const percent = (value: number | null) => (value === null ? '-' : `${(value * 100).toFixed(1)}%`);
const codes = (list: string[]) => list.join('+') || '없음';

function usageLine(run: { model: string; calls: Parameters<typeof sumCalls>[0] }): string {
  const usage = sumCalls(run.calls);
  return `- ${run.model}: 부른 횟수 ${usage.calls}번(실패 ${usage.failed}), 토큰 입력 ${usage.inputTokens.toLocaleString('ko-KR')}·출력 ${usage.outputTokens.toLocaleString('ko-KR')}`;
}

function report(): string {
  const summary = summarizeBusinessDocSamples(results.map((result) => result.score));
  return [
    `## 사업자등록증 견본 시험 (${title}, ${results.length}장${all ? '' : ', 일부만'})`,
    '',
    '| 견본 | 무리 | 정답 | 결과 | 맞음 | 다시 읽음 | 칸 | 초 | 틀린 칸 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map(({ id, about, expected, rechecked, seconds, score }) => {
      const cells = [
        `${id} ${about}`,
        expected.group,
        expected.issues.map(codes).join(' 또는 '),
        codes(score.issues),
        score.wrongAutoApprove ? '❌ 잘못 자동 승인' : score.issuesOk ? '✅' : '❌',
        rechecked ? '예' : '-',
        score.fields === 0 ? '-' : `${score.fieldsRight}/${score.fields}`,
        seconds.toFixed(1),
        score.mistakes.join('<br>') || '-',
      ];
      return `| ${cells.join(' | ')} |`;
    }),
    '',
    `- 걸린 이유가 정답과 같음: ${summary.issuesRight}/${summary.samples} (${percent(summary.issuesRate)}, 🟡 기준 ${percent(BUSINESS_DOC_SAMPLE_PASS.issuesRate)} 이상)`,
    `- 잘못 자동 승인: ${summary.wrongAutoApprove}건 (🟡 기준 ${BUSINESS_DOC_SAMPLE_PASS.wrongAutoApprove}건)`,
    `- 칸 정확도 ${summary.fieldsRight}/${summary.fields} (${percent(summary.fieldsRate)}), 지어낸 칸 ${summary.invented}개 (기록만)`,
    usageLine(first),
    ...(second ? [usageLine(second)] : []),
    `- 통과: ${all ? (summary.passed ? '✅ 통과' : '❌ 기준 못 넘음') : '일부만 돌려서 판단하지 않아요(AI_SAMPLE_COUNT=all)'}`,
  ].join('\n');
}

describe(`사업자등록증 견본 시험 (A-115, ${title})`, () => {
  for (const sample of samples) {
    it(`${sample.id}: ${sample.about}`, async () => {
      const started = Date.now();
      const callsBefore = second?.calls.length ?? 0;
      const read = await readBusinessDocWithRecheck(
        { readFiles: first.readFiles, recheck: second?.readFiles ?? null },
        { ownerId: 'ai-sample', file: sample.files[0], applied: sample.expect.applied },
      );
      const score = scoreBusinessDocSample(sample.expect, read);
      results.push({
        id: sample.id.split('-')[0],
        about: sample.about,
        expected: sample.expect,
        rechecked: (second?.calls.length ?? 0) > callsBefore,
        seconds: (Date.now() - started) / 1000,
        score,
      });
      expect(score.issues).toBeDefined();
    });
  }

  it('결과표와 통과 기준', () => {
    const text = report();
    console.log(`\n${text}\n`);
    if (process.env.AI_SAMPLE_REPORT) writeFileSync(process.env.AI_SAMPLE_REPORT, `${text}\n`);
    if (all) {
      const summary = summarizeBusinessDocSamples(results.map((result) => result.score));
      expect(summary.passed).toBe(true);
    } else expect(results.length).toBe(samples.length);
  });
});

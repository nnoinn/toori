// 메뉴판 사진 견본 시험(S-109, #851). 진짜 AI를 부른다: npm test·GitHub 검사에서는 돌지 않고 이 명령으로만 돈다.
//   npm run ai-samples -- menu-photo                     앞의 3장만(기본)
//   AI_SAMPLE_COUNT=all npm run ai-samples -- menu-photo  모두
//   AI_SAMPLE_ONLY=05,10 AI_MODEL_OVERRIDE=sonnet npm run ai-samples -- menu-photo  틀린 것만 Sonnet으로
// 견본과 정답은 tests/ai-samples/menu_photo/(make-samples.mjs로 만든다). 결과표는 화면에 찍고, AI_SAMPLE_REPORT에 파일 경로를 주면 거기에도 쓴다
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
import type { UploadContentType } from '@/server/policy';

import type { ReadMenuItem } from './menu-photo';
import { createMenuPhotoAiReader, type MenuPhotoAnswer } from './menu-photo-ai';
import {
  MENU_SAMPLE_PASS,
  type MenuSampleExpect,
  type MenuSampleScore,
  scoreMenuSample,
  summarizeMenuSamples,
} from './menu-photo-sample-score';

assertSampleRunAllowed(process.env);
const selection = sampleSelectionFromEnv(process.env);
const DIR = join(process.cwd(), 'tests/ai-samples/menu_photo');
const samples = loadAiSamples<MenuSampleExpect>(DIR, selection);
/** 견본을 모두 돌렸는지. 모두 돌렸을 때만 통과 기준으로 판단한다 */
const all = samples.length === readdirSync(DIR).filter((name) => name.endsWith('.json')).length;
const run = createSampleReadFiles<MenuPhotoAnswer>('menu_photo', process.env);
const read = createMenuPhotoAiReader(run.readFiles);
const results: { id: string; about: string; seconds: number; score: MenuSampleScore }[] = [];

const percent = (value: number | null) => (value === null ? '-' : `${(value * 100).toFixed(1)}%`);

/** 견본 이름으로 나눈 업종(12/15: 결과표를 헤어·네일·속눈썹별로도 나눈다) */
const TRADES = [
  ['hair', '헤어'],
  ['nail', '네일'],
  ['lash', '속눈썹'],
  ['not-menu', '메뉴판 아님'],
] as const;
function tradeOf(id: string): string {
  return TRADES.find(([key]) => id.includes(`-${key}-`))?.[1] ?? '기타';
}

/** 업종별 요약 표 */
function tradeTable(): string[] {
  const rows = TRADES.map(([, label]) => label).flatMap((label) => {
    const scores = results.filter((result) => tradeOf(result.id) === label);
    if (scores.length === 0) return [];
    const summary = summarizeMenuSamples(scores.map((result) => result.score));
    return [
      `| ${label} | ${scores.length} | ${summary.rows === 0 ? '-' : `${summary.rowsRight}/${summary.rows} (${percent(summary.namePriceRate)})`} | ${summary.invented} | ${summary.headingRows} | ${summary.notMenu === 0 ? '-' : `${summary.notMenuRight}/${summary.notMenu}`} | ${percent(summary.durationRate)} | ${percent(summary.optionRate)} |`,
    ];
  });
  return [
    '| 업종 | 견본 | 이름·정가 | 지어낸 줄 | 소제목 줄 | 메뉴판 아님 | 소요 시간 | 추가 요금 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
  ];
}

function report(): string {
  const summary = summarizeMenuSamples(results.map((result) => result.score));
  const usage = sumCalls(run.calls);
  const lines = [
    `## 메뉴판 사진 견본 시험 (${run.model}, ${results.length}장${all ? '' : ', 일부만'})`,
    '',
    '| 견본 | 이름·정가 | 지어낸 줄 | 소제목 줄 | 순서 | 소요 시간 | 추가 요금 | 초 | 틀린 곳 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map(({ id, seconds, score }) => {
      const cells =
        score.kind === 'notMenu'
          ? [score.notMenuOk ? '읽지 못함 ✅' : '읽음 ❌', '-', '-', '-', '-', '-']
          : [
              `${score.rowsRight}/${score.rows}`,
              String(score.invented.length),
              String(score.headingRows.length),
              score.orderOk ? '맞음' : '다름',
              `${score.durationsRight}/${score.durations}`,
              score.options === 0 ? '-' : `${score.optionsRight}/${score.options}`,
            ];
      const wrong = [
        ...score.invented.map((text) => `지어냄: ${text}`),
        ...score.headingRows.map((name) => `소제목 '${name}'을 메뉴 줄로 읽음`),
        ...score.mistakes,
      ].join('<br>');
      return `| ${id} | ${cells.join(' | ')} | ${seconds.toFixed(1)} | ${wrong || '-'} |`;
    }),
    '',
    `- 이름·정가: ${summary.rowsRight}/${summary.rows} (${percent(summary.namePriceRate)}, 기준 ${percent(MENU_SAMPLE_PASS.namePriceRate)} 이상)`,
    `- 지어낸 줄: ${summary.invented}개 (기준 ${MENU_SAMPLE_PASS.invented}개)`,
    `- 소제목을 메뉴 줄로 읽음: ${summary.headingRows}줄 (기록만, 지어낸 줄과 따로 셈)`,
    `- 메뉴판이 아닌 사진: ${summary.notMenuRight}/${summary.notMenu} '읽지 못함'`,
    `- 소요 시간 ${percent(summary.durationRate)}, 추가 요금 ${percent(summary.optionRate)}, 순서가 다른 견본 ${summary.orderOff}장 (기록만)`,
    `- 부른 횟수 ${usage.calls}번(실패 ${usage.failed}), 토큰 입력 ${usage.inputTokens.toLocaleString('ko-KR')}·출력 ${usage.outputTokens.toLocaleString('ko-KR')}`,
    `- 통과: ${all ? (summary.passed ? '✅ 통과' : '❌ 기준 못 넘음') : '일부만 돌려서 판단하지 않아요(AI_SAMPLE_COUNT=all)'}`,
    '',
    '### 업종별',
    '',
    ...tradeTable(),
  ];
  return lines.join('\n');
}

describe(`메뉴판 사진 견본 시험 (S-109, ${run.model})`, () => {
  for (const sample of samples) {
    it(`${sample.id}: ${sample.about}`, async () => {
      const started = Date.now();
      // 메뉴판 하나를 나눠 찍은 견본은 원장님이 여러 장을 고른 것처럼 한 장씩 읽어 차례대로 잇는다(S-109 '여러 장이면 고른 순서대로')
      const items: ReadMenuItem[] = [];
      let failed: string | null = null;
      for (const file of sample.files) {
        if (file.mediaType === 'application/pdf')
          throw new Error(`${sample.id}: 메뉴판 견본은 사진만 돼요`);
        const photo = { bytes: file.bytes, mediaType: file.mediaType satisfies UploadContentType };
        const result = await read(photo, sample.expect.category, 'ai-sample');
        if (result.ok) items.push(...result.data);
        else failed ??= result.error.code;
      }
      const readAll =
        items.length > 0 || failed === null
          ? ({ ok: true, items } as const)
          : ({ ok: false, code: failed } as const);
      const score = scoreMenuSample(sample.expect, readAll);
      results.push({
        id: sample.id,
        about: sample.about,
        seconds: (Date.now() - started) / 1000,
        score,
      });
      expect(score.kind).toBeDefined();
    });
  }

  it('결과표와 통과 기준', () => {
    const text = report();
    console.log(`\n${text}\n`);
    if (process.env.AI_SAMPLE_REPORT) writeFileSync(process.env.AI_SAMPLE_REPORT, `${text}\n`);
    if (all) expect(summarizeMenuSamples(results.map((result) => result.score)).passed).toBe(true);
    else expect(results.length).toBe(samples.length);
  });
});

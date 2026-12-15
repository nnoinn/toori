// AI 읽기 견본 시험(S-109 메뉴판·A-115 등록증, 12/13 nnoinn #851)의 같이 쓰는 부분(연결 30, #756).
// - 견본은 tests/ai-samples/<목적>/에 파일(사진·PDF)과 같은 이름의 정답(.json: about·files·expect)으로 둔다. expect만 목적마다 다르다
// - 진짜 AI를 부르는 시험이라 npm test·GitHub 검사에서는 돌지 않는다. npm run ai-samples(vitest.ai-samples.config.ts)로만 돈다
// - 견본 20~30장이 원장님 한도에 걸리지 않게 한도는 세지 않고, 부른 기록은 DB가 아니라 결과표(calls)에 모은다
// - 비용 안전장치: 기본은 앞의 3장만(AI_SAMPLE_COUNT=all이면 모두), 고른 것만 AI_SAMPLE_ONLY=01,05. 모델은 AI_MODEL_OVERRIDE(기술 가이드 2장)
import 'server-only';

import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

import type { AiCallPurpose } from '@/db/schema/logs';
import type { AiModel } from '@/server/policy/ai';
import type { BusinessDocContentType } from '@/server/policy/upload';

import type { AiCallRecord } from './ai-calls-store';
import {
  type AiFile,
  type CallModel,
  chooseAiModel,
  createClaudeCaller,
  type ReadFilesInput,
  readFilesWith,
  type ReadFilesWithAi,
} from './read-files';

/** 견본 한 장. expect는 목적마다 다른 정답이다 */
export type AiSample<E> = { id: string; about: string; files: AiFile[]; expect: E };

/** 몇 장을 돌릴지. only가 있으면 count는 보지 않는다 */
export type SampleSelection = { count: number; only: string[] };

/** 따로 정하지 않으면 앞의 몇 장만 돌린다(팀 규칙: 진짜 AI는 3~5개부터, 11/30 nnoinn) */
export const DEFAULT_SAMPLE_COUNT = 3;

type SampleEnv = Partial<
  Record<
    | 'AI_SAMPLE_COUNT'
    | 'AI_SAMPLE_ONLY'
    | 'AI_MODEL_OVERRIDE'
    | 'ANTHROPIC_API_KEY'
    | 'CI'
    | 'VERCEL'
    | 'NODE_ENV',
    string
  >
>;

const MEDIA_TYPES: Record<string, BusinessDocContentType> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

/** 환경변수에서 몇 장을 돌릴지 읽는다. AI_SAMPLE_COUNT=all이면 모두 */
export function sampleSelectionFromEnv(env: SampleEnv): SampleSelection {
  const only = (env.AI_SAMPLE_ONLY ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const raw = env.AI_SAMPLE_COUNT?.trim();
  if (raw === 'all') return { count: Number.POSITIVE_INFINITY, only };
  const count = Number(raw);
  return { count: Number.isInteger(count) && count > 0 ? count : DEFAULT_SAMPLE_COUNT, only };
}

/** 견본 id 중 이번에 돌릴 것. only는 id 앞부분(예: "01")이나 전체 id로 고른다 */
export function pickSamples(ids: string[], selection: SampleSelection): string[] {
  const sorted = [...ids].sort();
  if (selection.only.length > 0) {
    return sorted.filter((id) =>
      selection.only.some((only) => id === only || id.startsWith(`${only}-`)),
    );
  }
  return sorted.slice(0, selection.count);
}

/** 견본 폴더에서 고른 견본을 읽는다. 정답 파일의 files는 같은 폴더의 파일 이름이다 */
export function loadAiSamples<E>(dir: string, selection: SampleSelection): AiSample<E>[] {
  const ids = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length));
  return pickSamples(ids, selection).map((id) => {
    const answer = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as {
      about: string;
      files: string[];
      expect: E;
    };
    const files = answer.files.map((file): AiFile => {
      const mediaType = MEDIA_TYPES[extname(file).toLowerCase()];
      if (!mediaType) throw new Error(`견본 ${id}: 읽을 수 없는 파일 종류예요(${file})`);
      return { bytes: new Uint8Array(readFileSync(join(dir, file))), mediaType };
    });
    return { id, about: answer.about, files, expect: answer.expect };
  });
}

/** 견본 시험을 돌려도 되는지. GitHub 검사·Vercel에서는 막고, 키가 없으면 알려 준다 */
export function assertSampleRunAllowed(env: SampleEnv): void {
  if (env.CI || env.VERCEL)
    throw new Error('견본 시험은 진짜 AI를 불러서 GitHub 검사·Vercel에서는 돌리지 않아요');
  if (!env.ANTHROPIC_API_KEY?.trim()) {
    throw new Error(
      'ANTHROPIC_API_KEY가 없어요. .env.local에 키가 있는지 확인해 주세요(값은 단톡방으로 받아요)',
    );
  }
}

/**
 * 견본 시험용 읽기. 공통 함수 본체(readFilesWith)를 그대로 쓰되 한도는 세지 않고, 부른 기록은 calls에 모은다.
 * 모델은 로컬 시험과 같다(가장 싼 모델, AI_MODEL_OVERRIDE=sonnet이면 Sonnet). callModel은 테스트가 가짜를 넘긴다.
 * 2차 확인(등록증, #857)처럼 모델을 정해 두고 읽을 때만 model을 넘긴다
 */
export function createSampleReadFiles<T>(
  purpose: AiCallPurpose,
  env: SampleEnv,
  callModel: CallModel = createClaudeCaller(env.ANTHROPIC_API_KEY ?? ''),
  model: AiModel = chooseAiModel(purpose, {
    AI_MODEL_OVERRIDE: env.AI_MODEL_OVERRIDE,
    NODE_ENV: 'development',
    CI: env.CI,
    VERCEL: env.VERCEL,
  }),
): { readFiles: ReadFilesWithAi<T>; model: string; calls: AiCallRecord[] } {
  const calls: AiCallRecord[] = [];
  const readFiles: ReadFilesWithAi<T> = (input: ReadFilesInput<T>) =>
    readFilesWith(
      {
        model,
        callModel,
        countCalls: async () => ({ monthTotal: 0, ownerMonth: 0, ownerDay: 0 }),
        recordCall: async (record) => {
          calls.push(record);
        },
      },
      input,
    );
  return { readFiles, model, calls };
}

/** 부른 횟수와 토큰 합 */
export function sumCalls(calls: AiCallRecord[]): {
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
} {
  return {
    calls: calls.length,
    failed: calls.filter((call) => !call.ok).length,
    inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
  };
}

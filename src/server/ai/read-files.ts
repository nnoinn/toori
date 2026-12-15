// AI 파일 읽기 공통 함수 readFilesWithAi (연결 30, #756 12/6, A-115 #660). 서버에서만 부른다.
// 사진·PDF를 Claude API로 읽어 쓰는 쪽이 준 모양(zod)으로 돌려준다. 메뉴판 사진(S-109, 정민석)과 사업자등록증(A-115)이 쓴다.
// 비용 안전장치(기술 가이드 2장 'AI 비용 안전장치')는 모두 여기서 막는다. 숫자는 src/server/policy/ai.ts에 있다.
// - 키(ANTHROPIC_API_KEY)가 없으면 부르지 않고 AI_UNAVAILABLE
// - 운영(VERCEL_ENV=production)이 아니면 가장 싼 모델만 쓴다. 로컬 시험에서만 AI_MODEL_OVERRIDE로 바꿀 수 있다(chooseAiModel)
// - 2차 확인(recheckReaderFor)은 정책값에 2차 모델이 있는 목적에서, 운영에서만 한다. 쓰는 쪽이 첫 결과를 보고 한 번만 부른다
// - 파일 5장·답 토큰(max_tokens)·한도를 넘지 않는다. 한도는 ai_calls 줄 수로 센다(ai-calls-store.ts)
// - 실패하면 한 번만 다시 부른다(거절·잘린 답은 다시 불러도 같아서 부르지 않는다). SDK가 저절로 다시 부르는 것은 끈다(maxRetries: 0)
// - 실제로 부를 때마다 ai_calls에 모델·토큰·성공 여부를 한 줄 남긴다(다시 부르기도 따로 한 줄)
// 사람이 누를 때(사진 올리기, 입점 신청 저장) 한 번만 부른다. 화면을 그릴 때나 반복문·예약 작업에서 부르지 않는다.
// 자동 테스트는 진짜 AI를 부르지 않는다. 테스트 설정이 키를 비우고(vitest.config.mts), 테스트는 readFilesWith에 가짜 callModel을 넘긴다.

import 'server-only';

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';

import { getDb } from '@/db';
import type { AiCallPurpose } from '@/db/schema/logs';
import { fail, ok, type Result } from '@/lib/result';
import {
  AI_EFFORT,
  AI_LIMITS,
  AI_MAX_FILES,
  AI_MAX_RETRIES,
  AI_MAX_TOKENS,
  AI_MODEL_BY_PURPOSE,
  AI_MODELS,
  AI_RECHECK_MODEL_BY_PURPOSE,
  AI_TEST_MODEL,
  AI_TIMEOUT_MS,
  type AiModel,
  type AiModelName,
  BUSINESS_DOC_ALLOWED_TYPES,
  type BusinessDocContentType,
  UPLOAD_MAX_BYTES,
} from '@/server/policy';

import { type AiCallCounts, type AiCallRecord, countAiCalls, insertAiCall } from './ai-calls-store';

/** 실패 코드와 문구(#756). 쓰는 쪽이 자기 화면 문구로 바꿔 보여 준다(메뉴판은 "직접 입력해 주세요") */
export const AI_ERRORS = {
  /** 읽지 못함: 답이 모양과 다름, 답이 잘림, 파일이 비었음 */
  AI_UNREADABLE: '파일을 읽지 못했어요',
  /** 한도 초과: 월·하루 한도, 파일 수·크기 */
  AI_LIMIT: 'AI 읽기 한도를 넘었어요',
  /** 지금 쓸 수 없음: 키 없음, API 오류 */
  AI_UNAVAILABLE: '지금은 AI로 읽을 수 없어요',
} as const;
export type AiErrorCode = keyof typeof AI_ERRORS;

/** 읽을 파일. 사진(jpeg·png·webp)이나 PDF, 한 장에 올리기 한도(UPLOAD_MAX_BYTES)까지 */
export type AiFile = { bytes: Uint8Array; mediaType: BusinessDocContentType };

export type ReadFilesInput<T> = {
  /** 기록·한도를 나누는 용도 */
  purpose: AiCallPurpose;
  /** 부르게 한 원장님(owners.id). 원장님마다 한도를 세고 기록에 남긴다(12/8 #756 모양에 더함) */
  ownerId: string;
  /** AI_MAX_FILES장까지 */
  files: AiFile[];
  /** 무엇을 읽을지(쓰는 쪽이 만든다) */
  instruction: string;
  /**
   * 돌려받을 모양. Claude API 구조화 응답으로 이 모양을 지키게 하고, 받은 답도 다시 검사한다.
   * API는 최소·최대·길이 같은 제약을 빼고 받으므로 기본 모양(글자·숫자·null·목록·묶음)만 쓰는 것이 좋다
   */
  schema: z.ZodType<T>;
};

export type ReadFilesWithAi<T> = (
  input: ReadFilesInput<T>,
) => Promise<Result<{ value: T; model: string }>>;

/** 모델을 한 번 부른 결과. 답을 받았으면 answer, API 오류·시간 초과면 error */
export type AiCallOutcome =
  | {
      kind: 'answer';
      /** 답 글(JSON). 글 블록이 없으면 null */
      text: string | null;
      stopReason: string | null;
      inputTokens: number;
      outputTokens: number;
    }
  | { kind: 'error'; retryable: boolean };

export type AiCallRequest = {
  model: AiModel;
  maxTokens: number;
  files: AiFile[];
  instruction: string;
  schema: z.ZodType<unknown>;
};

export type CallModel = (request: AiCallRequest) => Promise<AiCallOutcome>;

/** readFilesWith가 쓰는 바깥 것. 테스트는 가짜를 넘긴다 */
export type ReadFilesDeps = {
  model: AiModel;
  callModel: CallModel;
  countCalls: (purpose: AiCallPurpose, ownerId: string) => Promise<AiCallCounts>;
  recordCall: (record: AiCallRecord) => Promise<void>;
};

/** Claude API 주소. 셸에 다른 주소(ANTHROPIC_BASE_URL)가 있어도 쓰지 않는다 */
const ANTHROPIC_API_URL = 'https://api.anthropic.com';

/** AI 읽기를 쓸 수 있는지(키가 있는지). 화면이 [사진으로 등록] 같은 버튼을 보일지 정할 때 쓴다. 한도는 부를 때 센다 */
export function isAiAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/**
 * AI로 파일을 읽는다(연결 30). 키가 없으면 부르지 않는다.
 * 성공하면 읽은 값(value)과 쓴 모델(model)을 준다. 실패 code는 AI_UNREADABLE·AI_LIMIT·AI_UNAVAILABLE이다
 */
export async function readFilesWithAi<T>(
  input: ReadFilesInput<T>,
): Promise<Result<{ value: T; model: string }>> {
  return readWithModel(chooseAiModel(input.purpose), input);
}

/**
 * 2차 확인용 읽기 함수. 첫 결과가 걸렸을 때 더 좋은 모델로 한 번 더 읽는다(등록증, 12/15 nnoinn #857).
 * 운영이 아니거나 2차 모델이 없는 목적이면 null이고, 그때는 다시 읽지 않는다. 한도와 기록은 첫 읽기와 같다(부를 때마다 한 번)
 */
export function recheckReaderFor<T>(
  purpose: AiCallPurpose,
  env: ModelEnv = process.env,
): ReadFilesWithAi<T> | null {
  const model = chooseRecheckModel(purpose, env);
  return model && ((input) => readWithModel(model, input));
}

async function readWithModel<T>(
  model: AiModel,
  input: ReadFilesInput<T>,
): Promise<Result<{ value: T; model: string }>> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return aiFail('AI_UNAVAILABLE');
  const db = getDb();
  const now = new Date();
  return readFilesWith(
    {
      model,
      callModel: createClaudeCaller(apiKey),
      countCalls: (purpose, ownerId) => countAiCalls(db, { purpose, ownerId, now }),
      recordCall: (record) => insertAiCall(db, record),
    },
    input,
  );
}

/** readFilesWithAi의 본체. 파일·한도를 확인하고, 부르고, 답을 검사하고, 부를 때마다 기록한다 */
export async function readFilesWith<T>(
  deps: ReadFilesDeps,
  input: ReadFilesInput<T>,
): Promise<Result<{ value: T; model: string }>> {
  const fileError = checkFiles(input.files);
  if (fileError) return aiFail(fileError);

  // 다시 부르기도 한 번으로 센다. 남은 횟수보다 많이 부르지 않는다
  const counts = await deps.countCalls(input.purpose, input.ownerId);
  const attempts = Math.min(1 + AI_MAX_RETRIES, remainingCalls(input.purpose, counts));
  if (attempts <= 0) return aiFail('AI_LIMIT');

  let lastError: AiErrorCode = 'AI_UNAVAILABLE';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const outcome = await deps.callModel({
      model: deps.model,
      maxTokens: AI_MAX_TOKENS[input.purpose],
      files: input.files,
      instruction: input.instruction,
      schema: input.schema,
    });
    const judged = judgeOutcome(outcome, input.schema);
    await deps.recordCall({
      purpose: input.purpose,
      ownerId: input.ownerId,
      model: deps.model,
      ok: judged.ok,
      error: judged.ok ? null : judged.error,
      inputTokens: outcome.kind === 'answer' ? outcome.inputTokens : 0,
      outputTokens: outcome.kind === 'answer' ? outcome.outputTokens : 0,
    });
    if (judged.ok) return ok({ value: judged.value, model: deps.model });
    lastError = judged.error;
    if (!judged.retry) break;
  }
  return aiFail(lastError);
}

/** 파일 수·형식·크기. 없거나 빈 파일은 읽지 못함, 많거나 큰 파일은 한도 초과(#756) */
function checkFiles(files: AiFile[]): AiErrorCode | null {
  if (files.length === 0) return 'AI_UNREADABLE';
  if (files.length > AI_MAX_FILES) return 'AI_LIMIT';
  for (const file of files) {
    if (!(BUSINESS_DOC_ALLOWED_TYPES as readonly string[]).includes(file.mediaType)) {
      return 'AI_UNREADABLE';
    }
    if (file.bytes.length === 0) return 'AI_UNREADABLE';
    if (file.bytes.length > UPLOAD_MAX_BYTES) return 'AI_LIMIT';
  }
  return null;
}

/** 이번 달·오늘 더 부를 수 있는 횟수. 모든 원장님 합계 월·원장님 한 명의 월·하루 한도 중 가장 적은 것 */
export function remainingCalls(purpose: AiCallPurpose, counts: AiCallCounts): number {
  const limits = AI_LIMITS[purpose];
  const left = [limits.monthTotal - counts.monthTotal, limits.ownerMonth - counts.ownerMonth];
  if (limits.ownerDay !== null) left.push(limits.ownerDay - counts.ownerDay);
  return Math.max(0, Math.min(...left));
}

type Judged<T> = { ok: true; value: T } | { ok: false; error: AiErrorCode; retry: boolean };

/**
 * 한 번 부른 결과를 판단한다.
 * - API 오류: 지금 쓸 수 없음. 잠깐 생긴 오류(연결·시간 초과·과부하)만 다시 부른다
 * - 거절(refusal): 읽지 못함. 같은 파일을 다시 보내도 거절하므로 다시 부르지 않는다
 * - 답이 잘림(max_tokens): 읽지 못함. 같은 토큰 한도로 다시 불러도 또 잘리므로 다시 부르지 않는다(#801 리뷰)
 * - 답이 JSON이 아니거나 모양과 다름: 읽지 못함. 한 번 다시 부른다
 */
export function judgeOutcome<T>(outcome: AiCallOutcome, schema: z.ZodType<T>): Judged<T> {
  if (outcome.kind === 'error') {
    return { ok: false, error: 'AI_UNAVAILABLE', retry: outcome.retryable };
  }
  if (outcome.stopReason === 'refusal') return { ok: false, error: 'AI_UNREADABLE', retry: false };
  if (outcome.stopReason === 'max_tokens')
    return { ok: false, error: 'AI_UNREADABLE', retry: false };
  if (outcome.text === null) return { ok: false, error: 'AI_UNREADABLE', retry: true };
  let parsed: unknown;
  try {
    parsed = JSON.parse(outcome.text);
  } catch {
    return { ok: false, error: 'AI_UNREADABLE', retry: true };
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) return { ok: false, error: 'AI_UNREADABLE', retry: true };
  return { ok: true, value: checked.data };
}

type ModelEnv = Partial<
  Record<'VERCEL_ENV' | 'VERCEL' | 'CI' | 'NODE_ENV' | 'AI_MODEL_OVERRIDE', string>
>;

/**
 * 이번에 쓸 모델.
 * - 운영(VERCEL_ENV=production): 목적마다 정책값(AI_MODEL_BY_PURPOSE)
 * - 그 밖(미리보기·로컬·테스트): 가장 싼 모델(AI_TEST_MODEL)
 * - 로컬 시험에서 Sonnet과 비교할 때(#660 12/7 nnoinn): 내 컴퓨터의 npm run dev나 시험 명령(NODE_ENV=development)이고
 *   Vercel(VERCEL)·GitHub 검사(CI)가 아닐 때만 AI_MODEL_OVERRIDE=sonnet|haiku를 따른다. 그 밖에서는 이 값을 무시한다
 */
export function chooseAiModel(purpose: AiCallPurpose, env: ModelEnv = process.env): AiModel {
  if (env.VERCEL_ENV === 'production') return AI_MODEL_BY_PURPOSE[purpose];
  const override = env.AI_MODEL_OVERRIDE;
  if (override && isLocalDev(env) && Object.hasOwn(AI_MODELS, override)) {
    return AI_MODELS[override as AiModelName];
  }
  return AI_TEST_MODEL;
}

/**
 * 2차 확인에 쓸 모델. 운영에서만 정책값(AI_RECHECK_MODEL_BY_PURPOSE)이다.
 * 그 밖에서는 가장 싼 모델만 쓰는 규칙이라 같은 모델로 두 번 읽게 되므로 다시 읽지 않는다(null)
 */
export function chooseRecheckModel(
  purpose: AiCallPurpose,
  env: ModelEnv = process.env,
): AiModel | null {
  return env.VERCEL_ENV === 'production' ? AI_RECHECK_MODEL_BY_PURPOSE[purpose] : null;
}

function isLocalDev(env: ModelEnv): boolean {
  return env.NODE_ENV === 'development' && !env.VERCEL && !env.CI;
}

/** 파일을 API가 받는 블록으로. 사진은 image, PDF는 document이고 지시문은 맨 뒤에 둔다 */
export function toContentBlocks(
  files: AiFile[],
  instruction: string,
): Anthropic.ContentBlockParam[] {
  const blocks: Anthropic.ContentBlockParam[] = files.map((file) => {
    const data = Buffer.from(file.bytes).toString('base64');
    return file.mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: file.mediaType, data } }
      : { type: 'image', source: { type: 'base64', media_type: file.mediaType, data } };
  });
  blocks.push({ type: 'text', text: instruction });
  return blocks;
}

/** 잠깐 생긴 오류인지. 연결·시간 초과(408)·충돌(409)·요청 많음(429)·서버 오류(5xx, 과부하 529 포함)만 다시 부른다 */
export function isRetryableAiError(error: unknown): boolean {
  if (error instanceof Anthropic.APIConnectionError) return true;
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0;
    return status === 408 || status === 409 || status === 429 || status >= 500;
  }
  return false;
}

/**
 * 진짜 Claude API를 부르는 함수. 다시 부르기는 readFilesWith가 하므로 SDK의 다시 부르기는 끈다.
 * fetch는 테스트가 네트워크 대신 정해 둔 응답을 돌려줄 때만 넘긴다
 */
export function createClaudeCaller(apiKey: string, fetch?: typeof globalThis.fetch): CallModel {
  const client = new Anthropic({
    apiKey,
    baseURL: ANTHROPIC_API_URL,
    maxRetries: 0,
    timeout: AI_TIMEOUT_MS,
    fetch,
  });
  return async (request) => {
    try {
      // parse()는 모양이 틀리면 토큰 수까지 버리고 오류를 내서, create()로 받고 judgeOutcome이 검사한다
      const message = await client.messages.create({
        model: request.model,
        max_tokens: request.maxTokens,
        output_config: { effort: AI_EFFORT, format: zodOutputFormat(request.schema) },
        messages: [{ role: 'user', content: toContentBlocks(request.files, request.instruction) }],
      });
      const textBlock = message.content.find(
        (block): block is Anthropic.TextBlock => block.type === 'text',
      );
      return {
        kind: 'answer',
        text: textBlock?.text ?? null,
        stopReason: message.stop_reason,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      };
    } catch (error) {
      const retryable = isRetryableAiError(error);
      // 키·내용은 남기지 않고 오류 종류만 남긴다
      console.error('[ai] Claude API 오류', {
        name: error instanceof Error ? error.name : typeof error,
        status: error instanceof Anthropic.APIError ? error.status : undefined,
        retryable,
      });
      return { kind: 'error', retryable };
    }
  };
}

function aiFail(code: AiErrorCode): Result<never> {
  return fail(code, AI_ERRORS[code]);
}

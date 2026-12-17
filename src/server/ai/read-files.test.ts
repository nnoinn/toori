// AI 파일 읽기 공통 함수(연결 30) 테스트. 진짜 AI를 부르지 않는다: 가짜 callModel, 정해 둔 응답을 주는 가짜 fetch를 쓴다.

import Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  AI_LIMITS,
  AI_MAX_FILES,
  AI_MAX_TOKENS,
  AI_MODEL_BY_PURPOSE,
  AI_MODELS,
  AI_TEST_MODEL,
  UPLOAD_MAX_BYTES,
} from '@/server/policy';

import type { AiCallCounts, AiCallRecord } from './ai-calls-store';
import {
  type AiCallOutcome,
  type AiCallRequest,
  type AiFile,
  chooseAiModel,
  chooseRecheckModel,
  createClaudeCaller,
  isAiAvailable,
  isRetryableAiError,
  type ReadFilesInput,
  readFilesWith,
  readFilesWithAi,
  recheckReaderFor,
  toContentBlocks,
} from './read-files';

const schema = z.object({ name: z.string(), price: z.number().nullable() });
const photo: AiFile = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png' };
const input: ReadFilesInput<z.infer<typeof schema>> = {
  purpose: 'menu_photo',
  ownerId: 'owner-1',
  files: [photo],
  instruction: '메뉴를 읽어 주세요',
  schema,
};

const answer = (text: string | null, stopReason = 'end_turn'): AiCallOutcome => ({
  kind: 'answer',
  text,
  stopReason,
  inputTokens: 1200,
  outputTokens: 80,
});
const GOOD = answer(JSON.stringify({ name: '여성 커트', price: 25000 }));
const apiError = (retryable: boolean): AiCallOutcome => ({ kind: 'error', retryable });
const NO_CALLS: AiCallCounts = { monthTotal: 0, ownerMonth: 0, ownerDay: 0 };

/** 정해 둔 결과를 차례로 돌려주는 가짜 모델과, 부른 요청·남긴 기록 */
function fakeDeps(outcomes: AiCallOutcome[], counts: AiCallCounts = NO_CALLS) {
  const requests: AiCallRequest[] = [];
  const records: AiCallRecord[] = [];
  const countCalls = vi.fn(async () => counts);
  return {
    requests,
    records,
    countCalls,
    deps: {
      model: AI_MODELS.haiku,
      callModel: async (request: AiCallRequest) => {
        requests.push(request);
        const next = outcomes.shift();
        if (!next) throw new Error('정해 둔 결과보다 많이 불렀어요');
        return next;
      },
      countCalls,
      recordCall: async (record: AiCallRecord) => {
        records.push(record);
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('readFilesWithAi 키', () => {
  it('키가 없으면 AI도 DB도 부르지 않고 지금 쓸 수 없음으로 끝낸다(테스트 설정이 키를 비운다)', async () => {
    expect(process.env.ANTHROPIC_API_KEY).toBe('');
    // DATABASE_URL이 없어서 DB를 부르면 오류가 난다. 오류 없이 끝나면 DB도 부르지 않은 것이다
    expect(await readFilesWithAi(input)).toEqual({
      ok: false,
      error: { code: 'AI_UNAVAILABLE', message: '지금은 AI로 읽을 수 없어요' },
    });
  });

  it('키가 공백뿐이어도 없는 것으로 본다', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '   ');
    const result = await readFilesWithAi(input);
    expect(!result.ok && result.error.code).toBe('AI_UNAVAILABLE');
    expect(isAiAvailable()).toBe(false);
  });

  it('isAiAvailable은 키가 있을 때만 참이다(버튼을 보일지 정할 때)', () => {
    expect(isAiAvailable()).toBe(false);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    expect(isAiAvailable()).toBe(true);
  });
});

describe('readFilesWith 읽기와 기록', () => {
  it('읽은 값과 모델을 돌려주고, 부른 것을 모델·토큰과 함께 한 줄 남긴다', async () => {
    const fake = fakeDeps([GOOD]);
    expect(await readFilesWith(fake.deps, input)).toEqual({
      ok: true,
      data: { value: { name: '여성 커트', price: 25000 }, model: AI_MODELS.haiku },
    });
    expect(fake.countCalls).toHaveBeenCalledWith('menu_photo', 'owner-1');
    expect(fake.requests).toEqual([
      {
        model: AI_MODELS.haiku,
        maxTokens: AI_MAX_TOKENS.menu_photo,
        files: [photo],
        instruction: '메뉴를 읽어 주세요',
        schema,
      },
    ]);
    expect(fake.records).toEqual([
      {
        purpose: 'menu_photo',
        ownerId: 'owner-1',
        model: AI_MODELS.haiku,
        ok: true,
        error: null,
        inputTokens: 1200,
        outputTokens: 80,
      },
    ]);
  });

  it('등록증은 등록증 답 토큰 한도로 부른다', async () => {
    const fake = fakeDeps([GOOD]);
    await readFilesWith(fake.deps, { ...input, purpose: 'business_doc' });
    expect(fake.requests[0].maxTokens).toBe(AI_MAX_TOKENS.business_doc);
    expect(fake.records[0].purpose).toBe('business_doc');
  });
});

describe('readFilesWith 파일 확인', () => {
  const run = async (files: AiFile[]) => {
    const fake = fakeDeps([GOOD]);
    const result = await readFilesWith(fake.deps, { ...input, files });
    return { code: result.ok ? 'OK' : result.error.code, calls: fake.requests.length };
  };

  it('파일은 5장까지 받고, 넘으면 부르지 않고 한도 초과로 끝낸다', async () => {
    expect(await run(Array(AI_MAX_FILES).fill(photo))).toEqual({ code: 'OK', calls: 1 });
    expect(await run(Array(AI_MAX_FILES + 1).fill(photo))).toEqual({ code: 'AI_LIMIT', calls: 0 });
  });

  it('한 장이 올리기 한도보다 크면 부르지 않고 한도 초과로 끝낸다', async () => {
    const at = (size: number): AiFile => ({ bytes: new Uint8Array(size), mediaType: 'image/jpeg' });
    expect(await run([at(UPLOAD_MAX_BYTES)])).toEqual({ code: 'OK', calls: 1 });
    expect(await run([at(UPLOAD_MAX_BYTES + 1)])).toEqual({ code: 'AI_LIMIT', calls: 0 });
  });

  it('파일이 없거나, 빈 파일이거나, 받지 않는 형식이면 부르지 않고 읽지 못함으로 끝낸다', async () => {
    expect(await run([])).toEqual({ code: 'AI_UNREADABLE', calls: 0 });
    expect(await run([{ bytes: new Uint8Array(), mediaType: 'image/png' }])).toEqual({
      code: 'AI_UNREADABLE',
      calls: 0,
    });
    const gif = { bytes: new Uint8Array([1]), mediaType: 'image/gif' } as unknown as AiFile;
    expect(await run([gif])).toEqual({ code: 'AI_UNREADABLE', calls: 0 });
  });

  it('PDF도 받는다(사업자등록증)', async () => {
    expect(
      await run([{ bytes: new Uint8Array([37, 80, 68, 70]), mediaType: 'application/pdf' }]),
    ).toEqual({ code: 'OK', calls: 1 });
  });
});

describe('readFilesWith 한도', () => {
  const run = async (purpose: 'menu_photo' | 'business_doc', counts: AiCallCounts) => {
    const fake = fakeDeps([apiError(true), apiError(true)], counts);
    const result = await readFilesWith(fake.deps, { ...input, purpose });
    return { code: result.ok ? 'OK' : result.error.code, calls: fake.requests.length };
  };
  const menu = AI_LIMITS.menu_photo;
  const doc = AI_LIMITS.business_doc;

  it('모든 원장님 합계 월 한도가 차면 부르지 않는다', async () => {
    expect(await run('menu_photo', { ...NO_CALLS, monthTotal: menu.monthTotal })).toEqual({
      code: 'AI_LIMIT',
      calls: 0,
    });
    expect(await run('business_doc', { ...NO_CALLS, monthTotal: doc.monthTotal })).toEqual({
      code: 'AI_LIMIT',
      calls: 0,
    });
  });

  it('원장님 한 명의 월 한도가 차면 부르지 않는다', async () => {
    expect(await run('menu_photo', { ...NO_CALLS, ownerMonth: menu.ownerMonth })).toEqual({
      code: 'AI_LIMIT',
      calls: 0,
    });
    expect(await run('business_doc', { ...NO_CALLS, ownerMonth: doc.ownerMonth })).toEqual({
      code: 'AI_LIMIT',
      calls: 0,
    });
  });

  it('메뉴판은 원장님 한 명의 하루 한도가 차면 부르지 않고, 등록증은 하루 한도가 없다', async () => {
    expect(await run('menu_photo', { ...NO_CALLS, ownerDay: menu.ownerDay! })).toEqual({
      code: 'AI_LIMIT',
      calls: 0,
    });
    expect(await run('business_doc', { ...NO_CALLS, ownerDay: 1000 })).toEqual({
      code: 'AI_UNAVAILABLE',
      calls: 2,
    });
  });

  it('한 번만 남았으면 실패해도 다시 부르지 않는다(다시 부르기도 한 번으로 센다)', async () => {
    expect(await run('menu_photo', { ...NO_CALLS, monthTotal: menu.monthTotal - 1 })).toEqual({
      code: 'AI_UNAVAILABLE',
      calls: 1,
    });
    expect(await run('menu_photo', { ...NO_CALLS, ownerMonth: menu.ownerMonth - 1 })).toEqual({
      code: 'AI_UNAVAILABLE',
      calls: 1,
    });
    expect(await run('menu_photo', { ...NO_CALLS, ownerDay: menu.ownerDay! - 1 })).toEqual({
      code: 'AI_UNAVAILABLE',
      calls: 1,
    });
    expect(await run('menu_photo', { ...NO_CALLS, monthTotal: menu.monthTotal - 2 })).toEqual({
      code: 'AI_UNAVAILABLE',
      calls: 2,
    });
  });
});

describe('readFilesWith 다시 부르기(최대 1번)', () => {
  const run = async (outcomes: AiCallOutcome[]) => {
    const fake = fakeDeps(outcomes);
    const result = await readFilesWith(fake.deps, input);
    return { result, records: fake.records, calls: fake.requests.length };
  };

  it('잠깐 생긴 API 오류면 한 번 다시 불러서 읽는다. 두 번 다 기록한다', async () => {
    const { result, records, calls } = await run([apiError(true), GOOD]);
    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
    expect(records.map(({ ok, error, inputTokens }) => ({ ok, error, inputTokens }))).toEqual([
      { ok: false, error: 'AI_UNAVAILABLE', inputTokens: 0 },
      { ok: true, error: null, inputTokens: 1200 },
    ]);
  });

  it('두 번 다 실패하면 세 번째는 부르지 않고 지금 쓸 수 없음으로 끝낸다', async () => {
    const { result, calls } = await run([apiError(true), apiError(true), GOOD]);
    expect(!result.ok && result.error.code).toBe('AI_UNAVAILABLE');
    expect(calls).toBe(2);
  });

  it('다시 불러도 안 되는 API 오류(키 틀림·잘못된 요청)는 다시 부르지 않는다', async () => {
    const { result, records, calls } = await run([apiError(false), GOOD]);
    expect(!result.ok && result.error.code).toBe('AI_UNAVAILABLE');
    expect(calls).toBe(1);
    expect(records).toHaveLength(1);
  });

  it('거절(refusal)은 읽지 못함이고 다시 부르지 않는다. 쓴 토큰은 남긴다', async () => {
    const { result, records, calls } = await run([answer(null, 'refusal'), GOOD]);
    expect(!result.ok && result.error.code).toBe('AI_UNREADABLE');
    expect(calls).toBe(1);
    expect(records[0]).toMatchObject({ ok: false, error: 'AI_UNREADABLE', inputTokens: 1200 });
  });

  it('답이 잘리면(max_tokens) 읽지 못함이고 다시 부르지 않는다. 같은 한도로 다시 불러도 또 잘려서. 쓴 토큰은 남긴다', async () => {
    // 잘린 글이 우연히 JSON 모양이어도 잘린 답으로 본다
    for (const text of ['{"name": "여성', JSON.stringify({ name: '여성 커트', price: 25000 })]) {
      const { result, records, calls } = await run([answer(text, 'max_tokens'), GOOD]);
      expect(!result.ok && result.error.code).toBe('AI_UNREADABLE');
      expect(calls).toBe(1);
      expect(records[0]).toMatchObject({ ok: false, error: 'AI_UNREADABLE', inputTokens: 1200 });
    }
  });

  it('답이 JSON이 아니거나 비어 있으면 한 번 다시 부른다', async () => {
    const broken = answer('여성 커트 25000원');
    expect((await run([broken, GOOD])).result.ok).toBe(true);
    expect((await run([answer(null), GOOD])).result.ok).toBe(true);
    const twice = await run([broken, broken, GOOD]);
    expect(!twice.result.ok && twice.result.error.code).toBe('AI_UNREADABLE');
    expect(twice.calls).toBe(2);
  });

  it('답이 모양과 다르면 읽지 못함으로 보고 한 번 다시 부른다', async () => {
    const wrong = answer(JSON.stringify({ name: '여성 커트', price: '2만원' }));
    const { result, records, calls } = await run([wrong, wrong]);
    expect(!result.ok && result.error.code).toBe('AI_UNREADABLE');
    expect(calls).toBe(2);
    expect(records.map((record) => record.error)).toEqual(['AI_UNREADABLE', 'AI_UNREADABLE']);
  });
});

describe('2차 확인 모델 (12/15 nnoinn #857, 메뉴판 12/16 #869)', () => {
  it('운영에서만 등록증과 메뉴판을 Sonnet으로 다시 읽는다. 시험용 모델 바꾸기는 무시한다', () => {
    const production = { VERCEL_ENV: 'production', VERCEL: '1', AI_MODEL_OVERRIDE: 'haiku' };
    expect(chooseRecheckModel('business_doc', production)).toBe(AI_MODELS.sonnet);
    expect(chooseRecheckModel('menu_photo', production)).toBe(AI_MODELS.sonnet);
    expect(recheckReaderFor('business_doc', production)).toBeTypeOf('function');
    expect(recheckReaderFor('menu_photo', production)).toBeTypeOf('function');
  });

  it('운영이 아니면(미리보기·로컬·테스트) 다시 읽지 않는다', () => {
    for (const env of [
      { VERCEL_ENV: 'preview', VERCEL: '1' },
      { NODE_ENV: 'development', AI_MODEL_OVERRIDE: 'sonnet' },
      {},
    ]) {
      expect(chooseRecheckModel('business_doc', env)).toBeNull();
      expect(recheckReaderFor('business_doc', env)).toBeNull();
      expect(recheckReaderFor('menu_photo', env)).toBeNull();
    }
  });

  it('2차 확인도 키가 없으면 부르지 않고 AI_UNAVAILABLE', async () => {
    const reader = recheckReaderFor<z.infer<typeof schema>>('business_doc', {
      VERCEL_ENV: 'production',
    });
    expect(await reader?.(input)).toMatchObject({ ok: false, error: { code: 'AI_UNAVAILABLE' } });
  });
});

describe('chooseAiModel 모델 고르기', () => {
  it('운영은 목적마다 정책값 모델을 쓰고, 시험용 모델 바꾸기는 무시한다', () => {
    for (const purpose of ['menu_photo', 'business_doc'] as const) {
      expect(chooseAiModel(purpose, { VERCEL_ENV: 'production', VERCEL: '1' })).toBe(
        AI_MODEL_BY_PURPOSE[purpose],
      );
      expect(
        chooseAiModel(purpose, {
          VERCEL_ENV: 'production',
          NODE_ENV: 'development',
          AI_MODEL_OVERRIDE: 'sonnet',
        }),
      ).toBe(AI_MODEL_BY_PURPOSE[purpose]);
    }
  });

  it('운영이 아니면 가장 싼 모델만 쓴다', () => {
    expect(AI_TEST_MODEL).toBe(AI_MODELS.haiku);
    expect(chooseAiModel('business_doc', { VERCEL_ENV: 'preview', VERCEL: '1' })).toBe(
      AI_TEST_MODEL,
    );
    expect(chooseAiModel('business_doc', { NODE_ENV: 'development' })).toBe(AI_TEST_MODEL);
    expect(chooseAiModel('menu_photo', {})).toBe(AI_TEST_MODEL);
  });

  it('내 컴퓨터(NODE_ENV=development, Vercel·CI 아님)에서만 AI_MODEL_OVERRIDE로 Sonnet과 비교할 수 있다', () => {
    const local = { NODE_ENV: 'development', AI_MODEL_OVERRIDE: 'sonnet' };
    expect(chooseAiModel('business_doc', local)).toBe(AI_MODELS.sonnet);
    expect(chooseAiModel('business_doc', { ...local, AI_MODEL_OVERRIDE: 'haiku' })).toBe(
      AI_MODELS.haiku,
    );
    expect(chooseAiModel('business_doc', { ...local, VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(
      AI_TEST_MODEL,
    );
    expect(chooseAiModel('business_doc', { ...local, CI: 'true' })).toBe(AI_TEST_MODEL);
    expect(chooseAiModel('business_doc', { ...local, NODE_ENV: 'test' })).toBe(AI_TEST_MODEL);
    expect(chooseAiModel('business_doc', { ...local, NODE_ENV: 'production' })).toBe(AI_TEST_MODEL);
  });

  it('목록에 없는 모델 이름(Opus 등)은 무시한다', () => {
    for (const name of ['opus', 'claude-opus-5-5', 'toString', '']) {
      expect(
        chooseAiModel('business_doc', { NODE_ENV: 'development', AI_MODEL_OVERRIDE: name }),
      ).toBe(AI_TEST_MODEL);
    }
  });
});

describe('toContentBlocks 보낼 블록', () => {
  it('사진은 image, PDF는 document 블록(base64)이고 지시문은 맨 뒤에 둔다', () => {
    const pdf: AiFile = { bytes: new Uint8Array([37, 80, 68, 70]), mediaType: 'application/pdf' };
    expect(toContentBlocks([photo, pdf], '읽어 주세요')).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AQID' } },
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' },
      },
      { type: 'text', text: '읽어 주세요' },
    ]);
  });
});

describe('isRetryableAiError 다시 부를 오류', () => {
  const status = (code: number) =>
    Anthropic.APIError.generate(code, { type: 'error' }, 'error', new Headers());

  it('연결 오류·시간 초과·요청 많음·서버 오류(과부하 포함)는 다시 부른다', () => {
    expect(isRetryableAiError(new Anthropic.APIConnectionError({ message: '끊김' }))).toBe(true);
    expect(isRetryableAiError(new Anthropic.APIConnectionTimeoutError())).toBe(true);
    for (const code of [408, 409, 429, 500, 529])
      expect(isRetryableAiError(status(code))).toBe(true);
  });

  it('잘못된 요청·키 틀림·권한 없음·크기 초과와 그 밖의 오류는 다시 부르지 않는다', () => {
    for (const code of [400, 401, 403, 404, 413]) {
      expect(isRetryableAiError(status(code))).toBe(false);
    }
    expect(isRetryableAiError(new Anthropic.APIUserAbortError())).toBe(false);
    expect(isRetryableAiError(new Error('다른 오류'))).toBe(false);
  });
});

describe('createClaudeCaller 진짜 API 부르기(가짜 fetch)', () => {
  const request: AiCallRequest = {
    model: AI_MODELS.haiku,
    maxTokens: 4000,
    files: [photo],
    instruction: '읽어 주세요',
    schema,
  };
  const message = {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: AI_MODELS.haiku,
    content: [{ type: 'text', text: '{"name":"여성 커트","price":25000}' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1500, output_tokens: 42 },
  };
  const respond = (status: number, body: unknown) =>
    vi.fn<typeof globalThis.fetch>(async () =>
      Response.json(body, { status, headers: { 'request-id': 'req_1' } }),
    );

  it('Claude API 주소로 모델·토큰 한도·생각 정도·답 모양·파일을 보내고, 답 글과 토큰을 돌려준다', async () => {
    const fetch = respond(200, message);
    expect(await createClaudeCaller('test-key', fetch)(request)).toEqual({
      kind: 'answer',
      text: '{"name":"여성 커트","price":25000}',
      stopReason: 'end_turn',
      inputTokens: 1500,
      outputTokens: 42,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: AI_MODELS.haiku,
      max_tokens: 4000,
      output_config: { effort: 'low', format: { type: 'json_schema' } },
      messages: [{ role: 'user', content: toContentBlocks([photo], '읽어 주세요') }],
    });
    expect(Object.keys(body.output_config.format.schema.properties)).toEqual(['name', 'price']);
  });

  it('셸에 다른 주소(ANTHROPIC_BASE_URL)가 있어도 Claude API 주소로 보낸다', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://proxy.invalid');
    const fetch = respond(200, message);
    await createClaudeCaller('test-key', fetch)(request);
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.anthropic.com/v1/messages');
  });

  it('과부하(529)는 SDK가 다시 부르지 않고 다시 부를 오류로 돌려준다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetch = respond(529, { type: 'error', error: { type: 'overloaded_error', message: '' } });
    expect(await createClaudeCaller('test-key', fetch)(request)).toEqual({
      kind: 'error',
      retryable: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('키 틀림(401)은 다시 부르지 않을 오류로 돌려준다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetch = respond(401, {
      type: 'error',
      error: { type: 'authentication_error', message: '' },
    });
    expect(await createClaudeCaller('test-key', fetch)(request)).toEqual({
      kind: 'error',
      retryable: false,
    });
  });
});

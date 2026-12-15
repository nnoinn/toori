// AI 읽기 견본 시험의 같이 쓰는 부분(연결 30, #756) 테스트. 진짜 AI를 부르지 않는다: 가짜 callModel을 넘긴다
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AI_MODELS, AI_TEST_MODEL } from '@/server/policy/ai';

import type { AiCallRequest, CallModel } from './read-files';
import {
  assertSampleRunAllowed,
  createSampleReadFiles,
  DEFAULT_SAMPLE_COUNT,
  loadAiSamples,
  pickSamples,
  sampleSelectionFromEnv,
  sumCalls,
} from './sample-run';

const IDS = ['03-c', '01-a', '02-b', '10-j', '05-e'];

describe('AI 읽기 견본 시험 같이 쓰는 부분 (연결 30)', () => {
  it('기본은 앞의 3장만 돌리고, AI_SAMPLE_COUNT로 늘리거나 all로 모두 돌린다', () => {
    expect(DEFAULT_SAMPLE_COUNT).toBe(3);
    expect(pickSamples(IDS, sampleSelectionFromEnv({}))).toEqual(['01-a', '02-b', '03-c']);
    expect(pickSamples(IDS, sampleSelectionFromEnv({ AI_SAMPLE_COUNT: '4' }))).toHaveLength(4);
    expect(pickSamples(IDS, sampleSelectionFromEnv({ AI_SAMPLE_COUNT: 'all' }))).toHaveLength(5);
    expect(pickSamples(IDS, sampleSelectionFromEnv({ AI_SAMPLE_COUNT: '0' }))).toHaveLength(3);
  });

  it('AI_SAMPLE_ONLY는 id 앞 번호나 전체 id로 고르고, 그때는 장수를 보지 않는다', () => {
    const selection = sampleSelectionFromEnv({
      AI_SAMPLE_ONLY: '10, 02-b,9',
      AI_SAMPLE_COUNT: '1',
    });
    expect(pickSamples(IDS, selection)).toEqual(['02-b', '10-j']);
    expect(pickSamples(['01-a', '010-x'], { count: 3, only: ['01'] })).toEqual(['01-a']);
  });

  it('견본 폴더의 정답 파일과 그 사진을 읽는다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-samples-'));
    writeFileSync(join(dir, '01-a.jpg'), new Uint8Array([1, 2, 3]));
    writeFileSync(
      join(dir, '01-a.json'),
      JSON.stringify({ about: '견본', files: ['01-a.jpg'], expect: { outcome: 'unreadable' } }),
    );
    writeFileSync(
      join(dir, '02-b.json'),
      JSON.stringify({ about: '고르지 않음', files: [], expect: {} }),
    );
    const samples = loadAiSamples<{ outcome: string }>(dir, { count: 1, only: [] });
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({
      id: '01-a',
      about: '견본',
      expect: { outcome: 'unreadable' },
    });
    expect(samples[0].files[0]).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      mediaType: 'image/jpeg',
    });
  });

  it('GitHub 검사·Vercel에서는 돌리지 않고, 키가 없으면 알려 준다', () => {
    expect(() => assertSampleRunAllowed({ CI: 'true', ANTHROPIC_API_KEY: 'k' })).toThrow(
      'GitHub 검사',
    );
    expect(() => assertSampleRunAllowed({ VERCEL: '1', ANTHROPIC_API_KEY: 'k' })).toThrow('Vercel');
    expect(() => assertSampleRunAllowed({ ANTHROPIC_API_KEY: ' ' })).toThrow('ANTHROPIC_API_KEY');
    expect(() => assertSampleRunAllowed({ ANTHROPIC_API_KEY: 'k' })).not.toThrow();
  });

  it('모델은 가장 싼 모델이고 AI_MODEL_OVERRIDE=sonnet이면 Sonnet이다. GitHub 검사에서는 바꾸지 않는다', () => {
    const fake: CallModel = async () => ({ kind: 'error', retryable: false });
    expect(createSampleReadFiles('menu_photo', {}, fake).model).toBe(AI_TEST_MODEL);
    expect(createSampleReadFiles('menu_photo', { AI_MODEL_OVERRIDE: 'sonnet' }, fake).model).toBe(
      AI_MODELS.sonnet,
    );
    expect(
      createSampleReadFiles('menu_photo', { AI_MODEL_OVERRIDE: 'sonnet', CI: 'true' }, fake).model,
    ).toBe(AI_TEST_MODEL);
    // 2차 확인 시험(등록증)은 정책값의 2차 모델을 직접 넘긴다
    expect(createSampleReadFiles('business_doc', {}, fake, AI_MODELS.sonnet).model).toBe(
      AI_MODELS.sonnet,
    );
  });

  it('한도는 세지 않고 몇 번이든 부르며, 부른 기록은 DB가 아니라 calls에 모은다', async () => {
    const requests: AiCallRequest[] = [];
    const fake: CallModel = async (request) => {
      requests.push(request);
      return {
        kind: 'answer',
        text: '{"ok":true}',
        stopReason: 'end_turn',
        inputTokens: 1000,
        outputTokens: 200,
      };
    };
    const run = createSampleReadFiles<{ ok: boolean }>('menu_photo', {}, fake);
    const input = {
      purpose: 'menu_photo' as const,
      ownerId: 'ai-sample',
      files: [{ bytes: new Uint8Array([1]), mediaType: 'image/jpeg' as const }],
      instruction: '읽어 주세요',
      schema: z.object({ ok: z.boolean() }),
    };
    for (let time = 0; time < 25; time += 1) {
      const read = await run.readFiles(input);
      expect(read.ok).toBe(true);
    }
    expect(requests).toHaveLength(25);
    expect(sumCalls(run.calls)).toEqual({
      calls: 25,
      failed: 0,
      inputTokens: 25000,
      outputTokens: 5000,
    });
  });
});

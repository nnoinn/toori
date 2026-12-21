// 등록증 다시 가리기 (A-115 '가리기 대기', AIREVIEW-12, #907). 예약 작업(/api/cron/business-doc-waits)이 10분마다 한 번 부른다.
//   1. 이제 쓰이지 않는 대기 파일(승인 전 샵이 그 뒤에 다른 등록증을 저장함)을 지운다
//   2. 7일이 지나도 가리지 못한 파일은 그만두고 원본을 지운다
//   3. 다시 할 때가 된 파일 하나를 AI로 다시 본다. 없으면 한도 때문에 기다리는 것 중 한도가 다시 생긴 하나를 본다
//      (운영자가 한도를 올리면 다음 달까지 기다리지 않는다)
//   4. 그만둔 샵의 원장님에게 다시 발급해 달라고 알린다
// 예약 작업에서 AI를 부르지 않는 규칙(기술 가이드 2장 'AI 비용 안전장치')의 예외다(12/20 nnoinn, #907).
// 비용을 막는 것: 한 번에 파일 하나, AI 오류는 파일마다 다섯 번까지(BUSINESS_DOC_WAIT_RETRY_HOURS), 등록증 한도(AI_LIMITS)에 같이 센다.
// AI 입점 심사는 다시 하지 않는다. 심사를 못 한 신청은 운영자 확인으로 넘어가 있고, 여기서는 가리기만 한다.

import 'server-only';

import type { getDb } from '@/db';
import { addHours } from '@/lib/time';
import { countAiCalls } from '@/server/ai/ai-calls-store';
import { remainingCalls } from '@/server/ai/read-files';
import { sendDocReissueRequest } from '@/server/notifications/alerts';

import { defaultDocIntakeDeps, type DocScan, scanBusinessDoc } from './business-doc-intake';
import {
  claimDocWait,
  type ClaimedDoc,
  type DocReissue,
  dropStaleDocWait,
  finishDocWait,
  giveUpDocWait,
  postponeDocWait,
  readDocReissues,
  readExpiredDocWaits,
  readLimitedDocWaits,
  readStaleDocWaits,
  type WaitingDoc,
} from './business-doc-wait-retry-store';

type Db = ReturnType<typeof getDb>;

/** 한 번 돌 때 AI를 부르지 않는 정리를 하는 파일 수. 남으면 다음 실행(10분 뒤)이 이어서 한다 */
const CLEANUP_BATCH = 20;

/** 그만둔 뒤 이 시간 안에는 실행마다 알림이 남았는지 다시 맞춘다. 같은 알림은 한 번만 간다 */
const REISSUE_NOTICE_HOURS = 1;

/** 실행 한 번의 처리 개수(cron_runs.summary). 값을 더하면 운영자 예약 작업 화면 이름표도 고친다 */
export type DocWaitRunSummary = {
  /** AI로 다시 본 파일(한 번에 하나) */
  tried: number;
  /** 가렸거나 가릴 것이 없어서 대기를 끝냄 */
  finished: number;
  /** 이번에도 확인하지 못해 다시 기다림 */
  waiting: number;
  /** 가리지 못해서(다시 해도 같거나 7일이 지나서) 지우고 다시 발급을 안내함 */
  gaveUp: number;
  /** 이제 쓰이지 않는 대기 파일을 지움 */
  dropped: number;
  /** 오류로 처리하지 못함. 다음 실행이나 다음에 할 때 다시 한다 */
  failed: number;
};

/** 실행이 쓰는 바깥 일. 테스트는 가짜를 넘긴다 */
export type DocWaitRunDeps = {
  aiAvailable: () => boolean;
  scan: (input: { ownerId: string; path: string }) => Promise<DocScan>;
  /** 이 원장님이 등록증 한도 안에서 더 부를 수 있는 횟수 */
  callsLeft: (ownerId: string) => Promise<number>;
  /** 파일 하나를 지운다. 던지지 않는다. 지우지 못하면 매일 하는 정리(business-doc-cleanup.ts)가 지운다 */
  removeFile: (path: string) => Promise<unknown>;
  notifyReissue: (reissue: DocReissue) => Promise<void>;
};

function defaultDeps(db: Db, now: Date): DocWaitRunDeps {
  const intake = defaultDocIntakeDeps();
  return {
    aiAvailable: intake.aiAvailable,
    scan: (input) => scanBusinessDoc(input, intake),
    callsLeft: async (ownerId) =>
      remainingCalls(
        'business_doc',
        await countAiCalls(db, { purpose: 'business_doc', ownerId, now }),
      ),
    removeFile: intake.storage.remove,
    notifyReissue: (reissue) => sendDocReissueRequest(db, reissue),
  };
}

export async function retryWaitingBusinessDocs(
  db: Db,
  now: Date,
  deps: DocWaitRunDeps = defaultDeps(db, now),
): Promise<DocWaitRunSummary> {
  const summary: DocWaitRunSummary = {
    tried: 0,
    finished: 0,
    waiting: 0,
    gaveUp: 0,
    dropped: 0,
    failed: 0,
  };
  /** 파일 하나나 알림 하나가 실패해도 나머지는 이어서 한다 */
  const attempt = async (step: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      summary.failed += 1;
      console.error('[doc-wait] 실패:', step, error instanceof Error ? error.name : 'unknown');
    }
  };
  const giveUp = async (doc: WaitingDoc) => {
    if (!(await giveUpDocWait(db, doc, now))) return;
    summary.gaveUp += 1;
    await deps.removeFile(doc.path);
  };

  for (const doc of await readStaleDocWaits(db, CLEANUP_BATCH)) {
    await attempt('쓰이지 않는 파일 지우기', async () => {
      if (!(await dropStaleDocWait(db, doc))) return;
      summary.dropped += 1;
      await deps.removeFile(doc.path);
    });
  }
  for (const doc of await readExpiredDocWaits(db, now, CLEANUP_BATCH)) {
    await attempt('기한이 지난 파일 지우기', () => giveUp(doc));
  }

  // 키가 없으면 어느 환경이든 확인하지 않는다(훑지 않은 원본이 '확인 끝'이 되면 안 된다)
  const doc = deps.aiAvailable() ? await claimNext(db, now, deps) : null;
  if (doc) {
    summary.tried += 1;
    await attempt('다시 가리기', async () => {
      const outcome = await retryOne(db, now, deps, doc);
      if (outcome === 'give_up') await giveUp(doc);
      else if (outcome !== 'replaced') summary[outcome] += 1;
    });
  }

  for (const reissue of await readDocReissues(db, addHours(now, -REISSUE_NOTICE_HOURS))) {
    await attempt('다시 발급 안내', () => deps.notifyReissue(reissue));
  }
  return summary;
}

/** 다시 볼 파일 하나. 때가 된 것이 먼저이고, 없으면 한도 때문에 기다리는 것 중 지금 부를 수 있는 것 */
async function claimNext(db: Db, now: Date, deps: DocWaitRunDeps): Promise<ClaimedDoc | null> {
  const due = await claimDocWait(db, { now });
  if (due) return due;
  for (const { shopId, path, ownerId } of await readLimitedDocWaits(db, CLEANUP_BATCH)) {
    if ((await deps.callsLeft(ownerId)) <= 0) continue;
    const claimed = await claimDocWait(db, { now, doc: { shopId, path } });
    if (claimed) return claimed;
  }
  return null;
}

/**
 * 파일 하나를 다시 보고 결과를 저장한다.
 * give_up은 다시 해도 가리지 못할 파일, replaced는 보는 사이 새 등록증이 올라와서 이 결과를 쓰지 않은 것
 */
async function retryOne(
  db: Db,
  now: Date,
  deps: DocWaitRunDeps,
  doc: ClaimedDoc,
): Promise<'finished' | 'waiting' | 'give_up' | 'replaced'> {
  const scan = await deps.scan({ ownerId: doc.ownerId, path: doc.path });
  switch (scan.kind) {
    case 'checked': {
      const finished = await finishDocWait(db, doc, scan.path);
      // 바꿨으면 원본을, 바꾸지 않았으면 방금 올린 사진을 지운다. 새로 올린 사진이 없으면 지울 것도 없다
      if (scan.path !== doc.path) await deps.removeFile(finished ? doc.path : scan.path);
      return finished ? 'finished' : 'replaced';
    }
    case 'not_masked':
    case 'unreadable':
      return 'give_up';
    case 'not_downloaded':
      await postponeDocWait(db, doc, { reason: 'ai_unavailable', now });
      return 'waiting';
    case 'wait': {
      // 한도가 남았는데도 한도라고 하면(보낼 수 없을 만큼 큰 파일) 한도가 생기길 기다려도 소용없다. AI 오류처럼 횟수를 센다
      const limited = scan.reason === 'ai_limit' && (await deps.callsLeft(doc.ownerId)) <= 0;
      await postponeDocWait(db, doc, { reason: limited ? 'ai_limit' : 'ai_unavailable', now });
      return 'waiting';
    }
  }
}

// 등록증 다시 가리기 한 번(A-115 '가리기 대기', AIREVIEW-12, #907)의 순서. DB·AI·저장소는 가짜를 쓴다.
// 줄을 고르고 바꾸는 것은 business-doc-wait-retry-store.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { DocScan } from './business-doc-intake';
import type { ClaimedDoc, DocReissue, WaitingDoc } from './business-doc-wait-retry-store';
import type { DocWaitRunDeps } from './business-doc-wait-run';

vi.mock('server-only', () => ({}));

const store = vi.hoisted(() => ({
  readStaleDocWaits: vi.fn(),
  readExpiredDocWaits: vi.fn(),
  readLimitedDocWaits: vi.fn(),
  claimDocWait: vi.fn(),
  postponeDocWait: vi.fn(),
  finishDocWait: vi.fn(),
  giveUpDocWait: vi.fn(),
  dropStaleDocWait: vi.fn(),
  readDocReissues: vi.fn(),
}));
vi.mock('./business-doc-wait-retry-store', () => store);

const { retryWaitingBusinessDocs } = await import('./business-doc-wait-run');

const db = 'db' as unknown as ReturnType<typeof getDb>;
const NOW = new Date('2026-12-21T09:00:00+09:00');
const ORIGINAL = 'shops/shop-1/original.pdf';
const PAINTED = 'shops/shop-1/painted.jpg';
const DOC: ClaimedDoc = {
  shopId: 'shop-1',
  path: ORIGINAL,
  ownerId: 'owner-1',
  uploadedAt: new Date('2026-12-21T08:00:00+09:00'),
  attempts: 1,
};
const NOTHING = { tried: 0, finished: 0, waiting: 0, gaveUp: 0, dropped: 0, failed: 0 };

function deps(scan: DocScan = { kind: 'checked', path: ORIGINAL }) {
  return {
    aiAvailable: () => true,
    scan: vi.fn(async () => scan),
    callsLeft: vi.fn(async () => 50),
    removeFile: vi.fn(async () => true),
    notifyReissue: vi.fn(async () => {}),
  } satisfies DocWaitRunDeps;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store.readStaleDocWaits.mockResolvedValue([]);
  store.readExpiredDocWaits.mockResolvedValue([]);
  store.readLimitedDocWaits.mockResolvedValue([]);
  store.readDocReissues.mockResolvedValue([]);
  store.claimDocWait.mockResolvedValue(null);
  store.finishDocWait.mockResolvedValue(true);
  store.giveUpDocWait.mockResolvedValue(true);
  store.dropStaleDocWait.mockResolvedValue(true);
});

describe('retryWaitingBusinessDocs 등록증 다시 가리기', () => {
  it('기다리는 것이 없으면 AI를 부르지 않고 모두 0이다', async () => {
    const d = deps();
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual(NOTHING);
    expect(d.scan).not.toHaveBeenCalled();
    expect(d.notifyReissue).not.toHaveBeenCalled();
  });

  it('가렸으면 샵의 등록증을 가린 사진으로 바꾼 뒤에 원본을 지운다', async () => {
    store.claimDocWait.mockResolvedValueOnce(DOC);
    const d = deps({ kind: 'checked', path: PAINTED });
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({
      ...NOTHING,
      tried: 1,
      finished: 1,
    });
    expect(d.scan).toHaveBeenCalledExactlyOnceWith({ ownerId: 'owner-1', path: ORIGINAL });
    expect(store.finishDocWait).toHaveBeenCalledExactlyOnceWith(db, DOC, PAINTED);
    expect(d.removeFile).toHaveBeenCalledExactlyOnceWith(ORIGINAL);
    expect(store.finishDocWait.mock.invocationCallOrder[0]).toBeLessThan(
      d.removeFile.mock.invocationCallOrder[0],
    );
  });

  it('가릴 것이 없으면 받은 파일 그대로 쓰고 아무 파일도 지우지 않는다', async () => {
    store.claimDocWait.mockResolvedValueOnce(DOC);
    const d = deps({ kind: 'checked', path: ORIGINAL });
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toMatchObject({ finished: 1 });
    expect(store.finishDocWait).toHaveBeenCalledExactlyOnceWith(db, DOC, ORIGINAL);
    expect(d.removeFile).not.toHaveBeenCalled();
  });

  it('보는 사이 새 등록증이 올라왔으면 이 결과는 쓰지 않고 방금 만든 사진만 지운다', async () => {
    store.claimDocWait.mockResolvedValueOnce(DOC);
    store.finishDocWait.mockResolvedValue(false);
    const d = deps({ kind: 'checked', path: PAINTED });
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({ ...NOTHING, tried: 1 });
    expect(d.removeFile).toHaveBeenCalledExactlyOnceWith(PAINTED);
  });

  it.each([
    ['다시 해도 가리지 못하는 파일', { kind: 'not_masked' }],
    ['열 수 없는 파일', { kind: 'unreadable' }],
  ] as const)('%s은 7일을 기다리지 않고 바로 그만두고 지운다', async (_, scan) => {
    store.claimDocWait.mockResolvedValueOnce(DOC);
    const d = deps(scan);
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({
      ...NOTHING,
      tried: 1,
      gaveUp: 1,
    });
    expect(store.giveUpDocWait).toHaveBeenCalledExactlyOnceWith(db, DOC, NOW);
    expect(d.removeFile).toHaveBeenCalledExactlyOnceWith(ORIGINAL);
  });

  it.each([
    ['AI 오류', { kind: 'wait', reason: 'ai_unavailable' }, 50, 'ai_unavailable'],
    ['파일을 받지 못함', { kind: 'not_downloaded' }, 50, 'ai_unavailable'],
    ['한도에 걸림', { kind: 'wait', reason: 'ai_limit' }, 0, 'ai_limit'],
    // 너무 커서 보낼 수 없는 파일도 AI_LIMIT이다. 한도가 남아 있으니 10분마다 다시 고르지 않게 AI 오류처럼 센다
    ['한도가 남았는데 한도라고 함', { kind: 'wait', reason: 'ai_limit' }, 3, 'ai_unavailable'],
  ] as const)(
    '%s이면 원본을 두고 이유와 다음에 할 때를 저장한다',
    async (_, scan, left, reason) => {
      store.claimDocWait.mockResolvedValueOnce(DOC);
      const d = deps(scan);
      d.callsLeft.mockResolvedValue(left);
      expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({
        ...NOTHING,
        tried: 1,
        waiting: 1,
      });
      expect(store.postponeDocWait).toHaveBeenCalledExactlyOnceWith(db, DOC, { reason, now: NOW });
      expect(store.giveUpDocWait).not.toHaveBeenCalled();
      expect(d.removeFile).not.toHaveBeenCalled();
    },
  );

  it('때가 된 파일이 있으면 그것 하나만 본다. 한도 때문에 기다리는 것은 보지 않는다', async () => {
    store.claimDocWait.mockResolvedValue(DOC);
    const d = deps();
    await retryWaitingBusinessDocs(db, NOW, d);
    expect(d.scan).toHaveBeenCalledOnce();
    expect(store.claimDocWait).toHaveBeenCalledExactlyOnceWith(db, { now: NOW });
    expect(store.readLimitedDocWaits).not.toHaveBeenCalled();
  });

  it('때가 된 것이 없으면 한도 때문에 기다리는 것 중 지금 부를 수 있는 하나를 본다', async () => {
    store.readLimitedDocWaits.mockResolvedValue([
      { shopId: 'full', path: 'shops/full/a.pdf', ownerId: 'owner-full' },
      { shopId: 'shop-1', path: ORIGINAL, ownerId: 'owner-1' },
      { shopId: 'later', path: 'shops/later/a.pdf', ownerId: 'owner-later' },
    ]);
    store.claimDocWait.mockImplementation(async (_db: unknown, input: { doc?: WaitingDoc }) =>
      input.doc ? DOC : null,
    );
    const d = deps();
    d.callsLeft.mockImplementation(async (...[ownerId]: string[]) =>
      ownerId === 'owner-full' ? 0 : 5,
    );
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toMatchObject({ tried: 1, finished: 1 });
    expect(store.claimDocWait).toHaveBeenLastCalledWith(db, {
      now: NOW,
      doc: { shopId: 'shop-1', path: ORIGINAL },
    });
    expect(d.scan).toHaveBeenCalledOnce();
  });

  it('한도가 아직 없으면 고르지도 부르지도 않는다', async () => {
    store.readLimitedDocWaits.mockResolvedValue([
      { shopId: 'shop-1', path: ORIGINAL, ownerId: 'owner-1' },
    ]);
    const d = deps();
    d.callsLeft.mockResolvedValue(0);
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual(NOTHING);
    expect(store.claimDocWait).toHaveBeenCalledExactlyOnceWith(db, { now: NOW });
    expect(d.scan).not.toHaveBeenCalled();
  });

  it('AI 키가 없으면 대기 중인 파일을 고르지 않는다. 훑지 않은 원본이 확인 끝이 되지 않는다', async () => {
    store.claimDocWait.mockResolvedValue(DOC);
    const expired = { shopId: 'old', path: 'shops/old/a.pdf' };
    store.readExpiredDocWaits.mockResolvedValue([expired]);
    const d = { ...deps(), aiAvailable: () => false };
    // 7일이 지난 원본을 지우는 데에는 AI가 필요 없다
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({ ...NOTHING, gaveUp: 1 });
    expect(store.claimDocWait).not.toHaveBeenCalled();
    expect(d.scan).not.toHaveBeenCalled();
    expect(store.finishDocWait).not.toHaveBeenCalled();
  });

  it('7일이 지난 파일과 이제 쓰이지 않는 파일은 AI를 부르지 않고 모두 지운다', async () => {
    const stale = { shopId: 'stale', path: 'shops/stale/a.pdf' };
    const kept = { shopId: 'kept', path: 'shops/kept/a.pdf' };
    const expired = { shopId: 'old', path: 'shops/old/a.pdf' };
    store.readStaleDocWaits.mockResolvedValue([stale, kept]);
    store.readExpiredDocWaits.mockResolvedValue([expired, kept]);
    // kept는 읽은 뒤 바뀌어서(승인, 새 등록증) 지우면 안 되는 파일이다
    store.dropStaleDocWait.mockImplementation(
      async (_db: unknown, doc: WaitingDoc) => doc !== kept,
    );
    store.giveUpDocWait.mockImplementation(async (_db: unknown, doc: WaitingDoc) => doc !== kept);
    const d = deps();
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({
      ...NOTHING,
      dropped: 1,
      gaveUp: 1,
    });
    expect(d.removeFile.mock.calls).toEqual([[stale.path], [expired.path]]);
    expect(d.scan).not.toHaveBeenCalled();
  });

  it('그만둔 샵마다 다시 발급 안내를 보낸다. 앞 실행에서 보내지 못했을 수 있어 최근 1시간을 다시 본다', async () => {
    const reissue: DocReissue = {
      shopId: 'shop-1',
      ownerUserId: 'user-1',
      approved: true,
      uploadedAt: DOC.uploadedAt,
    };
    store.readDocReissues.mockResolvedValue([reissue]);
    const d = deps();
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual(NOTHING);
    expect(store.readDocReissues).toHaveBeenCalledExactlyOnceWith(
      db,
      new Date('2026-12-21T08:00:00+09:00'),
    );
    expect(d.notifyReissue).toHaveBeenCalledExactlyOnceWith(reissue);
  });

  it('이번에 그만둔 샵의 안내도 같은 실행에서 보낸다', async () => {
    store.claimDocWait.mockResolvedValueOnce(DOC);
    await retryWaitingBusinessDocs(db, NOW, deps({ kind: 'not_masked' }));
    expect(store.giveUpDocWait.mock.invocationCallOrder[0]).toBeLessThan(
      store.readDocReissues.mock.invocationCallOrder[0],
    );
  });

  it('하나가 실패해도 나머지는 이어서 하고, 실패한 수를 남긴다', async () => {
    store.readStaleDocWaits.mockResolvedValue([{ shopId: 'a', path: 'a.pdf' }]);
    store.dropStaleDocWait.mockRejectedValue(new Error('db'));
    store.claimDocWait.mockResolvedValueOnce(DOC);
    store.readDocReissues.mockResolvedValue([{ shopId: 'b' }, { shopId: 'c' }]);
    const d = deps();
    d.scan.mockRejectedValue(new Error('network'));
    d.notifyReissue.mockRejectedValueOnce(new Error('push'));
    expect(await retryWaitingBusinessDocs(db, NOW, d)).toEqual({
      ...NOTHING,
      tried: 1,
      failed: 3,
    });
    expect(d.notifyReissue).toHaveBeenCalledTimes(2);
    // 이유를 모르는 실패라 원본은 그대로 둔다
    expect(d.removeFile).not.toHaveBeenCalled();
  });
});

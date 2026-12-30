// AI 입점 심사 흐름 (A-115, #660). 서버에서만 부른다.
// 입점 신청(다시 신청 포함)을 저장한 뒤 scheduleShopReview(shopId)를 부르면, 응답을 보낸 뒤(after) 한 번 심사한다. 원장님은 기다리지 않는다.
//   1. 등록증을 AI로 읽고(키가 없으면 부르지 않음) 원장님이 적은 값과 비교한다. 운영에서는 읽은 값 때문에 걸리면 2차 모델로 한 번 더 읽는다
//      주민등록번호 뒷자리가 보이면 바로 가린 사진으로 바꿔 보관하고 원본은 지운다. 가리지 못하면 파일을 지운다(12/16 nnoinn)
//      신청할 때 등록증은 '가리기 대기'로 받아 두었다(business_doc_waits, #907). 결론이 나면 대기를 끝내고,
//      한도·AI 오류로 확인하지 못했으면 원본을 지우지 않고 대기를 이어 간다(정기 작업이 다시 가린다)
//   2. 국세청 확인·같은 사업자등록번호 샵·원장님 사정 취소·반려 이력·서비스 지역을 본다
//   3. shop_reviews에 한 줄 남기고, 모두 맞으면 운영자 승인과 같게 승인한 뒤 지금과 같은 승인 알림을 보낸다
// 하나라도 걸리면 승인 대기 그대로이고 운영자 화면에서 걸린 이유를 본다. 심사가 중간에 멈춰도 신청은 그대로다(운영자 화면에 "AI 확인 안 됨").

import 'server-only';

import { after } from 'next/server';

import { getDb } from '@/db';
import type { BusinessDocWaitReason, ShopReviewResult } from '@/db/schema/shops';
import {
  type AiFile,
  isAiAvailable,
  readFilesWithAi,
  recheckReaderFor,
} from '@/server/ai/read-files';
import { notifyShopReviewed } from '@/server/notifications/alerts';
import {
  deleteBusinessDoc,
  downloadBusinessDoc,
  replaceBusinessDoc,
} from '@/server/storage/business-doc-file';
import { DELETED_DOC_PREFIX } from '@/server/storage/paths';

import { collectShopReviewIssues, type ShopReviewFacts } from './ai-review-rules';
import { SHOP_REVIEW_AUTO_APPROVE } from '@/server/policy';

import { readShopForAiReview, saveShopReview, type ShopForAiReview } from './ai-review-store';
import { paintBoxes, prepareBusinessDoc } from './business-doc-image';
import { type BusinessDocReviewDeps, reviewBusinessDoc } from './business-doc-review';
import { clearDocWait, holdReviewedDoc } from './business-doc-wait-store';

type Db = ReturnType<typeof getDb>;

/** 심사 흐름이 쓰는 바깥 일. 테스트는 가짜를 넘긴다 */
export type ShopAiReviewDeps = BusinessDocReviewDeps & {
  db: Db;
  /** AI 키가 있는지. 없으면 등록증을 내려받지도 않는다 */
  aiAvailable: () => boolean;
  downloadDoc: (path: string) => Promise<AiFile | null>;
  /** 등록증을 가린 사진으로 바꾸고 원본을 지운다. 새 파일을 올리지 못하면 false */
  replaceDoc: (input: { shopId: string; path: string; file: AiFile }) => Promise<string | null>;
  /** 등록증 파일을 지우고 샵에는 '지움'으로 표시한다 */
  deleteDoc: (input: { shopId: string; path: string }) => Promise<void>;
  /** 아직 가리지 못한 등록증을 대기로 이어 둔다. 이 파일을 기다리는 줄이 없으면 false */
  holdDoc: (input: {
    shopId: string;
    path: string;
    reason: Exclude<BusinessDocWaitReason, 'reviewing'>;
  }) => Promise<boolean>;
  /** 가렸거나 가릴 것이 없는 등록증의 대기를 끝낸다 */
  clearWait: (input: { shopId: string; path: string }) => Promise<void>;
  /** 자동 승인했을 때 원장님에게 승인 알림(운영자 승인과 같은 알림) */
  notifyApproved: (shopId: string) => void;
};

function defaultDeps(): ShopAiReviewDeps {
  const db = getDb();
  return {
    db,
    aiAvailable: isAiAvailable,
    readFiles: readFilesWithAi,
    recheck: recheckReaderFor('business_doc'),
    prepare: prepareBusinessDoc,
    mask: {
      check: readFilesWithAi,
      recheck: recheckReaderFor('business_doc'),
      paint: paintBoxes,
    },
    downloadDoc: downloadBusinessDoc,
    replaceDoc: (input) => replaceBusinessDoc(db, input),
    deleteDoc: (input) => deleteBusinessDoc(db, input),
    holdDoc: (input) => holdReviewedDoc(db, { ...input, now: new Date() }),
    clearWait: (input) => clearDocWait(db, input),
    notifyApproved: (shopId) =>
      notifyShopReviewed(db, { shopId, decision: 'approve', reviewedAt: new Date() }),
  };
}

/**
 * 입점 신청을 저장한 뒤(트랜잭션이 끝난 뒤) 부른다. 응답을 보낸 뒤 심사하고, 실패해도 신청 저장 결과는 그대로다.
 * 가입(createOwnerAccount), 반려 뒤 다시 신청(원장님 사업자 정보 저장), 업종을 바꾼 저장(원장님 샵 정보, reviewAgainForCategory가 true일 때)에서 부른다
 */
export function scheduleShopReview(shopId: string): void {
  after(async () => {
    try {
      await reviewShopApplication(defaultDeps(), shopId);
    } catch (error) {
      console.error('[ai-review] 입점 심사 실패', error instanceof Error ? error.name : 'unknown');
    }
  });
}

/** 심사 결과. skipped는 심사하지 않음(샵 없음, 이미 처리됨, 이 신청을 이미 심사함) */
export type ShopAiReviewOutcome = ShopReviewResult | 'skipped';

/**
 * 샵의 지금 신청을 한 번 심사한다. 승인 대기가 아니거나 이 신청을 이미 심사했으면 AI를 부르지 않는다.
 * AI를 기다리는 사이 운영자가 먼저 처리했거나, 다시 신청했거나, 원장님이 신청 내용을 고쳤으면 줄은 남기되 자동 승인하지 않는다(saveShopReview)
 */
export async function reviewShopApplication(
  deps: ShopAiReviewDeps,
  shopId: string,
): Promise<ShopAiReviewOutcome> {
  const shop = await readShopForAiReview(deps.db, shopId);
  if (!shop || shop.status !== 'pending' || shop.reviewed) return 'skipped';

  const { doc, residentNumber, docPath } = await readDoc(deps, shop);
  const issues = collectShopReviewIssues({
    doc,
    residentNumber,
    applied: shop.applied,
    ntsCheck: shop.ntsCheck,
    sameBusinessShopCount: shop.sameBusinessShopCount,
    ownerFaultCount: shop.ownerFaultCount,
    rejectedCount: shop.rejectedCount,
    sigunguCode: shop.sigunguCode,
    region: shop.region,
  });
  const saved = await deps.db.transaction((tx) =>
    saveShopReview(tx, {
      shopId,
      appliedAt: shop.appliedAt,
      readValues: doc.ok ? doc.readValues : null,
      model: doc.ok ? doc.model : null,
      issues,
      checked: { applied: shop.applied, businessDocPath: docPath },
      autoApprove: SHOP_REVIEW_AUTO_APPROVE,
    }),
  );
  if (!saved) return 'skipped';
  if (saved.result === 'auto_approved') deps.notifyApproved(shopId);
  return saved.result;
}

/**
 * 등록증을 내려받아 AI로 읽고, 주민등록번호 뒷자리가 보이면 가려 둔다. 키가 없거나 파일을 받지 못하면 AI 확인 실패(ai_failed).
 * 뒷자리를 확인하지 못했으면 대기를 이어 가고(waiting), 대기 줄이 없는 신청이면 예전처럼 한다(뒷자리가 보이는 원본만 지운다).
 * docPath는 이 심사가 끝난 뒤 샵에 있어야 하는 등록증 경로다(가린 사진으로 바꿨으면 새 경로, 지웠으면 '지움' 표시).
 * 저장할 때 샵의 경로가 이것과 다르면 원장님이 그사이 새 등록증을 올린 것이다
 */
async function readDoc(
  deps: ShopAiReviewDeps,
  shop: ShopForAiReview,
): Promise<Pick<ShopReviewFacts, 'doc' | 'residentNumber'> & { docPath: string | null }> {
  const failed = { ok: false, issue: { code: 'ai_failed' } } as const;
  const path = shop.businessDocPath;
  if (!path) return { doc: failed, residentNumber: 'none', docPath: null };
  const target = { shopId: shop.shopId, path };
  const file = deps.aiAvailable() ? await deps.downloadDoc(path) : null;
  if (!file) {
    const held = await deps.holdDoc({ ...target, reason: 'ai_unavailable' });
    return { doc: failed, residentNumber: held ? 'waiting' : 'none', docPath: path };
  }

  const { read, residentNumber, replacement, wait } = await reviewBusinessDoc(deps, {
    ownerId: shop.ownerId,
    file,
    applied: shop.applied,
  });
  const newPath = replacement && (await replaceDoc(deps, { ...target, file: replacement }));
  const replaced = newPath !== null;
  const docPath = newPath ?? path;
  // 바꿀 사진이 있는데 올리지 못했으면 원본이 그대로라 이것도 나중에 다시 한다
  const reason = wait ?? (replacement !== null && !replaced ? 'ai_unavailable' : null);
  if (reason && (await deps.holdDoc({ ...target, reason }))) {
    return { doc: read, residentNumber: 'waiting', docPath };
  }
  // 뒷자리가 보이는 원본은 남기지 않는다. 가리지 못했거나, 가린 사진으로 바꾸지 못했으면 지운다
  const originalStays = residentNumber === 'failed' || (replacement !== null && !replaced);
  if (residentNumber !== 'none' && originalStays) {
    await deps.deleteDoc(target);
    return { doc: read, residentNumber: 'failed', docPath: `${DELETED_DOC_PREFIX}${path}` };
  }
  await deps.clearWait(target);
  return { doc: read, residentNumber, docPath };
}

/** 바꾼 새 경로. 바꾸다가 오류가 나도(저장소·DB) 심사는 이어 간다. 바꾸지 못한 것(null)으로 본다 */
async function replaceDoc(
  deps: ShopAiReviewDeps,
  input: { shopId: string; path: string; file: AiFile },
): Promise<string | null> {
  try {
    return await deps.replaceDoc(input);
  } catch (error) {
    console.error(
      '[ai-review] 가린 등록증으로 바꾸기 실패',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

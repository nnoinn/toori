// AI 입점 심사(A-115)에서 등록증 한 장을 읽고, 보이는 주민등록번호 뒷자리를 가리고, 걸리면 2차 모델로 다시 읽는 차례. 서버에서만 부른다.
//   1. AI에게 보일 사진을 만든다(PDF는 첫 장, 사진은 방향을 바로 세움). AI가 본 사진에 그대로 칠해야 자리가 맞는다
//   2. 첫 모델로 읽는다. 뒷자리가 보이면 바로 가린다(resident-number.ts)
//   3. 읽은 값 때문에 걸리면 2차 모델로 한 번 더 읽는다(12/15 nnoinn, #857). 가린 사진이 있으면 그것을 보낸다
//   4. 첫 모델이 놓친 뒷자리를 2차 모델이 찾으면 그때 가린다
// 파일을 바꿔 저장하거나 지우지 않는다. 무엇으로 바꿀지(replacement)만 돌려주고, 저장은 ai-review.ts가 한다.

import 'server-only';

import type { BusinessDocWaitReason } from '@/db/schema/shops';
import type { AiFile, ReadFilesWithAi } from '@/server/ai/read-files';

import {
  type AppliedBusinessInfo,
  type BusinessDocAnswer,
  type BusinessDocRead,
  compareBusinessDoc,
  readBusinessDoc,
} from './business-doc-ai';
import { type MaskDeps, type MaskOutcome, maskResidentNumber } from './resident-number';

/** AI에게 보일 사진. morePages는 PDF가 두 장 이상이라 뒷장이 빠졌는지 */
export type PreparedDoc = { file: AiFile; morePages: boolean };

export type BusinessDocReviewDeps = {
  readFiles: ReadFilesWithAi<BusinessDocAnswer>;
  /** 2차 확인용 읽기. 운영이 아니면 null이고 다시 읽지 않는다 */
  recheck: ReadFilesWithAi<BusinessDocAnswer> | null;
  /** 등록증을 사진으로. 열 수 없는 파일이면 null이고, 그때는 받은 파일 그대로 읽는다 */
  prepare: (file: AiFile) => Promise<PreparedDoc | null>;
  mask: MaskDeps;
};

/**
 * 주민등록번호 뒷자리를 어떻게 했는지.
 * none 보이지 않음 / masked 가림 / unchecked 칠했지만 가려졌는지 확인하지 못함 / failed 가리지 못함(파일을 지운다)
 */
export type ResidentNumberResult = 'none' | MaskOutcome['kind'];

export type BusinessDocReview = {
  read: BusinessDocRead;
  residentNumber: ResidentNumberResult;
  /** 원본 대신 보관할 사진. 바꿀 것이 없으면 null */
  replacement: AiFile | null;
  /**
   * 뒷자리가 보이는지 확인하지 못했거나, 보이는데 AI를 부르지 못해 가리지 못한 이유. 나중에 다시 하면 될 수 있다.
   * null이면 결론이 났다(보이지 않음, 가림, 다시 해도 가리지 못함. 두 모델의 답이 엇갈린 것도 가리지 못함이다)
   */
  wait: Exclude<BusinessDocWaitReason, 'reviewing'> | null;
};

/** 등록증을 읽고 뒷자리를 가린다. 부르는 쪽이 replacement로 바꿔 저장하고, failed면 원본을 지운다 */
export async function reviewBusinessDoc(
  deps: BusinessDocReviewDeps,
  input: { ownerId: string; file: AiFile; applied: AppliedBusinessInfo },
): Promise<BusinessDocReview> {
  const { ownerId, applied } = input;
  const prepared = await deps.prepare(input.file);
  const picture = prepared?.file ?? input.file;

  async function hide(read: BusinessDocRead): Promise<MaskOutcome | null> {
    if (!read.ok || !read.residentNumber.visible) return null;
    // 사진으로 바꾸지 못한 파일에는 칠할 수 없다
    if (!prepared) return { kind: 'failed', retryable: false };
    try {
      return await maskResidentNumber(deps.mask, {
        ownerId,
        file: picture,
        found: read.residentNumber.boxes,
      });
    } catch (error) {
      // 자리를 못 찾은 것이 아니라 뜻밖의 오류라 나중에 다시 하면 될 수 있다.
      // 뒷자리가 보이는 것을 이미 알고 있으므로, 대기로 두지 못하면 부르는 쪽이 원본을 지운다
      console.error(
        '[ai-review] 주민등록번호 가리기 실패',
        error instanceof Error ? error.name : 'unknown',
      );
      return { kind: 'failed', retryable: true };
    }
  }

  let read = await readBusinessDoc(deps.readFiles, { ownerId, file: picture });
  let mask = await hide(read);
  // 어느 모델이든 읽었으면 뒷자리가 보이는지 답을 받은 것이다
  const answered = read.ok;
  // 가리지 못한 원본은 더 보내지 않는다. 어차피 운영자 확인으로 넘어간다
  if (deps.recheck && mask?.kind !== 'failed' && needsRecheck(read, applied)) {
    const second = await readBusinessDoc(deps.recheck, { ownerId, file: mask?.file ?? picture });
    // 2차를 부르지 못하면 첫 결과를 쓴다. 운영자 확인인 것은 같고, 어느 칸이 걸렸는지는 남는다
    if (!isAiFailure(second)) {
      read = second;
      mask ??= await hide(second);
    }
  }

  if (mask) {
    const painted = mask.kind === 'failed' ? null : mask.file;
    const wait = mask.kind === 'failed' && mask.retryable ? 'ai_unavailable' : null;
    return { read, residentNumber: mask.kind, replacement: painted, wait };
  }
  if (!read.ok && !answered) {
    const wait = read.issue.code === 'ai_limit' ? 'ai_limit' : 'ai_unavailable';
    return { read, residentNumber: 'none', replacement: null, wait };
  }
  // 뒷장은 읽지 않았으니 무엇이 적혔는지 모른다. 등록증으로 읽힌 첫 장만 보관한다
  const firstPageOnly = prepared?.morePages && read.ok && read.isBusinessRegistration;
  return { read, residentNumber: 'none', replacement: firstPageOnly ? picture : null, wait: null };
}

/**
 * AI가 읽은 값 때문에 걸렸는지: 읽지 못함(doc_unreadable), 칸이 다름, 업종.
 * 모두 맞거나 AI 실패·한도(ai_failed·ai_limit)면 다시 읽지 않는다. 국세청·같은 번호 샵 같은 AI와 상관없는 이유는 여기서 보지 않는다
 */
function needsRecheck(read: BusinessDocRead, applied: AppliedBusinessInfo): boolean {
  if (isAiFailure(read)) return false;
  return !read.ok || compareBusinessDoc(read, applied).length > 0;
}

/** AI를 부르지 못한 결과(오류·키 없음·한도). 읽었지만 읽지 못함(doc_unreadable)은 아니다 */
function isAiFailure(read: BusinessDocRead): boolean {
  return !read.ok && read.issue.code !== 'doc_unreadable';
}

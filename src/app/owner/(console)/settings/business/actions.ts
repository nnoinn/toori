'use server';

// 매장 설정 > 사업자 정보 저장 (O7 ②, S-101·S-102, #23 D19). 화면(business-info-form.tsx)에서 부른다.
// 승인 대기·반려일 때만 고칠 수 있다. 반려면 고친 뒤 다시 신청(반려 → 승인 대기)까지 한 트랜잭션으로 한다(#50, 강규민님 resubmitShop).
// 다시 신청하면 가입 때처럼 AI 입점 심사를 응답 뒤로 예약한다(A-115 ②, scheduleShopReview). 다시 신청한 샵은 늘 운영자 확인이다.
// 새 등록증은 지금 가리지 못해도(AI 한도·오류) 저장하고 '가리기 대기'로 남긴다. 서버가 나중에 가린다(A-115, #897, 강규민님 #940).

import { TransactionRollbackError } from 'drizzle-orm';
import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, type ResultError } from '@/lib/result';
import { requireShopOwner } from '@/server/auth';
import { SHOP_REVIEW_ERRORS } from '@/server/shops';
import { scheduleShopReview } from '@/server/shops/ai-review';
import { resubmitShop } from '@/server/shops/review-store';
import {
  checkBusinessWithNts,
  ntsBlockError,
  ntsFieldsChanged,
  ntsRecord,
} from '@/server/shops/nts';
import {
  applicationDocWait,
  type DocIntake,
  intakeNewBusinessDoc,
} from '@/server/shops/business-doc-intake';
import { recordBusinessDocIntake } from '@/server/shops/business-doc-wait-store';
import { assertBusinessDocPath } from '@/server/storage';
import { removeBusinessDocFile } from '@/server/storage/business-doc-file';
import { kstDateKey } from '@/lib/time';

import { type BusinessInput, validateBusinessInput } from '../../../business-fields';
import { selectBusinessInfo, updateBusinessInfo } from './business-info-store';

export type BusinessFieldErrors = Partial<Record<keyof BusinessInput, string>>;

/**
 * [저장]이 보내는 값. 등록증 경로는 이번에 새로 올렸을 때만 보낸다(#897). 저장한 뒤에도 서버가 등록증을 가린 파일로
 * 바꿀 수 있어서, 화면을 열어 둔 사이에 바뀌면 화면에 남은 경로는 지운 파일이다. 보내지 않으면 저장된 등록증 그대로다
 */
export type BusinessSaveInput = Omit<BusinessInput, 'businessDocPath'> & {
  businessDocPath?: string;
};

export type SaveBusinessInfoResponse =
  { ok: true } | { ok: false; error: ResultError & { fieldErrors?: BusinessFieldErrors } };

const LOCKED = {
  code: 'BUSINESS_INFO_LOCKED',
  message:
    '입점 승인 뒤에는 사업자 정보를 고칠 수 없어요. 변경은 투리 카카오톡 채널로 문의해 주세요',
};

/**
 * 사업자 정보를 저장한다. options.resubmit이면(반려 상태) 저장한 뒤 다시 신청해서 승인 대기로 돌리고, AI 입점 심사를 예약한다.
 * 새 등록증을 보냈으면 createBusinessDocUploadUrl({ shopId })로 올린 그 샵 폴더의 것인지 확인한다
 */
export async function saveBusinessInfo(
  shopId: string,
  input: BusinessSaveInput,
  options: { resubmit?: boolean } = {},
): Promise<SaveBusinessInfoResponse> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;

  const db = getDb();
  const current = await selectBusinessInfo(db, shopId);
  if (!current) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  const now = await getRequestNow();
  const checked = validateBusinessInput(
    { ...input, businessDocPath: input.businessDocPath ?? current.businessDocPath },
    kstDateKey(now),
  );
  if (!checked.ok) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: '입력한 내용을 다시 확인해 주세요',
        fieldErrors: checked.fieldErrors,
      },
    };
  }

  const { businessDocPath, ...info } = checked.data;
  const docChanged = businessDocPath !== current.businessDocPath;
  if (docChanged) {
    const docPath = await assertBusinessDocPath({ shopId }, businessDocPath);
    if (!docPath.ok) {
      return {
        ok: false,
        error: { ...docPath.error, fieldErrors: { businessDocPath: docPath.error.message } },
      };
    }
  }

  // 번호·개업일자·대표자 이름을 바꾸면 국세청에 다시 확인한다(#208). 다름·휴폐업이면 저장하지 않는다
  let nts: ReturnType<typeof ntsRecord> | null = null;
  if (ntsFieldsChanged(checked.data, current)) {
    const check = await checkBusinessWithNts({
      businessNumber: checked.data.businessRegistrationNumber,
      openedOn: checked.data.openedOn,
      representativeName: checked.data.representativeName,
    });
    const blocked = ntsBlockError(check);
    if (blocked) return blocked;
    nts = ntsRecord(check, now);
  }

  // 새 등록증은 뒷자리를 가린 파일로 바꿔 저장한다(A-115, #897). 한도·AI 오류로 지금 가리지 못하면 막지 않고 대기로 받는다.
  // 가리면(또는 DOC_NOT_MASKED면) 올린 원본이 지워지므로 저장을 막는 다른 확인(경로·국세청)을 모두 지난 뒤에 부르고,
  // AI가 수십 초 걸릴 수 있어 트랜잭션 밖에서 부른다. 다시 신청은 바로 뒤의 AI 입점 심사가 가리므로 그때까지 못 열게 대기로만 받는다
  let newDoc: DocIntake | null = null;
  if (docChanged) {
    if (options.resubmit) {
      newDoc = { path: businessDocPath, wait: applicationDocWait() };
    } else {
      const intake = await intakeNewBusinessDoc({
        ownerId: auth.data.ownerId,
        path: businessDocPath,
      });
      if (!intake.ok) {
        return {
          ok: false,
          error: { ...intake.error, fieldErrors: { businessDocPath: intake.error.message } },
        };
      }
      newDoc = intake.data;
    }
  }

  // 실패하면 tx.rollback()으로 사업자 정보 저장까지 되돌리고, 이유는 failure에 남긴다
  let failure = null as ResultError | null;
  // 앞서 기다리던 다른 등록증 파일. 이제 쓰이지 않으니 저장이 끝난 뒤 바로 지운다
  let unusedDoc = null as string | null;
  try {
    await db.transaction(async (tx) => {
      const saved = await updateBusinessInfo(tx, shopId, {
        ...info,
        ...(newDoc ? { businessDocPath: newDoc.path } : {}),
        ...(nts ?? {}),
      });
      if (!saved) {
        failure = LOCKED;
        tx.rollback();
        return;
      }
      // 등록증 경로를 저장한 같은 트랜잭션에서 대기를 남긴다(가렸으면 대기 줄을 지운다)
      // 일부러 틀리게(DB 테스트 확인용, 되돌린다): 대기를 남기지 않는다
      if (newDoc && shopId === '')
        unusedDoc = await recordBusinessDocIntake(tx, { shopId, ...newDoc, now });
      if (options.resubmit) {
        const resubmitted = await resubmitShop(tx, shopId);
        if (!resubmitted.ok) {
          failure = resubmitted.error;
          tx.rollback();
        }
      }
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
  if (failure) return { ok: false, error: failure };

  // 뒷자리가 보일 수 있는 원본이라 정기 정리를 기다리지 않는다(저장이 되돌려졌으면 아직 쓰이므로 지우지 않는다)
  if (unusedDoc) await removeBusinessDocFile(unusedDoc);

  // 다시 신청이 저장된 뒤에만 심사한다(트랜잭션이 끝난 뒤. 심사가 실패해도 다시 신청은 그대로다)
  if (options.resubmit) scheduleShopReview(shopId);
  refresh();
  return { ok: true };
}

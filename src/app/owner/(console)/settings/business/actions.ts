'use server';

// 매장 설정 > 사업자 정보 저장 (O7 ②, S-101·S-102, #23 D19). 화면(business-info-form.tsx)에서 부른다.
// 승인 대기·반려일 때만 고칠 수 있다. 반려면 고친 뒤 다시 신청(반려 → 승인 대기)까지 한 트랜잭션으로 한다(#50, 강규민님 resubmitShop).
// 다시 신청하면 가입 때처럼 AI 입점 심사를 응답 뒤로 예약한다(A-115 ②, scheduleShopReview). 다시 신청한 샵은 늘 운영자 확인이다.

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
import { maskNewBusinessDoc } from '@/server/shops/business-doc-intake';
import { assertBusinessDocPath } from '@/server/storage';
import { kstDateKey } from '@/lib/time';

import { type BusinessInput, validateBusinessInput } from '../../../business-fields';
import { selectBusinessInfo, updateBusinessInfo } from './business-info-store';

export type BusinessFieldErrors = Partial<Record<keyof BusinessInput, string>>;

export type SaveBusinessInfoResponse =
  { ok: true } | { ok: false; error: ResultError & { fieldErrors?: BusinessFieldErrors } };

const LOCKED = {
  code: 'BUSINESS_INFO_LOCKED',
  message:
    '입점 승인 뒤에는 사업자 정보를 고칠 수 없어요. 변경은 투리 카카오톡 채널로 문의해 주세요',
};

/**
 * 사업자 정보를 저장한다. options.resubmit이면(반려 상태) 저장한 뒤 다시 신청해서 승인 대기로 돌리고, AI 입점 심사를 예약한다.
 * 등록증 경로가 바뀌었으면 createBusinessDocUploadUrl({ shopId })로 올린 그 샵 폴더의 것인지 확인한다
 */
export async function saveBusinessInfo(
  shopId: string,
  input: BusinessInput,
  options: { resubmit?: boolean } = {},
): Promise<SaveBusinessInfoResponse> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;

  const checked = validateBusinessInput(input, kstDateKey(await getRequestNow()));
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

  const db = getDb();
  const current = await selectBusinessInfo(db, shopId);
  if (!current) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  if (checked.data.businessDocPath !== current.businessDocPath) {
    const docPath = await assertBusinessDocPath({ shopId }, checked.data.businessDocPath);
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
    nts = ntsRecord(check, await getRequestNow());
  }

  // 새 등록증에 주민등록번호 뒷자리가 보이면 가린 파일로 바꿔 저장한다(A-115, #897). 가리지 못하면 저장하지 않는다.
  // 가리면(또는 가리지 못하면) 올린 원본이 지워지므로 저장을 막는 다른 확인(경로·국세청)을 모두 지난 뒤에 부르고,
  // AI가 수십 초 걸릴 수 있어 트랜잭션 밖에서 부른다. 다시 신청(options.resubmit)은 AI 입점 심사가 가리므로 부르지 않는다
  if (checked.data.businessDocPath !== current.businessDocPath && !options.resubmit) {
    const masked = await maskNewBusinessDoc({
      ownerId: auth.data.ownerId,
      path: checked.data.businessDocPath,
    });
    if (!masked.ok) {
      return {
        ok: false,
        error: { ...masked.error, fieldErrors: { businessDocPath: masked.error.message } },
      };
    }
    checked.data.businessDocPath = masked.data.path;
  }

  // 실패하면 tx.rollback()으로 사업자 정보 저장까지 되돌리고, 이유는 failure에 남긴다
  let failure = null as ResultError | null;
  try {
    await db.transaction(async (tx) => {
      if (!(await updateBusinessInfo(tx, shopId, { ...checked.data, ...(nts ?? {}) }))) {
        failure = LOCKED;
        tx.rollback();
        return;
      }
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

  // 다시 신청이 저장된 뒤에만 심사한다(트랜잭션이 끝난 뒤. 심사가 실패해도 다시 신청은 그대로다)
  if (options.resubmit) scheduleShopReview(shopId);
  refresh();
  return { ok: true };
}

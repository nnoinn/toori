'use server';

// 운영자: 승인된 샵의 사업자 정보 수정 (#50 4장, W18). 운영자 샵 상세의 [사업자 정보 수정] 창이 부른다.
// 승인 뒤에는 원장님이 사업자 정보를 고칠 수 없고, 카카오톡 채널로 문의하면 운영자가 확인해서 바꾼다(10/14 nnoinn).
// 입력 규칙은 원장님 가입·매장 설정과 같은 validateBusinessInput(정민석)을 그대로 쓴다.

import { z } from 'zod';

import { type BusinessInput, onlyDigits, validateBusinessInput } from '@/app/owner/business-fields';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type ResultError } from '@/lib/result';
import { kstDateKey } from '@/lib/time';
import { requireAdmin } from '@/server/auth';
import { assertBusinessDocPath } from '@/server/storage';
import { removeBusinessDocFile } from '@/server/storage/business-doc-file';

import { type DocIntake, intakeNewBusinessDoc } from './business-doc-intake';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import {
  BUSINESS_FIELD_LABELS,
  BUSINESS_FIELDS,
  BUSINESS_UPDATE_ERRORS,
  type BusinessField,
  lockBusinessInfo,
  readBusinessInfo,
  type SavedBusinessInfo,
  saveBusinessUpdate,
} from './business-info-store';
import { checkBusinessWithNts, ntsBlockError, ntsFieldsChanged, ntsRecord } from './nts';
import { SHOP_REVIEW_ERRORS } from './review-store';
import {
  SEEN_VALUES_CHANGED,
  seenBusinessProblem,
  type SeenBusinessValues,
} from './seen-values-rules';

/** 변경 사유 글자 수 */
const REASON_MAX = 200;

export type AdminBusinessInput = BusinessInput & {
  /** 왜 바꾸는지. 예: 11/10 카카오톡 문의, 상호 변경 */
  reason: string;
};
export type AdminBusinessFieldErrors = Partial<Record<keyof AdminBusinessInput, string>>;
export type UpdateBusinessInfoResponse =
  /** docWaiting이면 새 등록증은 '가리기 대기'로 받았고, 가릴 때까지 샵은 예전 등록증을 쓴다 */
  | { ok: true; data: { changed: BusinessField[]; docWaiting: boolean } }
  | {
      ok: false;
      error: ResultError & {
        fieldErrors?: AdminBusinessFieldErrors;
        /** 창을 연 뒤 값이 바뀌어 저장하지 않았을 때(CHANGED_MEANWHILE) 지금 저장된 값. 창의 [새로 보기]가 쓴다 */
        latest?: SeenBusinessValues;
        /** 저장하지 않았지만 새 등록증은 이미 훑었을 때 다시 저장할 경로. 뒷자리를 가렸으면 처음 올린 파일은 지워졌다 */
        docPath?: string;
      };
    };

/** 창을 연 때 본 값(seen)이 지금 값과 다르면 저장하지 않는 실패, 같으면 null */
function changedMeanwhile(saved: SavedBusinessInfo, seen: unknown, docPath?: string) {
  const message = seenBusinessProblem(saved, seen, BUSINESS_FIELD_LABELS);
  if (message === null) return null;
  const { businessName, representativeName, businessRegistrationNumber, openedOn } = saved;
  const { businessDocPath } = saved;
  return {
    ok: false as const,
    error: {
      code: SEEN_VALUES_CHANGED,
      message,
      latest: {
        businessName,
        representativeName,
        businessRegistrationNumber,
        openedOn,
        businessDocPath,
      },
      ...(docPath === undefined ? {} : { docPath }),
    },
  };
}

/**
 * 승인된 샵의 사업자 정보를 바꾼다. 바뀐 칸만 저장하고 운영자 작업 기록을 남긴다.
 * 등록증을 바꿨으면 createAdminBusinessDocUploadUrl로 그 샵 폴더에 올린 것인지 확인하고, 주민등록번호 뒷자리가 보이면 가린 파일로 바꿔 저장한다(예전 파일은 지우지 않는다).
 * 한도·AI 오류로 지금 가리지 못하면 대기로 받고 예전 등록증을 그대로 둔다(AIREVIEW-12, #907). 나머지 칸은 저장한다.
 * 사업자등록번호가 바뀌면 지급대행 셀러 상태를 '등록 전'으로 돌린다.
 * seen은 수정 창을 연 때의 값이다. 그사이 다른 운영자가 고쳤거나 등록증이 가린 사진으로 바뀌었으면, 고치지 않은 칸까지
 * 예전 값으로 되돌리게 되므로 저장하지 않는다(OPS-59). 국세청이 번호·개업일자·대표자를 같이 확인하므로 섞어서 저장하지도 않는다
 */
export async function updateShopBusinessInfo(
  shopId: string,
  input: AdminBusinessInput,
  seen: unknown,
): Promise<UpdateBusinessInfoResponse> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(shopId);
  if (!id.success) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);

  const now = await getRequestNow();
  const checked = validateBusinessInput(input, kstDateKey(now));
  const fieldErrors: AdminBusinessFieldErrors = checked.ok ? {} : { ...checked.fieldErrors };
  const reason = (input?.reason ?? '').trim();
  if (reason === '') fieldErrors.reason = '변경 사유를 입력해 주세요';
  else if (reason.length > REASON_MAX) fieldErrors.reason = `${REASON_MAX}자 이하로 입력해 주세요`;
  if (!checked.ok || Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: '입력한 내용을 다시 확인해 주세요', fieldErrors },
    };
  }
  const values = { ...checked.data };

  // 1. 잠그지 않고 읽어 무엇이 바뀌는지 본다. 국세청·AI는 몇 초에서 수십 초가 걸리고, 손님의 시간대 예약도 샵 줄을
  //    잠그므로(#885) 외부 확인은 모두 트랜잭션 밖에서 먼저 한다
  const db = getDb();
  const current = await readBusinessInfo(db, id.data);
  if (!current) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  if (current.status !== 'approved') {
    return fail('INVALID_STATUS', BUSINESS_UPDATE_ERRORS.INVALID_STATUS);
  }
  // 국세청·AI를 부르기 전에 본다. 가리기는 올린 원본을 지운다
  const stale = changedMeanwhile(current, seen);
  if (stale) return stale;
  // 시드처럼 하이픈을 넣어 저장된 번호도 같은 번호로 본다
  const saved = {
    ...current,
    businessRegistrationNumber: onlyDigits(current.businessRegistrationNumber),
  };
  const changed = BUSINESS_FIELDS.filter((field) => values[field] !== saved[field]);
  if (changed.length === 0) return fail('NO_CHANGE', BUSINESS_UPDATE_ERRORS.NO_CHANGE);
  const docChanged = changed.includes('businessDocPath');
  if (docChanged) {
    const doc = await assertBusinessDocPath({ shopId: id.data }, values.businessDocPath);
    if (!doc.ok) return doc;
  }

  // 2. 번호·개업일자·대표자 이름을 바꾸면 국세청에 다시 확인한다(#208). 다름·휴폐업이면 저장하지 않는다.
  //    가리기는 올린 원본을 지우므로, 국세청에서 막힐 저장이면 가리기 전에 끝나게 먼저 한다
  let nts: ReturnType<typeof ntsRecord> | null = null;
  if (ntsFieldsChanged(values, saved)) {
    const check = await checkBusinessWithNts({
      businessNumber: values.businessRegistrationNumber,
      openedOn: values.openedOn,
      representativeName: values.representativeName,
    });
    const blocked = ntsBlockError(check);
    if (blocked) return blocked;
    nts = ntsRecord(check, now);
  }

  // 3. 새 등록증이면 주민등록번호 뒷자리가 보이는지 보고, 보이면 가린 파일로 바꿔 저장한다(A-115).
  //    다시 해도 가리지 못할 파일이면 저장하지 않고, 한도·AI 오류면 대기로 받는다
  let doc: DocIntake | null = null;
  if (docChanged) {
    const intake = await intakeNewBusinessDoc({
      ownerId: current.ownerId,
      path: values.businessDocPath,
    });
    if (!intake.ok) return intake;
    doc = intake.data;
    values.businessDocPath = doc.path;
  }
  const docWaiting = doc !== null && doc.wait !== null;
  // 대기 중인 등록증은 가린 뒤에 샵에 저장한다. 그때까지 예전 등록증을 쓴다
  const saveNow = docWaiting ? changed.filter((field) => field !== 'businessDocPath') : changed;

  // 4. 잠그고 저장만 한다. 확인하는 동안 상태나 사업자 정보가 바뀌었으면 저장하지 않는다
  //    (새 등록증은 다시 저장할 수 있게 훑은 경로를 돌려준다. 다시 저장하지 않으면 하루 뒤 정리가 지운다)
  let unusedDoc: string | null = null;
  const response = await db.transaction(async (tx): Promise<UpdateBusinessInfoResponse> => {
    const locked = await lockBusinessInfo(tx, id.data);
    if (!locked) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
    if (locked.status !== 'approved') {
      return fail('INVALID_STATUS', BUSINESS_UPDATE_ERRORS.INVALID_STATUS);
    }
    const changedNow = changedMeanwhile(locked, seen, doc?.path);
    if (changedNow) return changedNow;
    await saveBusinessUpdate(tx, {
      shopId: id.data,
      adminId: auth.data.userId,
      values: {
        ...Object.fromEntries(saveNow.map((field) => [field, values[field]])),
        ...(nts ?? {}),
      },
      changed,
      docWaiting,
      reason,
    });
    if (doc) unusedDoc = await recordBusinessDocIntake(tx, { shopId: id.data, ...doc, now });
    return ok({ changed, docWaiting });
  });
  // 앞서 기다리던 다른 새 등록증은 이제 쓰이지 않는다. 뒷자리가 보일 수 있는 원본이라 하루 뒤 정리를 기다리지 않는다
  if (response.ok && unusedDoc) await removeBusinessDocFile(unusedDoc);
  return response;
}

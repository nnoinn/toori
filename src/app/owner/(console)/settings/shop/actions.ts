'use server';

// 원장님 프로필(샵 정보) 저장 서버 함수 (O2, S-103). 화면(shop-profile-form.tsx)에서 부른다.
// 승인 전에도 고칠 수 있다(#23 D11). 사업자 정보는 여기서 고치지 않는다(D19).
// 업종은 게시예정·게시중·예약됨 매물이 없을 때만 바꿀 수 있고, 바꾸면 메뉴를 초기화한다(category-change-store.ts, 10/29 결정).
// 화면에서 2단계로 확인받은 뒤에만 한다. 메뉴가 모두 초기화돼서 원장님만 바꾼다(S-415, 12/25).
// 영업시간을 바꿔서 영업시간 밖이 되는 매물이 있으면 바로 저장하지 않고 HOURS_CHANGE_NOT_CONFIRMED로 그 목록을 돌려준다.
// 원장님이 확인 창에서 [네]를 누르면 그 매물을 마감(사유 '기타')하고 같은 트랜잭션에서 저장한다(hours-change.ts, 11/16 정민석).

import { TransactionRollbackError } from 'drizzle-orm';
import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { type GeocodeCandidate, geocodeAddress } from '@/features/map/geocode';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result, type ResultError } from '@/lib/result';
import { requireShopManager, requireShopOwner } from '@/server/auth';
import { reviewAgainForCategory } from '@/server/shops';
import { scheduleShopReview } from '@/server/shops/ai-review';

import { EDITED_BY_OTHER } from '../../edited-by-other';
import {
  type CategoryChangeImpact,
  resetMenusForCategoryChange,
  selectCategoryChangeImpact,
} from './category-change-store';
import { type HoursChangeImpact, hoursChangeImpact, isHoursChangeConfirmed } from './hours-change';
import { closeForHoursChange, selectHoursChangeCandidates } from './hours-change-store';
import {
  changedShopFields,
  readOpenedShopInfo,
  type ShopInfoField,
  shopFieldsEditedByOther,
  toShopProfileInput,
} from './shop-info-changes';
import {
  CATEGORY_CHANGE_BLOCKED_MESSAGE,
  CATEGORY_OWNER_ONLY,
  parseShopProfileInput,
  type ShopProfileFieldErrors,
  type ShopProfileInput,
  validateShopProfile,
} from './shop-profile';
import {
  lockShopProfile,
  selectShopProfile,
  type ShopProfile,
  updateShopProfile,
} from './shop-profile-store';

const SHOP_NOT_FOUND = { code: 'SHOP_NOT_FOUND', message: '샵을 찾을 수 없어요' };
const ACTIVE_SLOTS = { code: 'ACTIVE_SLOTS', message: CATEGORY_CHANGE_BLOCKED_MESSAGE };

/** 영업시간 밖이 되는 매물을 원장님이 아직 확인하지 않았다. 화면은 hoursImpact로 확인 창을 띄운다 */
const hoursNotConfirmed = (hoursImpact: HoursChangeImpact): SaveShopProfileError => ({
  code: 'HOURS_CHANGE_NOT_CONFIRMED',
  message: '바꾼 영업시간 밖이 되는 매물을 확인해 주세요',
  hoursImpact,
});

/** 내가 바꾼 칸을 다른 사람이 먼저 다르게 바꿨다. 화면은 [새로 보기]에서 그 칸만 지금 값으로 바꾼다 */
const editedByOther = (
  latest: ShopProfileInput,
  conflicts: ShopInfoField[],
): SaveShopProfileError => ({ ...EDITED_BY_OTHER, latest, conflicts });

/** 공통 실패 형태에 칸별 문구와 주소 후보, 영업시간 밖이 되는 매물만 더했다 */
export type SaveShopProfileError = ResultError & {
  fieldErrors?: ShopProfileFieldErrors;
  /** ADDRESS_AMBIGUOUS일 때 고를 주소 후보. 고르면 그 도로명 주소로 다시 저장한다 */
  candidates?: GeocodeCandidate[];
  /** HOURS_CHANGE_NOT_CONFIRMED일 때 확인 창에 보여줄 매물 */
  hoursImpact?: HoursChangeImpact;
  /** EDITED_BY_OTHER일 때 지금 저장된 값과, 둘이 같이 바꾼 칸 */
  latest?: ShopProfileInput;
  conflicts?: ShopInfoField[];
};

export type SaveShopProfileResponse =
  | {
      ok: true;
      data: {
        resetMenus: number;
        /** 영업시간을 바꾸면서 마감한 매물·시간대 수, 그사이 결제·예약이 시작돼 마감하지 못한 수 */
        closedSlots: number;
        closedWindows: number;
        skipped: number;
        /** 업종을 바꿔서 입점 심사를 다시 받는지 */
        reviewAgain: boolean;
        /** 저장한 뒤의 샵 정보. 그사이 다른 사람이 바꾼 칸도 화면에 보이게 한다 */
        saved: ShopProfileInput;
      };
    }
  | { ok: false; error: SaveShopProfileError };

/** 업종을 바꾸기 전에 확인 창에 보여줄 수(막는 매물, 초기화될 메뉴). 업종은 원장님만 바꿔서 원장님만 부른다 */
export async function getCategoryChangeImpact(
  shopId: string,
): Promise<Result<CategoryChangeImpact>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  const db = getDb();
  const current = await selectShopProfile(db, shopId);
  if (!current) return { ok: false, error: SHOP_NOT_FOUND };
  return ok(await selectCategoryChangeImpact(db, shopId, current.category, await getRequestNow()));
}

/**
 * 샵 정보에서 바꾼 칸만 저장한다. opened는 화면을 연 때의 값이고, 그때와 달라진 칸만 적는다(MEMBER-25).
 * 그 칸을 다른 사람이 먼저 다르게 바꿨으면 EDITED_BY_OTHER로 막고 아무것도 저장하지 않는다.
 * 주소가 바뀌었을 때만 좌표·지역을 다시 만든다.
 * 매니저가 업종을 바꿔 보내면 OWNER_ONLY로 막고 아무것도 저장하지 않는다(MEMBER-22).
 * 업종이 바뀌었으면 confirmCategoryChange가 true일 때만 저장한다. 막는 매물이 있으면 ACTIVE_SLOTS로 거절하고,
 * 없으면 메뉴를 초기화하고 같이 저장한다. 이때 승인됐거나 승인을 기다리는 샵은 승인 대기로 두고 새 업종으로 입점 심사를
 * 다시 한다(AIREVIEW-13). 심사는 저장이 끝난 뒤 예약한다.
 * 영업시간을 바꿔서 영업시간 밖이 되는 매물이 있으면 confirmHoursClose(확인 창에서 본 마감할 매물 id)가 그 매물을 모두 담을 때만
 * 마감하고 저장한다. 아니면 HOURS_CHANGE_NOT_CONFIRMED로 지금 목록을 돌려준다
 */
export async function saveShopProfile(
  shopId: string,
  input: unknown,
  options: { opened: unknown; confirmCategoryChange?: boolean; confirmHoursClose?: string[] },
): Promise<SaveShopProfileResponse> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;

  const checked = validateShopProfile(input);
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
  const values = checked.data;
  const mine = parseShopProfileInput(input);
  const opened = readOpenedShopInfo(options.opened);
  if (!mine || !opened) return fail('INVALID_INPUT', '화면을 새로 연 뒤 다시 저장해 주세요');
  const fields = changedShopFields(opened, mine);

  const db = getDb();
  const current = await selectShopProfile(db, shopId);
  if (!current) return { ok: false, error: SHOP_NOT_FOUND };

  // 주소는 좌표로 바꾼 뒤에 견준다. 저장된 도로명은 변환 결과라 화면이 보낸 것과 적는 모양이 다를 수 있다
  const latestInput = toShopProfileInput(current);
  const early = shopFieldsEditedByOther(opened, latestInput, mine);
  if (early.some((field) => field !== 'address')) {
    return { ok: false, error: editedByOther(latestInput, early) };
  }

  const categoryChanged = fields.includes('category') && values.category !== current.category;
  if (categoryChanged && auth.data.role !== 'owner') {
    // 매니저 화면에서는 업종을 누를 수 없다(열어 둔 사이 원장님이 바꾼 업종은 바꾼 칸이 아니라 여기 오지 않는다)
    return fail('OWNER_ONLY', CATEGORY_OWNER_ONLY);
  }
  if (categoryChanged && options.confirmCategoryChange !== true) {
    return fail('CATEGORY_CHANGE_NOT_CONFIRMED', '업종 변경을 확인해 주세요');
  }

  const now = await getRequestNow();
  const confirmHoursClose = Array.isArray(options.confirmHoursClose)
    ? options.confirmHoursClose.filter((id): id is string => typeof id === 'string')
    : undefined;
  /** 지금 DB 기준으로 영업시간 밖이 되는 매물 */
  const readHoursImpact = async (
    reader: Parameters<typeof selectHoursChangeCandidates>[0],
    before: ShopProfile['businessHours'],
  ) =>
    hoursChangeImpact({
      ...(await selectHoursChangeCandidates(reader, shopId, now)),
      before,
      after: fields.includes('hours') ? values.businessHours : before,
      now,
    });
  // 확인 창을 띄울지 먼저 본다(주소 좌표를 만들기 전에 묻는다). 저장할 때 트랜잭션 안에서 한 번 더 본다
  const hoursImpact = await readHoursImpact(db, current.businessHours);
  if (!isHoursChangeConfirmed(hoursImpact, confirmHoursClose)) {
    return { ok: false, error: hoursNotConfirmed(hoursImpact) };
  }

  let location = null;
  if (fields.includes('address') && values.roadAddress !== current.roadAddress) {
    const geocoded = await geocodeAddress(values.roadAddress);
    // 좌표를 만들지 못하면 저장하지 않는다(지도·거리 계산이 틀어진다, #51)
    if (!geocoded.ok) {
      return {
        ok: false,
        error: { ...geocoded.error, fieldErrors: { roadAddress: geocoded.error.message } },
      };
    }
    location = geocoded.data;
  }

  // 실패하면 tx.rollback()으로 메뉴 초기화·매물 마감까지 모두 되돌리고, 이유는 failure에 남긴다
  let failure = null as SaveShopProfileError | null;
  let changed = { resetMenus: 0, closedSlots: 0, closedWindows: 0, skipped: 0 };
  let reviewAgain = false;
  let saved = latestInput;
  const mineToSave = location ? { ...mine, roadAddress: location.roadAddress } : mine;
  try {
    await db.transaction(async (tx) => {
      // 위에서 견준 뒤 저장하기까지(주소 변환 1~2초) 다른 사람이 바꿨을 수 있어서, 샵 줄을 잠그고 다시 견준다
      const locked = await lockShopProfile(tx, shopId);
      if (!locked) {
        failure = SHOP_NOT_FOUND;
        tx.rollback();
        return;
      }
      const lockedInput = toShopProfileInput(locked);
      const conflicts = shopFieldsEditedByOther(opened, lockedInput, mineToSave);
      if (conflicts.length > 0) {
        failure = editedByOther(lockedInput, conflicts);
        tx.rollback();
        return;
      }
      // 확인 창을 띄운 뒤에 새로 올린 매물이 영업시간 밖이면, 원장님이 보지 않은 매물이라 마감하지 않고 다시 묻는다
      const latest = await readHoursImpact(tx, locked.businessHours);
      if (!isHoursChangeConfirmed(latest, confirmHoursClose)) {
        failure = hoursNotConfirmed(latest);
        tx.rollback();
        return;
      }
      if (latest.close.length > 0) {
        changed = { ...changed, ...(await closeForHoursChange(tx, shopId, latest.close, now)) };
      }
      // 거의 동시에 두 번 저장했으면 먼저 온 저장이 업종을 이미 바꿨다. 새 업종에서 메뉴를 또 초기화하지 않는다
      const changesCategory = categoryChanged && locked.category !== values.category;
      if (changesCategory) {
        const reset = await resetMenusForCategoryChange(tx, shopId, current.category, now);
        if (!reset.ok) {
          failure = ACTIVE_SLOTS;
          tx.rollback();
          return;
        }
        changed = { ...changed, resetMenus: reset.resetMenus };
        reviewAgain = await reviewAgainForCategory(tx, auth.data, {
          from: locked.category,
          to: values.category,
        });
      }
      // 업종은 위에서 메뉴까지 초기화했을 때만 적는다
      const written = fields.filter((field) => field !== 'category' || changesCategory);
      await updateShopProfile(tx, shopId, values, { fields: written, location });
      const after = await selectShopProfile(tx, shopId);
      if (after) saved = toShopProfileInput(after);
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
  if (failure) return { ok: false, error: failure };

  if (reviewAgain) scheduleShopReview(shopId);
  refresh();
  return { ok: true, data: { ...changed, reviewAgain, saved } };
}

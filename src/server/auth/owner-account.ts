'use server';

// 원장님 가입 저장 (S-101, S-107, #47 4장). 원장님 가입 화면(/owner/join, 정민석 O7)에서 부른다.
// 화면에서는 '@/server/auth/owner-account'에서 가져온다. 사업자등록증은 먼저 createBusinessDocUploadUrl로 올린 경로를 넘긴다.

import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { z } from 'zod';

import { getDb } from '@/db';
import { owners } from '@/db/schema';
import { geocodeAddress, type GeocodeError } from '@/features/map/geocode';
import { isValidBusinessNumber } from '@/lib/business-number';
import { normalizePhone } from '@/lib/phone';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok } from '@/lib/result';
import { kstDateKey } from '@/lib/time';
import { WITHDRAWAL_ERRORS } from '@/server/accounts/withdrawal-errors';
import { hasRestorableWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import { encryptAccountNumber } from '@/server/payouts/account-crypto';
import { BANK_CODES, SHOP_CATEGORIES, type ShopCategory } from '@/server/policy';
import { scheduleShopReview } from '@/server/shops/ai-review';
import { applicationDocWait } from '@/server/shops/business-doc-intake';
import { recordBusinessDocIntake } from '@/server/shops/business-doc-wait-store';
import { checkBusinessWithNts, ntsBlockError, ntsRecord } from '@/server/shops/nts';
import { assertBusinessDocPath } from '@/server/storage';

import { ACCOUNT_MODE_COOKIE, ACCOUNT_MODE_COOKIE_OPTIONS } from './account-mode';
import { lockOwnerAccount, saveOwnerAccount } from './account-store';
import { getSessionUser, loadAccount } from './current-account';
import { AUTH_ERRORS } from './require';

const text = z.string().trim().min(1);
/** 하이픈 넣은 모양으로 맞춰 저장한다(10/28 결정). 지역번호·070·0507 안심번호·대표번호도 받는다. 번호 모양이 아니면 실패 */
const phone = z
  .string()
  .transform((value) => normalizePhone(value))
  .pipe(z.string());
/** 하이픈·공백을 빼고 숫자만 */
const digits = (pattern: RegExp) =>
  z
    .string()
    .transform((value) => value.replace(/[-\s]/g, ''))
    .pipe(z.string().regex(pattern));

const inputSchema = z.object({
  owner: z.object({ name: text, phone }),
  shop: z.object({
    businessName: text,
    representativeName: text,
    businessRegistrationNumber: digits(/^\d{10}$/),
    openedOn: z.iso.date(),
    businessDocPath: text,
    name: text,
    category: z.enum(SHOP_CATEGORIES.map((c) => c.key) as [ShopCategory, ...ShopCategory[]]),
    phone,
    roadAddress: text,
    addressDetail: z
      .string()
      .trim()
      .optional()
      .transform((value) => value || null),
  }),
  payout: z.object({
    bankCode: z.enum(BANK_CODES),
    accountNumber: digits(/^\d{8,16}$/),
    accountHolder: text,
  }),
  agreements: z.object({
    supplier: z.boolean(),
    privacy: z.boolean(),
    payoutInfo: z.boolean(),
  }),
});

export type CreateOwnerAccountInput = {
  owner: { name: string; phone: string };
  shop: {
    businessName: string;
    representativeName: string;
    /** 숫자 10자리(하이픈 있어도 됨) */
    businessRegistrationNumber: string;
    /** YYYY-MM-DD */
    openedOn: string;
    /** createBusinessDocUploadUrl로 올린 경로 */
    businessDocPath: string;
    name: string;
    category: ShopCategory;
    phone: string;
    roadAddress: string;
    addressDetail?: string;
  };
  payout: { bankCode: string; accountNumber: string; accountHolder: string };
  /** 동의 문구 2장의 필수 3개: 원장님 이용약관, 개인정보 수집·이용(원장님), 정산을 위한 정보 제공 */
  agreements: { supplier: true; privacy: true; payoutInfo: true };
};

/** 실패하면 주소 후보(ADDRESS_AMBIGUOUS일 때 candidates)도 같이 온다(#51) */
export type CreateOwnerAccountResult =
  { ok: true; data: { ownerId: string; shopId: string } } | { ok: false; error: GeocodeError };

/**
 * 원장님 계정·샵(승인 대기)·정산 계좌·약관 동의를 한 번에 만든다.
 * 좌표·지역은 화면에서 받지 않고 서버가 geocodeAddress(#51)로 만든다. 계좌번호는 암호화해서 저장하고 뒷자리 4개만 따로 둔다.
 * 전화번호는 하이픈 넣은 모양으로 맞춘다. 성공하면 원장님 모드로 두고 결과를 돌려준다(화면이 /owner로 이동).
 * 저장한 뒤 AI 입점 심사(scheduleShopReview, A-115)를 응답 뒤로 예약한다.
 * 샵 없는 원장님 쪽 계정(나왔거나 내보내진 디자이너·매니저, S-415)은 계정을 새로 만들지 않고 그 계정에 샵을 만든다.
 * 이름·번호는 넘긴 값으로 고친다(가입 화면은 readOwnerProfile로 미리 채운다). 이미 샵에 연결된 계정이면 ALREADY_EXISTS.
 * 되살리기 기간 안에 탈퇴한 원장님 계정이 있으면 새로 만들지 않고 WITHDRAWN_RESTORABLE(가입 화면이 [계정 되살리기]를 안내, #154)
 */
export async function createOwnerAccount(
  input: CreateOwnerAccountInput,
): Promise<CreateOwnerAccountResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '입력한 내용을 다시 확인해 주세요');
  const { owner, shop, payout, agreements } = parsed.data;
  if (Object.values(agreements).includes(false)) {
    return fail('REQUIRED_TERMS_MISSING', '필수 항목에 모두 동의해 주세요');
  }
  // 화면에서도 보지만, 화면을 거치지 않은 요청도 막는다(#205)
  if (!isValidBusinessNumber(shop.businessRegistrationNumber)) {
    return fail('INVALID_INPUT', '사업자등록번호를 다시 확인해 주세요');
  }
  const now = await getRequestNow();
  if (shop.openedOn > kstDateKey(now)) {
    return fail('INVALID_INPUT', '개업일자를 다시 확인해 주세요');
  }

  const user = await getSessionUser();
  if (!user) return fail('UNAUTHENTICATED', AUTH_ERRORS.UNAUTHENTICATED);
  // 등록증은 가입 중 본인 폴더(business-docs/users/{userId}/)에 올린 것만 받는다
  const docPath = await assertBusinessDocPath({ userId: user.userId }, shop.businessDocPath);
  if (!docPath.ok) return docPath;
  // 주소 변환(외부 API)을 부르기 전에 이미 샵이 있는지 먼저 본다. 동시에 두 번 눌러도 저장 단계에서 한 번만 된다.
  // 탈퇴한 계정은 세지 않는다. 되살리기 기간이 지났으면 새로 가입할 수 있다(#154)
  const account = await loadAccount(getDb(), user.userId, 'owner');
  const anyOwner = await getDb()
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.userId, user.userId));
  if (account?.shopId || (!account?.ownerId && anyOwner.length > 0))
    return fail('ALREADY_EXISTS', ALREADY_EXISTS_MESSAGE);
  const restorable = { userId: user.userId, accountType: 'owner', now } as const;
  if (await hasRestorableWithdrawal(getDb(), restorable)) {
    return fail('WITHDRAWN_RESTORABLE', WITHDRAWAL_ERRORS.WITHDRAWN_RESTORABLE);
  }

  // 국세청 사업자등록 진위확인(#208). 다름·휴업·폐업이면 저장하지 않고, 국세청이 응답하지 않으면 막지 않고 '확인 못 함'으로 남긴다
  const nts = await checkBusinessWithNts({
    businessNumber: shop.businessRegistrationNumber,
    openedOn: shop.openedOn,
    representativeName: shop.representativeName,
  });
  const ntsBlocked = ntsBlockError(nts);
  if (ntsBlocked) return ntsBlocked;

  const geo = await geocodeAddress(shop.roadAddress);
  if (!geo.ok) return geo;

  const saved = await getDb().transaction(async (tx) => {
    // 주소 변환을 기다리는 사이 탈퇴한 경우도 저장 전에 한 번 더 본다. 탈퇴하는 중이면 계정 줄에서 기다렸다가 본다
    await lockOwnerAccount(tx, user.userId);
    if (await hasRestorableWithdrawal(tx, restorable)) return 'restorable' as const;
    const created = await saveOwnerAccount(tx, {
      userId: user.userId,
      owner,
      shop: {
        name: shop.name,
        category: shop.category,
        phone: shop.phone,
        roadAddress: geo.data.roadAddress,
        jibunAddress: geo.data.jibunAddress,
        addressDetail: shop.addressDetail,
        sido: geo.data.region.sido,
        sigungu: geo.data.region.sigungu,
        sigunguCode: geo.data.region.sigunguCode,
        location: { lat: geo.data.lat, lng: geo.data.lng },
        businessName: shop.businessName,
        representativeName: shop.representativeName,
        businessRegistrationNumber: shop.businessRegistrationNumber,
        openedOn: shop.openedOn,
        businessDocPath: shop.businessDocPath,
        ...ntsRecord(nts, now),
      },
      payout: {
        bankCode: payout.bankCode,
        accountNumberEncrypted: encryptAccountNumber(payout.accountNumber),
        accountLast4: payout.accountNumber.slice(-4),
        accountHolder: payout.accountHolder,
      },
    });
    // 등록증은 바로 뒤의 AI 입점 심사가 가린다. 그때까지 아무도 원본을 열지 못하고 승인하지 못하게 대기로 받는다(A-115, #907)
    if (created) {
      await recordBusinessDocIntake(tx, {
        shopId: created.shopId,
        path: shop.businessDocPath,
        wait: applicationDocWait(),
        now,
      });
    }
    return created;
  });
  if (saved === 'restorable') {
    return fail('WITHDRAWN_RESTORABLE', WITHDRAWAL_ERRORS.WITHDRAWN_RESTORABLE);
  }
  if (!saved) return fail('ALREADY_EXISTS', ALREADY_EXISTS_MESSAGE);

  // 응답을 보낸 뒤 AI 입점 심사(A-115). 모두 맞으면 자동 승인되고, 아니면 승인 대기로 운영자가 본다
  scheduleShopReview(saved.shopId);
  (await cookies()).set(ACCOUNT_MODE_COOKIE, 'owner', ACCOUNT_MODE_COOKIE_OPTIONS);
  return ok(saved);
}

const ALREADY_EXISTS_MESSAGE = '이미 원장님 계정이 있어요';

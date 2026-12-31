// 계정 만들기와 약관 동의 기록 (DB, #47 4·5장). 서버에서만 부른다.
// 화면이 부르는 'use server' 함수(customer-account.ts, owner-account.ts)가 권한·입력을 확인한 뒤 이 함수들을 부른다.
// 'use server' 파일에서 내보내는 함수는 화면에서 바로 부를 수 있으므로, db를 받는 함수는 여기에 둔다.

import 'server-only';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  owners,
  payoutAccounts,
  shopMembers,
  shops,
  termsAgreements,
} from '@/db/schema';
import type { AccountType, TermsType } from '@/db/schema/accounts';
import type { NtsCheckResult } from '@/db/schema/shops';
import type { GeoPoint } from '@/db/schema/types';
import { type OptionalConsentType, TERMS_VERSIONS } from '@/server/policy';

export type { OptionalConsentType };

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update'>;

/** 고객 가입의 필수 동의(만 14세 이상 확인 포함, C-104·#47 1장). 나머지는 아래 선택 동의 */
export const CUSTOMER_REQUIRED_TERMS = [
  'age14',
  'service',
  'privacy',
  'location',
] as const satisfies readonly TermsType[];

/**
 * 고객이 고르는 선택 동의. 둘 다 광고성 정보라 따로 받고 따로 철회한다(#267, 11/8).
 * interest_alert: 관심 동네·관심 샵 새 매물 알림(W17은 이 동의만 본다). marketing: 이벤트·혜택 소식
 */
export const OPTIONAL_CUSTOMER_TERMS = [
  'interest_alert',
  'marketing',
] as const satisfies readonly TermsType[];
export type OptionalTerms = (typeof OPTIONAL_CUSTOMER_TERMS)[number];

/**
 * 고객이 가입 뒤 켜고 끄는 선택 동의 전체(setOptionalConsent). 가입 때 받는 둘에 조건 알림의
 * '밤 9시~아침 8시에도 받기'(night_alert, C-604 #750)를 더한다. night_alert는 가입 때 받지 않고 조건 알림 설정 화면에서만 받는다
 */
export const OPTIONAL_CONSENT_TYPES = [
  ...OPTIONAL_CUSTOMER_TERMS,
  'night_alert',
] as const satisfies readonly OptionalConsentType[];

export function isOptionalTerms(value: string): value is OptionalTerms {
  return (OPTIONAL_CUSTOMER_TERMS as readonly string[]).includes(value);
}

/** 가입·동의 직후 한 번 보여주는 처리 결과 한 줄(동의 문구 6-1장) */
export type ConsentNotice = { type: OptionalTerms; agreedAt: Date };

/** 프로필 이름을 받지 못했을 때의 첫 닉네임 */
export const DEFAULT_CUSTOMER_NICKNAME = '고객';

/**
 * 고객 계정과 약관 동의 기록을 저장한다. 이미 고객 계정이 있으면 아무것도 저장하지 않고 null.
 * 고른 선택 동의는 동의 시각을 돌려준다(가입 직후 처리 결과 안내). 둘이 함께 저장되도록 트랜잭션 안에서 부른다
 */
export async function saveCustomerAccount(
  tx: Db,
  input: {
    userId: string;
    /** 예약자 이름(#375) */
    name: string;
    nickname: string;
    phone: string;
    optionalTerms: readonly OptionalTerms[];
  },
): Promise<{ customerId: string; consentNotices: ConsentNotice[] } | null> {
  const [customer] = await tx
    .insert(customers)
    .values({
      userId: input.userId,
      name: input.name,
      nickname: input.nickname,
      phone: input.phone,
    })
    // 탈퇴하지 않은 고객 계정이 이미 있으면 저장하지 않는다(한 로그인에 하나, 0023 부분 unique, #154)
    .onConflictDoNothing({ target: customers.userId, where: sql`${customers.withdrawnAt} is null` })
    .returning({ id: customers.id });
  if (!customer) return null;

  const termsTypes: TermsType[] = [
    ...CUSTOMER_REQUIRED_TERMS,
    ...OPTIONAL_CUSTOMER_TERMS.filter((type) => input.optionalTerms.includes(type)),
  ];
  const agreed = await tx
    .insert(termsAgreements)
    .values(
      termsTypes.map((termsType) => ({
        userId: input.userId,
        accountType: 'customer',
        termsType,
        version: TERMS_VERSIONS[termsType],
      })),
    )
    .returning({ termsType: termsAgreements.termsType, agreedAt: termsAgreements.agreedAt });
  const consentNotices = OPTIONAL_CUSTOMER_TERMS.flatMap((type) => {
    const row = agreed.find((r) => r.termsType === type);
    return row ? [{ type, agreedAt: row.agreedAt }] : [];
  });
  return { customerId: customer.id, consentNotices };
}

/** 선택 동의 하나의 지금 상태 */
export type OptionalConsent = {
  /** 지금 동의한 상태인지 */
  agreed: boolean;
  /** 동의한 상태면 동의한 시각, 아니면 null */
  agreedAt: Date | null;
  /** 동의하지 않은 상태면 마지막으로 철회한 시각(한 번도 동의한 적 없으면 null), 동의한 상태면 null */
  withdrawnAt: Date | null;
};

/** 광고성 정보 수신(marketing) 동의 상태. 예전 이름이라 OptionalConsent와 같다 */
export type MarketingConsent = OptionalConsent;

/** 선택 동의(관심 알림·이벤트 혜택·밤에도 받기)의 지금 상태 */
export type OptionalConsents = Record<OptionalConsentType, OptionalConsent>;

type ConsentRow = { agreedAt: Date; withdrawnAt: Date | null };

/** 한 종류의 동의 기록들로 지금 상태를 만든다. 철회하지 않은 기록이 있으면 동의한 상태 */
export function toOptionalConsent(rows: readonly ConsentRow[]): OptionalConsent {
  const latest = (dates: Date[]) =>
    dates.reduce<Date | null>((a, b) => (a && a >= b ? a : b), null);
  const agreedAt = latest(rows.filter((r) => r.withdrawnAt === null).map((r) => r.agreedAt));
  if (agreedAt) return { agreed: true, agreedAt, withdrawnAt: null };
  return {
    agreed: false,
    agreedAt: null,
    withdrawnAt: latest(rows.flatMap((r) => (r.withdrawnAt ? [r.withdrawnAt] : []))),
  };
}

/** 선택 동의 하나의 상태를 읽는다 */
export async function readOptionalConsent(
  db: Pick<Db, 'select'>,
  userId: string,
  accountType: AccountType,
  termsType: OptionalConsentType,
): Promise<OptionalConsent> {
  const rows = await db
    .select({ agreedAt: termsAgreements.agreedAt, withdrawnAt: termsAgreements.withdrawnAt })
    .from(termsAgreements)
    .where(consentOf(userId, accountType, termsType));
  return toOptionalConsent(rows);
}

/** 선택 동의의 상태를 한 번에 읽는다(내 정보 알림 설정, 조건 알림 설정) */
export async function readOptionalConsents(
  db: Pick<Db, 'select'>,
  userId: string,
  accountType: AccountType,
): Promise<OptionalConsents> {
  const rows = await db
    .select({
      termsType: termsAgreements.termsType,
      agreedAt: termsAgreements.agreedAt,
      withdrawnAt: termsAgreements.withdrawnAt,
    })
    .from(termsAgreements)
    .where(
      and(
        eq(termsAgreements.userId, userId),
        eq(termsAgreements.accountType, accountType),
        inArray(termsAgreements.termsType, [...OPTIONAL_CONSENT_TYPES]),
      ),
    );
  const of = (type: OptionalConsentType) =>
    toOptionalConsent(rows.filter((r) => r.termsType === type));
  return {
    interest_alert: of('interest_alert'),
    marketing: of('marketing'),
    night_alert: of('night_alert'),
  };
}

/** 광고성 정보 수신(marketing) 동의 상태를 읽는다 */
export function readMarketingConsent(
  db: Pick<Db, 'select'>,
  userId: string,
  accountType: AccountType,
): Promise<MarketingConsent> {
  return readOptionalConsent(db, userId, accountType, 'marketing');
}

/**
 * 이 로그인의 탈퇴하지 않은 고객 계정을 잠근다. 두 탭에서 같은 순간에 누른 저장과 탈퇴가 차례로 돈다.
 * 계정이 없으면(잠금을 기다리는 사이 탈퇴한 경우 포함) null. 트랜잭션 안에서 부른다
 */
export async function lockCustomerAccount(
  tx: Pick<Db, 'select'>,
  userId: string,
): Promise<{ customerId: string } | null> {
  const [customer] = await tx
    .select({ customerId: customers.id })
    .from(customers)
    .where(and(eq(customers.userId, userId), isNull(customers.withdrawnAt)))
    .for('no key update');
  return customer ?? null;
}

/**
 * 고객의 선택 동의 하나를 켜거나 끈다. 켜면 동의 기록을 새로 더하고(이미 켜져 있으면 그대로),
 * 끄면 철회하지 않은 기록에 철회 시각을 남긴다. 기록은 지우지 않는다. 트랜잭션 안에서 부른다.
 * 같은 순간에 두 번 켜도 기록이 한 줄이게 고객 계정을 잠그고 본다(#1127). 그 사이 탈퇴했으면 바꾸지 않고 null
 */
export async function writeOptionalConsent(
  tx: Db,
  userId: string,
  accountType: 'customer',
  termsType: OptionalConsentType,
  agree: boolean,
): Promise<OptionalConsent | null> {
  if (!(await lockCustomerAccount(tx, userId))) return null;
  const current = await readOptionalConsent(tx, userId, accountType, termsType);
  if (current.agreed === agree) return current;

  if (agree) {
    await tx.insert(termsAgreements).values({
      userId,
      accountType,
      termsType,
      version: TERMS_VERSIONS[termsType],
    });
  } else {
    await tx
      .update(termsAgreements)
      .set({ withdrawnAt: sql`now()` })
      .where(and(consentOf(userId, accountType, termsType), isNull(termsAgreements.withdrawnAt)));
  }
  return readOptionalConsent(tx, userId, accountType, termsType);
}

/** 광고성 정보 수신(marketing) 동의를 켜거나 끈다 */
export function writeMarketingConsent(
  tx: Db,
  userId: string,
  accountType: 'customer',
  agree: boolean,
): Promise<MarketingConsent | null> {
  return writeOptionalConsent(tx, userId, accountType, 'marketing', agree);
}

function consentOf(userId: string, accountType: AccountType, termsType: OptionalConsentType) {
  return and(
    eq(termsAgreements.userId, userId),
    eq(termsAgreements.accountType, accountType),
    eq(termsAgreements.termsType, termsType),
  );
}

/**
 * 원장님 가입 때 남기는 약관 동의(S-101, 동의 문구 2장, 10/28 결정). 화면의 필수 3개 중 '정산을 위한 정보 제공'은
 * supplier(원장님 이용약관)에 포함해서 두 줄로 남긴다. 고객용 이용약관(service)과 광고성 정보 수신(marketing)은 받지 않는다
 */
export const OWNER_TERMS = ['supplier', 'privacy'] as const satisfies readonly TermsType[];

/** 초대 링크로 들어오는 서브관리자의 필수 동의(S-415, 동의 문구 9-1 이용 조건·9-2 개인정보). 원장님 이용약관은 받지 않는다 */
export const STAFF_TERMS = ['staff', 'privacy'] as const satisfies readonly TermsType[];

/**
 * 서브관리자(디자이너·매니저)의 원장님 쪽 계정과 동의를 저장한다(S-415). 입점 신청이 아니라서 샵·정산 계좌는 만들지 않는다.
 * 이미 원장님 쪽 계정이 있으면 아무것도 저장하지 않고 null. 샵 연결은 부르는 쪽(초대 받기)이 같은 트랜잭션에서 만든다
 */
export async function saveStaffAccount(
  tx: Db,
  input: { userId: string; name: string; phone: string },
): Promise<{ ownerId: string } | null> {
  const [owner] = await tx
    .insert(owners)
    .values(input)
    .onConflictDoNothing({ target: owners.userId, where: sql`${owners.withdrawnAt} is null` })
    .returning({ id: owners.id });
  if (!owner) return null;
  await tx.insert(termsAgreements).values(
    STAFF_TERMS.map((termsType) => ({
      userId: input.userId,
      accountType: 'owner' as const,
      termsType,
      version: TERMS_VERSIONS[termsType],
    })),
  );
  return { ownerId: owner.id };
}

export type NewOwnerAccount = {
  userId: string;
  owner: { name: string; phone: string };
  /** 화면에서 받은 값과 서버가 주소로 만든 좌표·지역(geocodeAddress) */
  shop: {
    name: string;
    category: string;
    phone: string;
    roadAddress: string;
    jibunAddress: string | null;
    addressDetail: string | null;
    sido: string;
    sigungu: string;
    sigunguCode: string;
    location: GeoPoint;
    businessName: string;
    representativeName: string;
    businessRegistrationNumber: string;
    openedOn: string;
    businessDocPath: string;
    /** 국세청 진위확인 결과(#208). 건너뛰었으면 비운다 */
    ntsCheck?: NtsCheckResult | null;
    ntsCheckedAt?: Date | null;
  };
  /** 계좌번호는 암호화한 값만 받는다 */
  payout: {
    bankCode: string;
    accountNumberEncrypted: string;
    accountLast4: string;
    accountHolder: string;
  };
};

/**
 * 이 로그인의 탈퇴하지 않은 원장님 쪽 계정을 잠근다. 같은 계정의 입점 신청·초대 받기·탈퇴가 차례로 돈다.
 * 계정이 없으면 null. 트랜잭션 안에서 부른다
 */
export async function lockOwnerAccount(
  tx: Pick<Db, 'select'>,
  userId: string,
): Promise<{ ownerId: string } | null> {
  const [owner] = await tx
    .select({ ownerId: owners.id })
    .from(owners)
    .where(and(eq(owners.userId, userId), isNull(owners.withdrawnAt)))
    .for('no key update');
  return owner ?? null;
}

/**
 * 새 샵의 원장님이 될 계정. 원장님 쪽 계정이 없으면 만든다. 샵 없는 계정(나왔거나 내보내진 디자이너·매니저, S-415)이면
 * 새로 만들지 않고 이름·번호만 넘긴 값으로 고쳐 그 계정을 쓴다. 이미 샵에 연결된 계정이면 아무것도 바꾸지 않고 null
 */
async function ownerForNewShop(
  tx: Db,
  input: Pick<NewOwnerAccount, 'userId' | 'owner'>,
): Promise<string | null> {
  let account = await lockOwnerAccount(tx, input.userId);
  if (!account) {
    const [created] = await tx
      .insert(owners)
      .values({ userId: input.userId, ...input.owner })
      // 탈퇴하지 않은 원장님 쪽 계정은 한 로그인에 하나(0023 부분 unique, #154)
      .onConflictDoNothing({ target: owners.userId, where: sql`${owners.withdrawnAt} is null` })
      .returning({ id: owners.id });
    if (created) return created.id;
    // 다른 창에서 동시에 계정을 만들었다(두 번 누름, 초대 받기). 그 계정으로 다시 본다
    account = await lockOwnerAccount(tx, input.userId);
    if (!account) return null;
  }
  const [connected] = await tx
    .select({ id: shopMembers.id })
    .from(shopMembers)
    .where(and(eq(shopMembers.ownerId, account.ownerId), isNull(shopMembers.endedAt)));
  if (connected) return null;
  await tx.update(owners).set(input.owner).where(eq(owners.id, account.ownerId));
  return account.ownerId;
}

/**
 * 원장님 계정·샵·정산 계좌·약관 동의를 저장한다(S-101, S-107). 샵 없는 원장님 쪽 계정이면 그 계정에 샵을 만든다(S-415).
 * 이미 샵에 연결된 계정(원장님, 디자이너·매니저)이면 아무것도 저장하지 않고 null.
 * 샵은 승인 대기(pending)·영업시간 빈 목록·PG 셀러 등록 전(not_registered)으로 시작한다(DB 기본값).
 * 모두 함께 저장되도록 트랜잭션 안에서 부른다
 */
export async function saveOwnerAccount(
  tx: Db,
  input: NewOwnerAccount,
): Promise<{ ownerId: string; shopId: string } | null> {
  const ownerId = await ownerForNewShop(tx, input);
  if (!ownerId) return null;

  // 샵을 만들면 DB 트리거(shops_add_owner_member, 0037)가 같은 트랜잭션에서 원장님 연결(shop_members)도 만든다(S-415)
  const [shop] = await tx
    .insert(shops)
    .values({ ownerId, ...input.shop })
    .returning({ id: shops.id });
  await tx.insert(payoutAccounts).values({ shopId: shop.id, ...input.payout });

  await tx.insert(termsAgreements).values(
    OWNER_TERMS.map((termsType) => ({
      userId: input.userId,
      accountType: 'owner' as const,
      termsType,
      version: TERMS_VERSIONS[termsType],
    })),
  );
  return { ownerId, shopId: shop.id };
}

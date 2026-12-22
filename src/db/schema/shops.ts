// 샵 테이블 (docs/schema-v1.md 2장, S-101~S-107, A-101).
// 통신판매업 신고번호는 받지 않는다(10/13 결정).

import { type AnyColumn, type SQL, sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { PUBLISH_PAUSE_CODES } from '@/server/policy/admin-notice';
import { SERVICE_TYPE_KEYS, SHOP_CATEGORY_KEYS } from '@/server/policy/catalog';

import { owners, profiles } from './accounts';
import {
  createdAt,
  designerNameCheck,
  designerPairCheck,
  geographyPoint,
  inValues,
  timestamptz,
  updatedAt,
} from './types';

/**
 * 입점 상태(연결 #13, #50): 승인 대기 / 승인 / 반려 / 탈퇴(원장님이 탈퇴함, #154). 고객 화면·지도·매물 등록은 approved만 보므로
 * 탈퇴한 샵은 저절로 빠진다. 30일 안에 되살리면 탈퇴 전 상태(account_withdrawals.shop_status_before)로 돌아간다
 */
export const SHOP_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
/** 국세청 사업자등록 진위확인 결과(#208): 맞음 / 국세청이 응답하지 않아 확인 못 함. 다름·휴폐업이면 저장하지 않아서 그 값은 없다 */
export const NTS_CHECKS = ['verified', 'unavailable'] as const;
export type NtsCheckResult = (typeof NTS_CHECKS)[number];
export type ShopStatus = (typeof SHOP_STATUSES)[number];

/** 토스페이먼츠 지급대행 셀러 상태. approved일 때만 지급을 요청한다 */
export const PG_SELLER_STATUSES = ['not_registered', 'requested', 'approved', 'rejected'] as const;
export type PgSellerStatus = (typeof PG_SELLER_STATUSES)[number];

/** 샵 이미지 종류: 대표 1장 / 스타일(최대 10장) */
export const SHOP_IMAGE_KINDS = ['main', 'style'] as const;
export type ShopImageKind = (typeof SHOP_IMAGE_KINDS)[number];

/**
 * 추가 요금 옵션 한 줄(S-111, #658·#659, 11/29). 원장님이 메뉴에 적고, 매물·시간대 서비스에 올릴 때 그대로 복사한다.
 * id는 줄을 만들 때 정하고 이름·금액을 고쳐도 바꾸지 않는다(3-B에서 손님이 고른 옵션을 이 id로 가리킨다).
 * amount는 할인 없이 그대로 받는 금액(원). group이 같은 줄끼리는 하나만 고른다(없으면 따로 고른다).
 * 타입은 스키마가 서버 코드를 가져오지 않게 여기 두고(11/30 nnoinn), 한도 숫자는 정책 파일(src/server/policy/extra-options.ts)에 있다.
 * 줄 안의 모양은 메뉴 저장 검사가 보고, DB는 배열인지와 줄 수만 본다
 */
export type ExtraOption = { id: string; name: string; amount: number; group?: string };

/**
 * 추가 요금 옵션 칸의 check: 배열이고 EXTRA_OPTIONS_PER_MENU(10줄) 이하.
 * 스키마가 서버 정책 파일을 가져오지 않게 숫자를 여기 쓰고, 같은 값인지는 DB 테스트가 정책 값으로 확인한다
 */
export function extraOptionsCheck(column: AnyColumn): SQL {
  return sql`jsonb_typeof(${column}) = 'array' and jsonb_array_length(${column}) <= 10`;
}

/** 요일별 영업시간. weekday 0=일 ~ 6=토, 시각은 한국 시간. 형식은 저장 전에 zod로 검사한다 */
export type BusinessHours = (
  { weekday: number; open: string; close: string } | { weekday: number; closed: true }
)[];

/** 샵(원장님 프로필) */
export const shops = pgTable(
  'shops',
  {
    id: uuid().primaryKey().defaultRandom(),
    // MVP는 원장님 하나에 샵 하나
    ownerId: uuid()
      .notNull()
      .unique('shops_owner_id_unique')
      .references(() => owners.id),
    name: text().notNull(),
    category: text().notNull(),
    phone: text().notNull(),
    // 도로명 주소(좌표 변환 기준). 좌표·지역은 서버가 geocodeAddress(#51)로 만든다
    roadAddress: text().notNull(),
    jibunAddress: text(),
    addressDetail: text(),
    sido: text().notNull(),
    sigungu: text().notNull(),
    // 지역 필터·동네 선택·관심 지역 기준(X-502)
    sigunguCode: text().notNull(),
    location: geographyPoint().notNull(),
    // 가입 때는 빈 목록으로 시작하고 매장 설정(O2)에서 입력한다(#47)
    businessHours: jsonb()
      .$type<BusinessHours>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    description: text(),
    instagramUrl: text(),
    naverPlaceUrl: text(),
    // 사업자 정보(입점 심사). 승인 뒤에는 운영자만 고친다(#50)
    businessName: text().notNull(),
    representativeName: text().notNull(),
    businessRegistrationNumber: text().notNull(),
    openedOn: date({ mode: 'string' }).notNull(),
    // 비공개 버킷 business-docs 안의 경로. 원장님이 탈퇴하고 30일이 지나면 파일을 지우고 비운다(#154)
    businessDocPath: text(),
    // 국세청 사업자등록 진위확인(#208). 마지막으로 확인한 결과와 시각. 비어 있으면 확인 안 함(키가 없는 개발 환경이나 이 기능 전에 만든 샵)
    ntsCheck: text(),
    ntsCheckedAt: timestamptz(),
    status: text().notNull().default('pending'),
    rejectionReason: text(),
    // 입점 신청(다시 신청 포함) 시각
    appliedAt: timestamptz().notNull().defaultNow(),
    reviewedAt: timestamptz(),
    reviewedBy: uuid().references(() => profiles.id),
    // 운영자가 새 매물 게시를 멈춘 시각·사유(#373 ④, #433). 비어 있으면 게시할 수 있다.
    // 새 등록만 막고 이미 등록한 매물(게시예정 포함)은 그대로다. 누가 멈추고 풀었는지는 admin_actions에 남는다
    publishPausedAt: timestamptz(),
    // 운영자가 쓴 사유(원장님에게 숨김)
    publishPausedReason: text(),
    // 원장님에게 보여 줄 사유 코드(#489, 정책 PUBLISH_PAUSE_CODES). 0021 전에 멈춘 샵은 other
    publishPausedCode: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('shops_category_check', inValues(t.category, SHOP_CATEGORY_KEYS)),
    check('shops_status_check', inValues(t.status, SHOP_STATUSES)),
    // 사업자등록증은 탈퇴한 샵에서만 비울 수 있다(#154)
    check(
      'shops_business_doc_path_check',
      sql`${t.businessDocPath} is not null or ${t.status} = 'withdrawn'`,
    ),
    check(
      'shops_nts_check_check',
      sql`${t.ntsCheck} is null or ${inValues(t.ntsCheck, NTS_CHECKS)}`,
    ),
    // 결과와 시각은 같이 채우고 같이 비운다
    check('shops_nts_checked_at_check', sql`(${t.ntsCheck} is null) = (${t.ntsCheckedAt} is null)`),
    // 멈춘 시각·사유·사유 코드는 같이 채우고 같이 비운다
    check(
      'shops_publish_pause_check',
      sql`(${t.publishPausedAt} is null) = (${t.publishPausedReason} is null) and (${t.publishPausedAt} is null) = (${t.publishPausedCode} is null)`,
    ),
    check(
      'shops_publish_paused_code_check',
      sql`${t.publishPausedCode} is null or ${inValues(t.publishPausedCode, PUBLISH_PAUSE_CODES)}`,
    ),
    index('shops_location_idx').using('gist', t.location),
    index('shops_status_idx').on(t.status),
    index('shops_sigungu_code_idx').on(t.sigunguCode),
  ],
).enableRLS();

/**
 * AI 입점 심사 결과(A-115, #660 12/7 승인): 자동 승인 / 운영자 확인 필요.
 * AI가 실패하거나 한도에 걸린 것은 결과가 아니라 걸린 이유 한 줄(ai_failed·ai_limit 등)이라 운영자 확인으로 넘어간다
 */
export const SHOP_REVIEW_RESULTS = ['auto_approved', 'needs_admin'] as const;
export type ShopReviewResult = (typeof SHOP_REVIEW_RESULTS)[number];

/** AI가 사업자등록증에서 읽은 값(A-115). 못 읽은 값은 null. 원장님이 적은 값은 AI에게 주지 않는다 */
export type ShopReviewReadValues = {
  businessRegistrationNumber: string | null;
  businessName: string | null;
  representativeName: string | null;
  openedOn: string | null;
  address: string | null;
  // 업태·종목
  businessType: string | null;
  businessItem: string | null;
};

/**
 * 걸린 이유 한 줄(A-115). code는 서버 코드에 두고(종류가 늘 수 있다) DB는 배열인지만 본다.
 * applied는 원장님이 적은 값, document는 등록증 값, count는 같은 번호 샵 수처럼 셀 수 있는 것.
 * 탈퇴 30일 뒤 정리(#154)에서는 code만 남긴다
 */
export type ShopReviewIssue = { code: string; applied?: string; document?: string; count?: number };

/**
 * AI 입점 심사 결과(A-115, #660 12/7 승인, 0034). 입점 신청(다시 신청 포함) 한 번에 한 줄이라 지난 심사도 남는다.
 * 신청을 저장한 뒤 서버가 한 번 심사해서 남기고, 다시 돌리지 않는다(줄이 없으면 운영자 화면에 "AI 확인 안 됨").
 * 국세청 결과는 shops.nts_check를 그대로 쓴다. 탈퇴 30일 뒤 정리(#154)에서 읽은 값을 비우고 걸린 이유는 코드만 남긴다
 */
export const shopReviews = pgTable(
  'shop_reviews',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    // 이 심사가 본 신청 시각(그때의 shops.applied_at)
    appliedAt: timestamptz().notNull(),
    result: text().$type<ShopReviewResult>().notNull(),
    // AI가 읽은 값. AI가 실패했거나 부르지 않았거나 탈퇴 정리로 지웠으면 비어 있다
    readValues: jsonb().$type<ShopReviewReadValues>(),
    // 걸린 이유 목록. 자동 승인이면 빈 목록
    issues: jsonb()
      .$type<ShopReviewIssue[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // 읽은 모델. AI를 부르지 않았으면(키 없음·한도) 비어 있다
    model: text(),
    // 확인을 끝낸 시각
    checkedAt: timestamptz().notNull(),
    // 탈퇴 정리로 읽은 값을 지운 시각(#154)
    erasedAt: timestamptz(),
  },
  (t) => [
    check('shop_reviews_result_check', inValues(t.result, SHOP_REVIEW_RESULTS)),
    check('shop_reviews_issues_check', sql`jsonb_typeof(${t.issues}) = 'array'`),
    // 자동 승인이면 걸린 이유가 없고, 운영자 확인이면 하나 이상이다
    check(
      'shop_reviews_result_issues_check',
      sql`(${t.result} = 'auto_approved') = (${t.issues} = '[]'::jsonb)`,
    ),
    check(
      'shop_reviews_read_values_check',
      sql`${t.readValues} is null or (jsonb_typeof(${t.readValues}) = 'object' and ${t.model} is not null)`,
    ),
    // 지웠으면 읽은 값이 비어 있다
    check('shop_reviews_erased_check', sql`${t.erasedAt} is null or ${t.readValues} is null`),
    // 같은 신청을 두 번 심사하지 않는다
    unique('shop_reviews_shop_id_applied_at_unique').on(t.shopId, t.appliedAt),
    // 운영자 입점 심사 목록의 'AI 자동 승인만 보기'
    index('shop_reviews_result_checked_at_idx').on(t.result, t.checkedAt),
  ],
).enableRLS();

/**
 * 등록증 가리기를 기다리는 이유(A-115, #907): 입점 신청 직후라 아직 AI 심사 전 / 등록증 한도에 걸림 /
 * AI를 부르지 못함(오류·과부하·시간 초과). 기다려도 풀리지 않는 실패는 저장하지 않으므로 여기에 없다
 */
export const BUSINESS_DOC_WAIT_REASONS = ['reviewing', 'ai_limit', 'ai_unavailable'] as const;
export type BusinessDocWaitReason = (typeof BUSINESS_DOC_WAIT_REASONS)[number];

/**
 * 등록증 가리기 대기(A-115, #907 12/19 nnoinn 승인, 0042). 주민등록번호 뒷자리를 아직 확인하지 못한 새 등록증이 샵마다 한 줄이다.
 * 새 등록증을 다시 올리면 같은 줄을 새 파일로 바꾸므로 대기 파일은 마지막에 올린 하나뿐이다. 가리기를 마치면 줄을 지운다.
 * 승인 전 샵은 shops.business_doc_path가 path와 같고(같으면 아직 가리지 않은 파일이라 누구도 열지 못하고 승인도 막는다),
 * 승인된 샵은 shops에 예전 등록증을 그대로 두고 가린 뒤에 바꾼다.
 * 끝내 가리지 못하면 원본을 지우고 gave_up_at을 채운다. 이 줄은 남아서 다시 발급해 달라는 안내에 쓴다
 */
export const businessDocWaits = pgTable(
  'business_doc_waits',
  {
    // 샵은 시드·테스트 정리에서만 지우므로 같이 지운다
    shopId: uuid()
      .primaryKey()
      .references(() => shops.id, { onDelete: 'cascade' }),
    // 가리기 전 원본의 경로(비공개 버킷 business-docs). 원본을 지우면 비운다
    path: text(),
    reason: text().$type<BusinessDocWaitReason>().notNull(),
    // 대기로 받은 시각. 7일과 다시 하는 간격을 여기서부터 센다
    uploadedAt: timestamptz().notNull(),
    // 정기 작업이 다시 해 본 횟수
    attempts: integer().notNull().default(0),
    // 다음에 다시 할 시각. 그만뒀으면 비어 있다
    nextTryAt: timestamptz(),
    // 끝내 가리지 못해 원본을 지운 시각. 비어 있으면 대기 중이다
    gaveUpAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('business_doc_waits_reason_check', inValues(t.reason, BUSINESS_DOC_WAIT_REASONS)),
    check('business_doc_waits_attempts_check', sql`${t.attempts} >= 0`),
    // 대기 중이면 파일과 다음에 할 시각이 있고, 그만뒀으면 둘 다 비어 있다
    check(
      'business_doc_waits_state_check',
      sql`(${t.gaveUpAt} is null) = (${t.path} is not null) and (${t.gaveUpAt} is null) = (${t.nextTryAt} is not null)`,
    ),
    // 정기 작업이 때가 된 파일을 찾는다
    index('business_doc_waits_next_try_at_idx')
      .on(t.nextTryAt)
      .where(sql`${t.gaveUpAt} is null`),
  ],
).enableRLS();

/** 정산 계좌 (샵과 1:1). 민감 정보라 샵과 테이블을 나눈다. 로그에 남기지 않는다 */
export const payoutAccounts = pgTable(
  'payout_accounts',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .unique('payout_accounts_shop_id_unique')
      .references(() => shops.id),
    bankCode: text().notNull(),
    // 계좌번호 암호문(AES-256-GCM, 키는 서버 환경변수 PAYOUT_ACCOUNT_ENCRYPTION_KEY).
    // 원장님이 탈퇴하고 30일이 지나면 예금주와 같이 지운다(빈 값). 은행과 뒷자리는 정산 기록으로 남긴다(#154)
    accountNumberEncrypted: text(),
    // 원장님 화면 표시용 뒷자리
    accountLast4: text().notNull(),
    accountHolder: text(),
    pgSellerId: text(),
    pgSellerStatus: text().notNull().default('not_registered'),
    pgSellerCheckedAt: timestamptz(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('payout_accounts_pg_seller_status_check', inValues(t.pgSellerStatus, PG_SELLER_STATUSES)),
    // 계좌번호와 예금주는 같이 지운다(#154)
    check(
      'payout_accounts_erased_check',
      sql`(${t.accountNumberEncrypted} is null) = (${t.accountHolder} is null)`,
    ),
  ],
).enableRLS();

/**
 * 정산 계좌 변경 기록 (#295, 11/1·11/10 결정). 계좌 바꿔치기 같은 사고가 나면 언제, 누가, 어떤 계좌로 바꿨는지의 근거다.
 * 전체 계좌번호와 예금주는 남기지 않고 은행·뒷자리만 남긴다. 가입 때 처음 등록하는 계좌와 같은 계좌로 다시 저장한 것은 남기지 않는다.
 * 고치기·지우기를 막는 트리거는 두지 않는다(회원 탈퇴 뒤 개인정보를 지울 때 같이 지울 수 있어서, #295)
 */
export const payoutAccountChanges = pgTable(
  'payout_account_changes',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    // 바꾼 사람(지금은 원장님 본인만)
    changedBy: uuid()
      .notNull()
      .references(() => profiles.id),
    // 바꾸기 전 계좌. 계좌 없이 만든 원장님(#213)이 매장 설정에서 처음 등록하면 비어 있다
    previousBankCode: text(),
    previousAccountLast4: text(),
    bankCode: text().notNull(),
    accountLast4: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('payout_account_changes_shop_id_created_at_idx').on(t.shopId, t.createdAt)],
).enableRLS();

/**
 * 디자이너 목록(S-414, #793 12/8 승인, 마이그레이션 0035). 메뉴·매물·시간대 서비스·부분 마감의 designer_id가 가리킨다
 * (비어 있으면 '정하지 않음'). 지우지 않고 숨긴다(hidden_at). 숨긴 디자이너는 고르는 목록에서 빠지고 지난 매물·예약은 그대로 이어진다.
 * - 같은 시간 매물 묶음은 designer_id로 판단한다(마이그레이션 ②, 0039). 비어 있으면 같은 시간의 모두와 묶인다
 * - 이름·직급·소개는 앞뒤 공백 없이 1자 이상, 각각 20·10·200자까지. 스키마가 서버 정책 파일을 가져오지 않게 숫자를 여기 쓰고,
 *   정책 값(DESIGNER_NAME_MAX·DESIGNER_TITLE_MAX·DESIGNER_INTRO_MAX)과 같은지는 DB 테스트가 확인한다
 */
export const designers = pgTable(
  'designers',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    // 이름. 매물·시간대 서비스에는 올릴 때 이름을 복사해 남긴다(지난 예약은 그때 이름)
    name: text().notNull(),
    // 직급(선택)
    title: text(),
    // 소개(선택)
    intro: text(),
    // 사진(선택): 공개 버킷 shop-images의 그 샵 폴더 경로. 서버가 만든 경로만 저장한다
    photoPath: text(),
    sortOrder: integer().notNull(),
    hiddenAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // 메뉴·매물의 "같은 샵 디자이너만" 외래 키가 가리키는 짝
    unique('designers_shop_id_id_unique').on(t.shopId, t.id),
    // 한 샵에서 숨기지 않은 디자이너끼리는 이름이 겹치지 않는다(숨긴 디자이너와는 겹쳐도 된다)
    uniqueIndex('designers_shop_id_name_visible_unique')
      .on(t.shopId, t.name)
      .where(sql`${t.hiddenAt} is null`),
    check('designers_name_check', designerTextCheck(t.name, 20)),
    check('designers_title_check', sql`${t.title} is null or ${designerTextCheck(t.title, 10)}`),
    check('designers_intro_check', sql`${t.intro} is null or ${designerTextCheck(t.intro, 200)}`),
  ],
).enableRLS();

/** 디자이너 글자 칸의 check: 앞뒤 공백이 없고 1자 이상 max자 이하. max는 코드 안의 숫자만 넘긴다 */
function designerTextCheck(column: AnyColumn, max: number): SQL {
  return sql`(${column} = btrim(${column}) and char_length(${column}) between 1 and ${sql.raw(String(max))})`;
}

/** 메뉴·가격표. 지우지 않고 숨긴다(hidden_at). 숨겨도 이미 올린 매물·예약은 그대로 */
export const menus = pgTable(
  'menus',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    // 업종별 고정 목록(정책값 SERVICE_TYPES_BY_CATEGORY) 중 하나
    serviceType: text().notNull(),
    name: text().notNull(),
    description: text(),
    // 디자이너 이름(S-110, #615, 선택). 매물·시간대 서비스에 올릴 때 복사한다. 같은 사람인지는 이름이 아니라 designer_id로 본다(0039).
    // 앞뒤 공백은 저장할 때 빼고, 빈 글자는 저장하지 않는다(빈 이름은 null). 길이는 메뉴 저장 검사가 정책 값으로 본다
    designerName: text(),
    // 디자이너(S-414, #793, 0035). 비어 있으면 '정하지 않음'. 같은 샵 디자이너만 가리킨다(menus_shop_designer_fk).
    // 앱은 이름과 같이 저장한다(연결 33 ①). 같은 시간 묶음은 이 값으로 판단한다(0039)
    designerId: uuid(),
    // 추가 요금 옵션(S-111, #659). 없으면 빈 목록
    extraOptions: jsonb()
      .$type<ExtraOption[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // 정가(원)
    listPrice: integer().notNull(),
    durationMinutes: integer().notNull(),
    sortOrder: integer().notNull(),
    hiddenAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('menus_service_type_check', inValues(t.serviceType, SERVICE_TYPE_KEYS)),
    check('menus_designer_name_check', designerNameCheck(t.designerName)),
    check('menus_designer_pair_check', designerPairCheck(t.designerName, t.designerId)),
    check('menus_extra_options_check', extraOptionsCheck(t.extraOptions)),
    foreignKey({
      name: 'menus_shop_designer_fk',
      columns: [t.shopId, t.designerId],
      foreignColumns: [designers.shopId, designers.id],
    }),
  ],
).enableRLS();

/**
 * 정가 변경 기록(A-113, #720 12/6 승인, 0033). menus.list_price가 바뀔 때 DB 트리거(menus_list_price_change, 마이그레이션 0033의 SQL)가
 * 저절로 한 줄 남긴다. 메뉴를 처음 만들 때는 남기지 않는다. 바꾼 원장님은 칸을 두지 않는다(샵과 원장님이 1:1이라 메뉴의 샵으로 안다).
 * 정가를 올린 뒤 바로 그 메뉴로 매물을 올리는 할인 부풀리기를 운영자가 확인하는 데 쓴다. 지우지 않는다
 */
export const menuPriceChanges = pgTable(
  'menu_price_changes',
  {
    id: uuid().primaryKey().defaultRandom(),
    menuId: uuid()
      .notNull()
      .references(() => menus.id),
    // 바꾸기 전 정가
    previousListPrice: integer().notNull(),
    // 바꾼 뒤 정가
    listPrice: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'menu_price_changes_price_check',
      sql`${t.previousListPrice} > 0 and ${t.listPrice} > 0 and ${t.previousListPrice} <> ${t.listPrice}`,
    ),
    index('menu_price_changes_menu_id_created_at_idx').on(t.menuId, t.createdAt),
  ],
).enableRLS();

/** 대표·스타일 이미지 */
export const shopImages = pgTable(
  'shop_images',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    kind: text().notNull(),
    // 공개 버킷 shop-images 안의 경로
    storagePath: text().notNull(),
    // 어떤 메뉴의 스타일인지(선택)
    menuId: uuid().references(() => menus.id),
    sortOrder: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('shop_images_kind_check', inValues(t.kind, SHOP_IMAGE_KINDS))],
).enableRLS();

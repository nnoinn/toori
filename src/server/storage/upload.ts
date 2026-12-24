'use server';

// 샵 사진·사업자등록증 업로드 (S-104·S-101, #47 6장). 화면에서는 '@/server/storage/upload'에서 가져온다.
// 서버를 거쳐 올리면 크기 제한(서버 액션 1MB, Vercel 4.5MB)에 걸려서, 서버는 권한 확인과 서명된 업로드 주소 발급만 하고
// 파일은 브라우저가 Storage에 직접 올린다(브라우저 도우미 '@/server/storage/browser'의 uploadToSignedUrl).
// 경로는 서버가 정한다. 실제 형식·크기는 Storage 버킷 설정이 한 번 더 막는다.

import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import { shops } from '@/db/schema';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import {
  AUTH_ERRORS,
  getCurrentAccount,
  requireAdmin,
  requireMember,
  requireShopManager,
  requireShopOwner,
} from '@/server/auth';
import {
  BUSINESS_DOC_ALLOWED_TYPES,
  BUSINESS_DOC_URL_TTL_SECONDS,
  UPLOAD_ALLOWED_TYPES,
} from '@/server/policy';
import { docIsWaiting } from '@/server/shops/business-doc-wait-store';
import { readShopReviewStatus, SHOP_REVIEW_ERRORS } from '@/server/shops/review-store';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import {
  type BusinessDocOwner,
  deletedDocOriginalPath,
  newBusinessDocPath,
  newDesignerPhotoPath,
  newShopImagePath,
  STORAGE_BUCKETS,
  STORAGE_ERRORS,
} from './paths';
import { checkFile, type FileInput, type SignedUpload, signUpload } from './signed-upload';

/**
 * 샵 사진 업로드 주소(O6). 본인 샵의 원장님·매니저만(S-415). shop-images/{shopId}/… 에 올라간다.
 * 올린 뒤 사진 정보를 DB에 저장하기 전에 assertShopImagePath로 경로를 확인한다
 */
export async function createShopImageUploadUrl(
  input: { shopId: string } & FileInput,
): Promise<Result<SignedUpload>> {
  const auth = await requireShopManager(input?.shopId);
  if (!auth.ok) return auth;
  const file = checkFile(input, UPLOAD_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(STORAGE_BUCKETS.shopImages, newShopImagePath(auth.data.shopId, file.data));
}

/**
 * 디자이너 계정이 자기 디자이너 사진을 올릴 주소(S-415, #929). 어느 샵·디자이너인지는 받지 않고 로그인한 계정의 연결로 정한다.
 * 디자이너에 연결되지 않은 계정(원장님, 매니저만)은 NOT_DESIGNER. shop-images/{shopId}/designers/{designerId}/… 에 올라간다.
 * 올린 뒤 저장하기 전에 assertDesignerPhotoPath로 경로를 확인한다(샵 사진 경로는 거절한다)
 */
export async function createMyDesignerPhotoUploadUrl(
  input: FileInput,
): Promise<Result<SignedUpload>> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  const { shopId, designerId } = auth.data;
  if (designerId === null) return fail('NOT_DESIGNER', STORAGE_ERRORS.NOT_DESIGNER);
  const file = checkFile(input, UPLOAD_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(
    STORAGE_BUCKETS.shopImages,
    newDesignerPhotoPath({ shopId, designerId }, file.data),
  );
}

/**
 * 사업자등록증 업로드 주소(O7). 사진(JPG·PNG·WEBP)이나 PDF.
 * - shopId 없음: 입점 신청 중(로그인 + 원장님 모드 + 연결된 샵 없음. 나왔거나 내보내진 디자이너·매니저도 된다, S-415)
 *   → business-docs/users/{userId}/…
 * - shopId 있음: 본인 샵이고 승인 전(승인 대기·반려)일 때만 → business-docs/shops/{shopId}/…
 *   승인 뒤 사업자 정보는 운영자만 고친다(#50 4장)
 */
export async function createBusinessDocUploadUrl(
  input: { shopId?: string } & FileInput,
): Promise<Result<SignedUpload>> {
  let owner: BusinessDocOwner;
  if (input?.shopId === undefined) {
    const account = await getCurrentAccount();
    if (!account) return fail('UNAUTHENTICATED', AUTH_ERRORS.UNAUTHENTICATED);
    if (account.mode !== 'owner') return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_OWNER);
    if (account.shopId) return fail('ALREADY_EXISTS', '이미 원장님 계정이 있어요');
    owner = { userId: account.userId };
  } else {
    const auth = await requireShopOwner(input.shopId);
    if (!auth.ok) return auth;
    const review = await readShopReviewStatus(getDb(), auth.data.shopId);
    if (review?.status === 'approved') {
      return fail('INVALID_STATUS', SHOP_REVIEW_ERRORS.INVALID_STATUS);
    }
    owner = { shopId: auth.data.shopId };
  }
  const file = checkFile(input, BUSINESS_DOC_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_DOC_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(STORAGE_BUCKETS.businessDocs, newBusinessDocPath(owner, file.data));
}

/**
 * 운영자: 승인된 샵의 사업자등록증을 바꿀 때 올리는 주소(#50 4장, W18). 원장님 것과 같은 business-docs/shops/{shopId}/… 에 올라간다.
 * 원장님이 카카오톡 채널로 보낸 새 등록증을 운영자가 올린다. 저장은 updateShopBusinessInfo가 하고, 예전 파일은 지우지 않는다
 */
export async function createAdminBusinessDocUploadUrl(
  input: { shopId: string } & FileInput,
): Promise<Result<SignedUpload>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(input?.shopId);
  if (!id.success) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  const file = checkFile(input, BUSINESS_DOC_ALLOWED_TYPES, STORAGE_ERRORS.INVALID_DOC_FILE_TYPE);
  if (!file.ok) return file;
  return signUpload(
    STORAGE_BUCKETS.businessDocs,
    newBusinessDocPath({ shopId: id.data }, file.data),
  );
}

/**
 * 사업자등록증을 잠깐 여는 주소(운영자 입점 승인 화면, 원장님 본인). 비공개 버킷이라 BUSINESS_DOC_URL_TTL_SECONDS 뒤 닫힌다.
 * 관리자이거나, 원장님 모드로 들어온 그 샵 원장님만. 같은 샵의 매니저·디자이너는 막는다(사업자 정보, S-415).
 * 주민등록번호 뒷자리를 아직 확인하지 못한 원본('가리기 대기')은 운영자도 열지 못한다(DOC_MASKING, A-115 #907)
 */
export async function getBusinessDocUrl(
  shopId: string,
): Promise<Result<{ url: string; expiresAt: Date }>> {
  const account = await getCurrentAccount();
  if (!account) return fail('UNAUTHENTICATED', AUTH_ERRORS.UNAUTHENTICATED);
  const isShopOwner =
    account.mode === 'owner' && account.shopRole === 'owner' && account.shopId === shopId;
  // 운영자는 운영자 모드로 들어와 있을 때만(#372 2장)
  const isAdmin = account.mode === 'admin' && account.isAdmin;
  if (!isAdmin && !isShopOwner) return fail('FORBIDDEN', AUTH_ERRORS.FORBIDDEN);

  const id = z.uuid().safeParse(shopId);
  if (!id.success) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  const db = getDb();
  const [shop] = await db
    .select({
      businessDocPath: shops.businessDocPath,
      waiting: docIsWaiting(db).mapWith(Boolean),
    })
    .from(shops)
    .where(eq(shops.id, id.data));
  if (!shop) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  // 원장님이 탈퇴하고 30일이 지나 지운 등록증(#154)
  if (shop.businessDocPath === null) return fail('DOC_NOT_FOUND', STORAGE_ERRORS.DOC_NOT_FOUND);
  // 주민등록번호 뒷자리가 보여서 지운 등록증(A-115, #723)
  if (deletedDocOriginalPath(shop.businessDocPath) !== null) {
    return fail('DOC_DELETED', STORAGE_ERRORS.DOC_DELETED);
  }
  if (shop.waiting) return fail('DOC_MASKING', STORAGE_ERRORS.DOC_MASKING);

  const now = await getRequestNow();
  const { data, error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.businessDocs)
    .createSignedUrl(shop.businessDocPath, BUSINESS_DOC_URL_TTL_SECONDS);
  if (error || !data) return fail('DOC_NOT_FOUND', STORAGE_ERRORS.DOC_NOT_FOUND);
  return ok({
    url: data.signedUrl,
    expiresAt: new Date(now.getTime() + BUSINESS_DOC_URL_TTL_SECONDS * 1000),
  });
}

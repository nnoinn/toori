// Storage 저장 경로 (#47 6장). 서버에서만 부른다. 경로는 화면이 아니라 서버가 정하고, DB에 저장하기 전에 그 샵(또는 본인) 폴더인지 확인한다.
//   샵 사진   shop-images/{shopId}/{무작위}.{jpg|png|webp}  원장님·매니저가 올리는 디자이너 사진도 여기
//   내 디자이너 사진 shop-images/{shopId}/designers/{designerId}/{무작위}.{jpg|png|webp}  디자이너 계정이 자기 사진을 올릴 때(S-415)
//   등록증    business-docs/users/{userId}/{무작위}.{jpg|png|webp|pdf}  가입 중(샵이 아직 없음)
//             business-docs/shops/{shopId}/…                           반려 뒤 다시 낼 때
//   문의 사진 inquiry-photos/customers/{customerId}/{무작위}.{jpg|png|webp}  고객 문의(C-109, #702)
//             inquiry-photos/owners/{ownerId}/…                            원장님 문의(S-413)

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import {
  type BusinessDocContentType,
  UPLOAD_MAX_BYTES,
  type UploadContentType,
} from '@/server/policy';

export const STORAGE_BUCKETS = {
  shopImages: 'shop-images',
  businessDocs: 'business-docs',
  /** 문의 사진(비공개, #702). 0030을 적용할 때 콘솔에서 만든다 */
  inquiryPhotos: 'inquiry-photos',
  /** 광고 그림(공개, A-110 #720). 12/7 개발 프로젝트에 만들었다 */
  adImages: 'ad-images',
} as const;

export const STORAGE_ERRORS = {
  INVALID_FILE_TYPE: 'JPG·PNG·WEBP 사진만 올릴 수 있어요',
  /** 사업자등록증 형식이 틀렸을 때의 문구(코드는 INVALID_FILE_TYPE) */
  INVALID_DOC_FILE_TYPE: 'JPG·PNG·WEBP 사진이나 PDF만 올릴 수 있어요',
  FILE_TOO_LARGE: `${UPLOAD_MAX_BYTES / 1_000_000}MB 이하 파일만 올릴 수 있어요`,
  INVALID_PATH: '올린 파일을 다시 올려 주세요',
  UPLOAD_UNAVAILABLE: '파일을 올릴 준비를 하지 못했어요. 잠시 후 다시 시도해 주세요',
  NOT_DESIGNER: '디자이너로 연결된 계정만 올릴 수 있어요',
  DOC_NOT_FOUND: '사업자등록증 파일을 찾을 수 없어요',
  DOC_DELETED: '사업자등록증 파일을 지웠어요. 새 파일이 필요해요',
  /** 주민등록번호 뒷자리를 아직 확인하지 못한 원본('가리기 대기', A-115 #907) */
  DOC_MASKING: '새 등록증을 확인하고 있어요. 확인이 끝나면 열 수 있어요',
} as const;

const EXTENSIONS: Record<BusinessDocContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** 서버가 만드는 파일 이름: 무작위 uuid + 확장자. 이 모양이 아니면 경로 확인에서 거절한다(../ 등) */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SHOP_IMAGE_NAME = new RegExp(`^${UUID}\\.(jpg|png|webp)$`);

/**
 * shop-images 버킷에서 서버가 만든 경로의 모양(샵 사진과 디자이너 계정이 올린 자기 사진). DB 조회(정규식 ~)에서 쓰려고 글자로 둔다.
 * 쓰이지 않는 사진 지우기(shop-image-cleanup.ts)가 이 모양인 파일만 지울 후보로 본다
 */
export const SHOP_IMAGE_PATH_PATTERN = `^${UUID}/(designers/${UUID}/)?${UUID}\\.(jpg|png|webp)$`;
const BUSINESS_DOC_NAME = new RegExp(`^${UUID}\\.(jpg|png|webp|pdf)$`);

export type BusinessDocOwner = { userId: string } | { shopId: string };

/** 디자이너 계정이 연결된 샵과 디자이너. 둘 다 화면이 아니라 로그인한 계정의 연결에서 읽는다 */
export type DesignerPhotoOwner = { shopId: string; designerId: string };

/** 문의 사진을 올린 계정(고객 계정 id 또는 원장님 계정 id). 계정마다 폴더를 나눠 보낼 때 그 계정 폴더인지 본다 */
export type InquiryPhotoOwner = { customerId: string } | { ownerId: string };

function fileName(contentType: BusinessDocContentType): string {
  return `${crypto.randomUUID()}.${EXTENSIONS[contentType]}`;
}

function businessDocFolder(owner: BusinessDocOwner): string {
  return 'shopId' in owner ? `shops/${owner.shopId}` : `users/${owner.userId}`;
}

function inquiryPhotoFolder(owner: InquiryPhotoOwner): string {
  return 'customerId' in owner ? `customers/${owner.customerId}` : `owners/${owner.ownerId}`;
}

function designerPhotoFolder({ shopId, designerId }: DesignerPhotoOwner): string {
  return `${shopId}/designers/${designerId}`;
}

/** 새 문의 사진 경로(inquiry-photos 버킷 안) */
export function newInquiryPhotoPath(
  owner: InquiryPhotoOwner,
  contentType: UploadContentType,
): string {
  return `${inquiryPhotoFolder(owner)}/${fileName(contentType)}`;
}

/** 문의 사진 경로가 그 계정 폴더의, 서버가 만든 모양(무작위 이름 + jpg·png·webp)인지. 파일이 실제로 있는지는 따로 본다 */
export function isInquiryPhotoPath(owner: InquiryPhotoOwner, path: unknown): path is string {
  return typeof path === 'string' && isInFolder(inquiryPhotoFolder(owner), path, SHOP_IMAGE_NAME);
}

/** 새 광고 그림 경로(ad-images 버킷 안). 운영자만 올린다 */
export function newAdImagePath(contentType: UploadContentType): string {
  return `ads/${fileName(contentType)}`;
}

/** 광고 그림 경로가 서버가 만든 모양(ads/무작위 이름 + jpg·png·webp)인지. 파일이 실제로 있는지는 따로 본다 */
export function isAdImagePath(path: unknown): path is string {
  return typeof path === 'string' && isInFolder('ads', path, SHOP_IMAGE_NAME);
}

/** 새 샵 사진 경로(shop-images 버킷 안) */
export function newShopImagePath(shopId: string, contentType: UploadContentType): string {
  return `${shopId}/${fileName(contentType)}`;
}

/** 디자이너 계정이 올리는 새 자기 사진 경로(shop-images 버킷 안). 샵 사진과 섞이지 않게 디자이너마다 폴더를 나눈다 */
export function newDesignerPhotoPath(
  owner: DesignerPhotoOwner,
  contentType: UploadContentType,
): string {
  return `${designerPhotoFolder(owner)}/${fileName(contentType)}`;
}

/** 사업자등록증 경로의 확장자로 파일 형식을 안다(서버가 만든 경로라 확장자가 형식과 같다). 모르는 확장자면 null */
export function businessDocContentType(path: string): BusinessDocContentType | null {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  const found = Object.entries(EXTENSIONS).find(([, value]) => value === extension);
  return found ? (found[0] as BusinessDocContentType) : null;
}

/** 새 사업자등록증 경로(business-docs 버킷 안) */
export function newBusinessDocPath(
  owner: BusinessDocOwner,
  contentType: BusinessDocContentType,
): string {
  return `${businessDocFolder(owner)}/${fileName(contentType)}`;
}

/** 같은 폴더의 새 경로. 등록증을 가린 사진으로 바꿀 때 쓴다(가입 때 올린 users/ 폴더, 다시 낸 shops/ 폴더 그대로) */
export function siblingBusinessDocPath(path: string, contentType: BusinessDocContentType): string {
  return `${path.slice(0, path.lastIndexOf('/'))}/${fileName(contentType)}`;
}

/**
 * 파일을 지운 등록증 경로 앞에 붙이는 표시(A-115, #723). 탈퇴하지 않은 샵은 등록증 경로를 비울 수 없어서
 * (shops_business_doc_path_check) 경로를 남기고 표시만 한다. 새 등록증을 올려 저장하면 새 경로로 바뀌어 표시가 없어진다
 */
export const DELETED_DOC_PREFIX = 'deleted/';

/** 지운 등록증이면 지우기 전의 경로, 아니면 null */
export function deletedDocOriginalPath(path: string): string | null {
  return path.startsWith(DELETED_DOC_PREFIX) ? path.slice(DELETED_DOC_PREFIX.length) : null;
}

function isInFolder(folder: string, path: string, name: RegExp): boolean {
  return path.startsWith(`${folder}/`) && name.test(path.slice(folder.length + 1));
}

/**
 * 샵 사진 경로가 그 샵 폴더의 것인지(서버가 만든 모양인지). 사진 정보를 DB에 저장하기 전에 부른다(정민석 O6).
 * requireShopOwner 다음에 부른다
 */
export async function assertShopImagePath(shopId: string, path: string): Promise<Result<null>> {
  return isInFolder(shopId, path, SHOP_IMAGE_NAME)
    ? ok(null)
    : fail('INVALID_PATH', STORAGE_ERRORS.INVALID_PATH);
}

/**
 * 디자이너 계정이 올린 사진 경로가 그 디자이너 폴더의 것인지(서버가 만든 모양인지). 디자이너 계정이 자기 사진을 저장하기 전에 부른다(정민석, #929).
 * assertShopImagePath는 쓰지 않는다: 샵 폴더면 통과라서 디자이너가 샵 대표 사진이나 다른 디자이너 사진의 경로를 넣을 수 있고,
 * 그 뒤 '예전 사진 지우기'가 남의 파일을 지운다
 */
export async function assertDesignerPhotoPath(
  owner: DesignerPhotoOwner,
  path: string,
): Promise<Result<null>> {
  return isInFolder(designerPhotoFolder(owner), path, SHOP_IMAGE_NAME)
    ? ok(null)
    : fail('INVALID_PATH', STORAGE_ERRORS.INVALID_PATH);
}

/**
 * 사업자등록증 경로가 본인(가입 중) 또는 그 샵 폴더의 것인지. 원장님 가입(createOwnerAccount)과
 * 반려 뒤 사업자 정보 저장(정민석) 때 DB에 저장하기 전에 부른다
 */
export async function assertBusinessDocPath(
  owner: BusinessDocOwner,
  path: string,
): Promise<Result<null>> {
  return isInFolder(businessDocFolder(owner), path, BUSINESS_DOC_NAME)
    ? ok(null)
    : fail('INVALID_PATH', STORAGE_ERRORS.INVALID_PATH);
}

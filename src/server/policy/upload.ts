// 업로드 정책 (연결 #5, Issue #48 8장, #47 6장).

/**
 * 샵 사진·사업자등록증 최대 크기(바이트, 5MB). 화면에서 올리기 전에 미리 막고, 업로드 주소를 만들 때 서버에서도 확인한다.
 * Storage 버킷 설정(file_size_limit 5,242,880바이트 = 5MiB, 10/28)보다 조금 작아서 이 값이 먼저 걸린다
 */
export const UPLOAD_MAX_BYTES = 5_000_000;

/** 샵 사진으로 올릴 수 있는 파일 형식(#47 6장). 화면 파일 선택의 accept에도 쓴다 */
export const UPLOAD_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type UploadContentType = (typeof UPLOAD_ALLOWED_TYPES)[number];

/**
 * 사업자등록증으로 올릴 수 있는 파일 형식: 사진이나 PDF(10/28 결정). 화면 파일 선택의 accept에도 쓴다.
 * Storage business-docs 버킷의 허용 형식과 같다
 */
export const BUSINESS_DOC_ALLOWED_TYPES = [...UPLOAD_ALLOWED_TYPES, 'application/pdf'] as const;
export type BusinessDocContentType = (typeof BUSINESS_DOC_ALLOWED_TYPES)[number];

/** 사업자등록증(비공개)을 여는 주소가 열려 있는 시간(초). 운영자·원장님이 화면을 열 때마다 새로 받는다 */
export const BUSINESS_DOC_URL_TTL_SECONDS = 5 * 60;

/**
 * 쓰이지 않는 사업자등록증(비공개)을 지우기까지 두는 날 수(#478, 11/17 nnoinn. 30일에서 1일로, 12/17 nnoinn #723).
 * 가입하다 그만두면 올린 날부터, 반려 뒤 다시 냈으면 다시 낸 날부터 센다. 주민등록번호 뒷자리가 보이는 원본일 수 있어 개인정보라 오래 두지 않는다(#116)
 */
export const BUSINESS_DOC_KEEP_DAYS = 1;

/**
 * 쓰이지 않는 샵·디자이너 사진(공개)을 올린 날부터 지우기까지 두는 날 수(AUTH-37, 12/25 #1089. 등록증과 같게).
 * 사진은 올린 직후에 저장하므로, 올리고 있는 사진을 지우지 않을 만큼이면 된다
 */
export const SHOP_IMAGE_KEEP_DAYS = 1;

/**
 * 등록증 가리기 대기(A-115, #907 12/19 nnoinn)에서 AI 오류로 못 가린 파일을 다시 하는 때: 올린 시각부터 1시간·6시간·1일·3일·5일.
 * 앞 시도부터 세면 마지막 시도가 7일을 넘는다
 */
export const BUSINESS_DOC_WAIT_RETRY_HOURS = [1, 6, 24, 72, 120] as const;

/** 대기로 받은 등록증을 두는 날 수. 올린 시각부터 이만큼 지나도 가리지 못하면 원본을 지우고 다시 발급을 안내한다(#907) */
export const BUSINESS_DOC_WAIT_DAYS = 7;

/** 🟡 입점 신청 뒤 AI 심사가 중간에 멈췄다고 보고 정기 작업이 이어서 가리기까지 기다리는 분. 심사는 보통 1~2분이면 끝난다 */
export const BUSINESS_DOC_REVIEW_WAIT_MINUTES = 30;

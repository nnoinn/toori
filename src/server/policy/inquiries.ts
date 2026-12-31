// 문의하기(C-109 고객·S-413 원장님·A-116 운영자 답변, #702·#719) 정책 값. 쓰기 창과 저장 함수, 매일 정리 작업이 같이 쓴다.

/** 문의 내용의 최대 글자 수(앞뒤 빈칸을 뺀 값으로 센다, #702) */
export const INQUIRY_BODY_MAX = 2000;

/** 운영자 답변의 최대 글자 수(A-116). 답변은 한 번이라 내용과 같은 넉넉한 값으로 둔다 */
export const INQUIRY_ANSWER_MAX = 2000;

/** 문의 하나에 붙이는 사진 장수 상한(#702). 사진 형식·크기는 업로드 정책(UPLOAD_ALLOWED_TYPES·UPLOAD_MAX_BYTES)과 같다 */
export const INQUIRY_PHOTO_MAX = 3;

/**
 * 똑같은 문의를 다시 보내도 새로 만들지 않는 시간(분, #1127). [보내기]의 답을 못 받아 다시 누른 것으로 본다.
 * 유형·내용·사진·관련 예약이 모두 같고 아직 답변하지 않은 문의에만 쓴다
 */
export const INQUIRY_RESEND_MINUTES = 10;

/** 내 문의 목록에 보여 줄 내용 앞부분 글자 수 */
export const INQUIRY_PREVIEW_LENGTH = 60;

/**
 * 문의 사진(비공개 버킷)을 여는 주소가 열려 있는 시간(초). 상세를 열 때마다 새로 받는다.
 * 문의를 읽거나 답을 쓰다가 사진을 눌러도 열리게 1시간으로 둔다(12/29 nnoinn, #1127). 사업자등록증(BUSINESS_DOC_URL_TTL_SECONDS)은 5분 그대로다
 */
export const INQUIRY_PHOTO_URL_TTL_SECONDS = 60 * 60;

/** 문의를 보관하는 해 수(답변 시각, 없으면 받은 시각부터, #702 12/2 (가)). 지나면 매일 작업이 사진과 함께 지운다 */
export const INQUIRY_KEEP_YEARS = 3;

/** 올리고 보내지 않은 문의 사진을 지우기까지 두는 날 수(#702 12/2 (가)) */
export const INQUIRY_UNSENT_PHOTO_DAYS = 1;

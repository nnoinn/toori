// 문의하기 (C-109·S-413·A-116, 연결 31 #719). 서버 코드용. 예: import { listMyInquiries } from '@/server/inquiries';
// 화면('use client')에서 쓰는 것은 여기 말고 파일에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보낸다).
// - 사진 올리기 주소·문의 보내기(createInquiryPhotoUploadUrl, submitInquiry): '@/server/inquiries/actions'
// - 유형·상태 이름표(INQUIRY_CATEGORIES, INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS): '@/server/inquiries/rules'
// - 실패 문구(INQUIRY_ERRORS): '@/server/inquiries/errors'
// - 사진 브라우저 업로드(uploadToSignedUrl): '@/server/storage/browser'

export { INQUIRY_ERRORS, type InquiryErrorCode, type InquiryResult } from './errors';
export {
  getInquiryReservation,
  getMyInquiry,
  type InquiryReservation,
  listMyInquiries,
  type MyInquiryDetail,
  type MyInquirySummary,
} from './read';
export {
  INQUIRY_CATEGORIES,
  INQUIRY_CATEGORY_LABELS,
  INQUIRY_STATUS_LABELS,
  type InquiryAccountType,
} from './rules';

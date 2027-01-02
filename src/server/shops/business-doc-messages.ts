/**
 * 사업자등록증을 다시 발급해 달라는 안내(A-115). 알림(notifications/alerts.ts)과 사업자 정보 화면(#897), 저장을 막을 때의 문구가
 * 같이 쓴다. 문구는 12/20 nnoinn, 뒷자리를 가리지 못했다는 말은 넣지 않는다.
 * 발급 화면 주소는 HOMETAX_BUSINESS_CERT_URL(src/lib/site.ts)
 */
export const DOC_REISSUE_MESSAGES = {
  /** 승인된 샵은 원장님이 등록증을 고칠 수 없어서 투리 카카오톡 채널로 받는다 */
  approved: '[홈택스]에서 [사업자등록증]을 다시 발급해서 투리 카카오톡 채널로 보내 주세요.',
  /** 승인 전(신청·반려)에는 사업자 정보 화면에서 다시 올린다 */
  notApproved: '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.',
} as const;

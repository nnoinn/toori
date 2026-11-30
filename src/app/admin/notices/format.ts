// 운영자 공지 화면(A-107)의 이름표와 주소. 화면과 테스트가 같이 쓴다.

import type { NoticeAudience } from '@/db/schema/notifications';
import { isNoticeBannerShowing } from '@/server/notices/rules';

export const NOTICES_PATH = '/admin/notices';

/** 대상 이름표 */
export const NOTICE_AUDIENCE_LABELS: Record<NoticeAudience, string> = {
  all: '전체',
  customer: '고객만',
  owner: '원장님만',
};

/** 공지 목록 주소. 1쪽이면 쪽 번호를 빼요 */
export function noticesHref(input: { page?: number } = {}): string {
  return input.page && input.page > 1 ? `${NOTICES_PATH}?page=${input.page}` : NOTICES_PATH;
}

/** 띠 상태 이름표: 지금 띠로 보이는 중이면 '띠 보이는 중', 끝났으면 '띠 끝남' */
export function noticeBannerStateLabel(notice: { bannerEndsAt: Date }, now: Date): string {
  return isNoticeBannerShowing(notice, now) ? '띠 보이는 중' : '띠 끝남';
}

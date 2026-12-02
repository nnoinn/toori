// 공지 (A-107, 연결 24). 서버 코드용. 예: import { getBannerNotice } from '@/server/notices';
// 화면('use client')에서 쓰는 것은 여기 말고 파일에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보낸다).
// - 운영자 쓰기·내리기(createNotice, endNotice): '@/server/notices/admin'
// - 순수 규칙·쿠키 이름(noticeHref, addDismissedNotice, NOTICE_DISMISSED_COOKIE): '@/server/notices/rules'
// - 실패 문구(NOTICE_ERRORS): '@/server/notices/errors'

export { NOTICE_ERRORS } from './errors';
export { getBannerNotice, getNotice, type NoticeBannerItem, type NoticeDetail } from './read';
export { type NoticeAccount, noticeHref } from './rules';

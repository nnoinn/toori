import { getBannerNotice, type NoticeAccount } from '@/server/notices';

import { NoticeBanner } from './notice-banner';

// 공지 띠 자리 (A-107, 공통 UI, 연결 24). 고객·원장님 화면 틀 맨 위에 이렇게 넣는다:
//   <Suspense fallback={null}><NoticeBannerSlot account="customer" /></Suspense>
// 쿠키(닫은 공지)를 읽으므로 <Suspense> 안에 둔다(Cache Components). 보일 공지가 없으면 아무것도 그리지 않는다
export async function NoticeBannerSlot({ account }: { account: NoticeAccount }) {
  const notice = await getBannerNotice(account);
  return notice ? <NoticeBanner key={notice.id} notice={notice} /> : null;
}

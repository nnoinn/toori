import { getMaintenanceBanner } from '@/server/maintenance';
import { getBannerNotice, type NoticeAccount } from '@/server/notices';

import { MaintenanceBanner } from './maintenance-banner';
import { NoticeBanner } from './notice-banner';
import type { NoticeBannerBleed } from './notice-strip';

// 공지 띠 자리 (A-107, 공통 UI, 연결 24). 고객·원장님 화면 틀 맨 위에 이렇게 넣는다:
//   <Suspense fallback={null}><NoticeBannerSlot account="customer" /></Suspense>
// 쿠키(닫은 공지)를 읽으므로 <Suspense> 안에 둔다(Cache Components). 보일 공지가 없으면 아무것도 그리지 않는다.
// 예약했거나 하고 있는 서비스 점검(A-117)이 있으면 공지 대신 점검 배너를 보여 준다. 띠가 두 줄이 되지 않게 하나만 그린다.
// 화면 틀이 가운데 폭으로 묶여 띠가 오른쪽에서 잘려 보이면 bleed="right"를 넘긴다(원장님 화면 틀, #729)
export async function NoticeBannerSlot({
  account,
  bleed,
}: {
  account: NoticeAccount;
  bleed?: NoticeBannerBleed;
}) {
  const maintenance = await getMaintenanceBanner();
  if (maintenance && !bleed && account === 'owner') return <MaintenanceBanner {...maintenance} bleed={bleed} />;
  const notice = await getBannerNotice(account);
  return notice ? <NoticeBanner key={notice.id} notice={notice} bleed={bleed} /> : null;
}

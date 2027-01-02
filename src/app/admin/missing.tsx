import Link from 'next/link';

import { BackButton } from '@/components/ui/back-button';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/state';

import { lookupHref } from './reservations/format';
import { usersHref } from './users/format';

/** 상세 화면에서 찾는 것마다 제목과 돌아갈 목록. 목록 이름은 왼쪽 메뉴와 같게 적는다 */
const MISSING = {
  shop: { title: '샵을 찾을 수 없어요', list: '입점 승인', href: '/admin/shops' },
  customer: { title: '고객을 찾을 수 없어요', list: '회원', href: usersHref({ tab: 'customers' }) },
  owner: { title: '원장님을 찾을 수 없어요', list: '회원', href: usersHref({ tab: 'owners' }) },
  reservation: {
    title: '예약을 찾을 수 없어요',
    list: '예약',
    href: lookupHref({ tab: 'reservations' }),
  },
  slot: { title: '매물을 찾을 수 없어요', list: '매물', href: lookupHref({ tab: 'slots' }) },
  window: {
    title: '시간대 매물을 찾을 수 없어요',
    list: '시간대 매물',
    href: lookupHref({ tab: 'windows' }),
  },
  dispute: { title: '이의제기를 찾을 수 없어요', list: '이의제기', href: '/admin/disputes' },
  inquiry: { title: '문의를 찾을 수 없어요', list: '문의', href: '/admin/inquiries' },
  notification: { title: '알림을 찾을 수 없어요', list: '알림', href: '/admin/notifications' },
  settlement: { title: '정산서를 찾을 수 없어요', list: '정산', href: '/admin/settlements' },
} as const;

export type MissingKind = keyof typeof MISSING;

/**
 * 운영자 상세 화면에서 주소의 id로 찾은 것이 없을 때 내용 자리에 보이는 안내(OPS-46, #1023 58번).
 * notFound()를 부르면 운영자 틀 밖의 전체 404(src/app/not-found.tsx)가 나와서 메뉴가 사라지고 손님 홈으로 가는 버튼만 남는다.
 * 운영자가 아닌 사람에게는 운영자 화면이 있다는 것도 알리지 않으므로, 꼭 ensureAdminPage() 다음에 그린다(그 함수가 전체 404로 막는다)
 */
export function AdminMissing({
  kind,
  heading,
}: {
  kind: MissingKind;
  /** 화면 제목. 뒤로 가기와 제목을 내용과 같이 그려서, 찾지 못하면 제목도 없는 화면에서만 넘긴다 */
  heading?: string;
}) {
  const { title, list, href } = MISSING[kind];
  return (
    <>
      {heading && (
        <div className="flex items-center gap-2">
          <BackButton fallbackHref={href} />
          <h1 className="text-xl font-bold">{heading}</h1>
        </div>
      )}
      <Card>
        <EmptyState
          title={title}
          titleAs="h2"
          description="주소가 잘못됐거나 없는 기록이에요. 목록에서 다시 찾아 주세요."
          action={
            <Link href={href} className={buttonVariants()}>
              {list} 목록으로
            </Link>
          }
        />
      </Card>
    </>
  );
}

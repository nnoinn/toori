import { Suspense } from 'react';
import { formatReservationCode } from '@/components/ui/reservation-code';
import type { Metadata } from 'next';
import Link from 'next/link';
import { isUuid } from '@/lib/uuid';

import { BackButton } from '@/components/ui/back-button';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { maskEmail } from '@/lib/email';
import { formatWon } from '@/lib/format';
import { maskPhone } from '@/lib/phone';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKst } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage, type OptionalConsent } from '@/server/auth';
import { OPTIONAL_CONSENT_NAMES } from '@/server/policy';

import { labelReservation, toPageNumber } from '../../../lookup';
import { AdminMissing } from '../../../missing';
import { customerCouponViews } from '../../coupon-format';
import { selectCustomerCoupons } from '../../coupon-queries';
import { selectCustomerDetail } from '../../queries';
import { CUSTOMER_RESERVATIONS_ANCHOR, customerReservationsHref } from '../../reservation-format';
import { selectCustomerReservations } from '../../reservation-queries';
import { revealCustomerContact } from '../../contact-actions';
import { targetNotifyHref } from '../../../notify/format';
import { ContactReveal, RevealButton, RevealedValue } from '../../contact-reveal';
import { DetailFields } from '../../detail-fields';
import { CouponCard } from './coupon-card';
import { CustomerNameEdit } from './name-edit';
import { NAME_CELL, TableBox } from '../../../table-box';

export const metadata: Metadata = { title: '고객 정보' };

type Params = Promise<{ customerId: string }>;
type SearchParams = Promise<{ page?: SearchValue }>;

// 고객 상세 (A-102). 주소: /admin/users/customers/[customerId]?page=2(예약의 쪽). 전체 번호와 이메일은 여기서만 보여준다.
// 고칠 수 있는 것은 이름뿐이다(#1248). 손님이 문의로 요청하면 운영자가 사유를 남기고 고친다. 탈퇴한 계정은 고치지 않는다
// 쿠폰 칸(C-407)은 받은 쿠폰 전부와 쓴 예약·돌려받은 기록을 보여 준다
export default function AdminCustomerPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  return (
    <main className="flex w-full max-w-4xl flex-1 flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <BackButton fallbackHref="/admin/users" />
        <h1 className="text-xl font-bold">고객 정보</h1>
      </div>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

function labelConsent(consent: OptionalConsent): string {
  if (consent.agreedAt) return `동의(${formatKst(consent.agreedAt)})`;
  if (consent.withdrawnAt) return `철회(${formatKst(consent.withdrawnAt)})`;
  return '동의 안 함';
}

async function Detail({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const { customerId } = await params;
  if (!isUuid(customerId)) return <AdminMissing kind="customer" />;
  const page = toPageNumber(firstParam((await searchParams).page));
  const db = getDb();
  const [detail, coupons, reservations, now] = await Promise.all([
    selectCustomerDetail(db, customerId),
    selectCustomerCoupons(db, customerId),
    selectCustomerReservations(db, customerId, page),
    getRequestNow(),
  ]);
  if (!detail) return <AdminMissing kind="customer" />;
  await recordAdminAccess(admin.userId, {
    action: 'view',
    targetType: 'customer',
    targetId: customerId,
    path: `/admin/users/customers/${customerId}`,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end gap-2">
        {/* 이 고객 한 사람에게 알림 보내기(A-109): 받는 사람이 정해진 채로 알림 보내기 화면을 연다 */}
        <Link
          href={targetNotifyHref({ customer: customerId })}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          알림 보내기
        </Link>
        {/* 이 고객 계정에서 일어난 일(가입·예약·취소·환불·쿠폰·이의제기·동의)을 시각 순으로(#374) */}
        <Link
          href={`/admin/users/customers/${customerId}/history`}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          이력 보기
        </Link>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{detail.name}</CardTitle>
          {detail.withdrawnAt ? null : (
            <CardAction>
              <CustomerNameEdit customerId={customerId} currentName={detail.name} />
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {/* 연락처는 가려서 보여 주고, [번호 보기]를 누르면 같은 자리에 전체를 진하게 보여 준다(#360 4번) */}
          <ContactReveal reveal={revealCustomerContact.bind(null, customerId)}>
            <DetailFields
              rows={[
                ['닉네임', detail.nickname],
                [
                  '이메일',
                  <RevealedValue key="email" field="email" masked={maskEmail(detail.email)} />,
                ],
                [
                  '휴대폰',
                  <RevealedValue key="phone" field="phone" masked={maskPhone(detail.phone)} />,
                ],
                ['가입', formatKst(detail.createdAt)],
                ['탈퇴', detail.withdrawnAt ? formatKst(detail.withdrawnAt) : '-'],
                [
                  OPTIONAL_CONSENT_NAMES.interest_alert,
                  labelConsent(detail.consents.interest_alert),
                ],
                [OPTIONAL_CONSENT_NAMES.marketing, labelConsent(detail.consents.marketing)],
                [OPTIONAL_CONSENT_NAMES.night_alert, labelConsent(detail.consents.night_alert)],
                [
                  '이용 기록',
                  `예약 ${detail.reservationCount}건 · 취소 ${detail.cancelCount}건 · 노쇼 ${detail.noShowCount}건`,
                ],
              ]}
            />
            <div className="mt-3">
              <RevealButton />
            </div>
          </ContactReveal>
        </CardContent>
      </Card>

      <CouponCard customerId={customerId} coupons={customerCouponViews(coupons, now)} />

      <Card id={CUSTOMER_RESERVATIONS_ANCHOR} className="scroll-mt-4">
        <CardHeader>
          <CardTitle>예약 {reservations.total.toLocaleString('ko-KR')}건</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {reservations.total === 0 ? (
            <p className="text-sm text-muted-foreground">예약이 없어요</p>
          ) : (
            <TableBox plain>
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 pr-4 font-medium">예약번호</th>
                    <th className="py-2 pr-4 font-medium">샵</th>
                    <th className="py-2 pr-4 font-medium">메뉴</th>
                    <th className="py-2 pr-4 font-medium">일시</th>
                    <th className="py-2 pr-4 font-medium">결제액</th>
                    <th className="py-2 font-medium">상태</th>
                  </tr>
                </thead>
                <tbody>
                  {reservations.rows.map((row) => (
                    <tr key={row.reservationId} className="border-b last:border-0">
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {formatReservationCode(row.code)}
                      </td>
                      <td className={cn('py-2 pr-4', NAME_CELL)}>{row.shopName}</td>
                      <td className={cn('py-2 pr-4', NAME_CELL)}>{row.menuName}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">{formatKst(row.startAt)}</td>
                      <td className="py-2 pr-4 whitespace-nowrap">{formatWon(row.amount)}</td>
                      <td className="py-2 whitespace-nowrap">
                        {labelReservation(row.status, row.visitResult)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableBox>
          )}
          <Pagination
            page={reservations.page}
            pageCount={reservations.pageCount}
            href={(next) => customerReservationsHref(customerId, next)}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-48 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-48 w-full rounded-xl" />
    </div>
  );
}

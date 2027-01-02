import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { memberRoleLabel } from '@/app/owner/(console)/settings/designers/designer-accounts';
import { BackButton } from '@/components/ui/back-button';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { formatKst } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { getShopFeeGrade } from '@/server/fee-grades';
import { categoryLabel, FEE_GRADE_LABELS } from '@/server/policy';

import { AdminMissing } from '../../../missing';
import { targetNotifyHref } from '../../../notify/format';
import { labelMemberEndReason } from '../../../shops/format';
import { StatusBadge } from '../../../shops/status-badge';
import { revealOwnerContact } from '../../contact-actions';
import { ContactReveal, RevealButton, RevealedValue } from '../../contact-reveal';
import { DetailFields } from '../../detail-fields';
import { ownerDetailHref, usersHref } from '../../format';
import {
  type OwnerDetailShop,
  type OwnerEndedConnection,
  selectOwnerDetail,
} from '../../owner-queries';
import { FeeGradeCard } from './fee-grade-card';
import { selectFeeGradeRecords } from './fee-grade-queries';
import { NAME_CELL, TableBox } from '../../../table-box';

export const metadata: Metadata = { title: '원장님 정보' };

type Params = Promise<{ ownerId: string }>;

const LINK_BUTTON = buttonVariants({ variant: 'outline', size: 'sm' });

// 원장님 회원 상세 (A-102, #1075). 주소: /admin/users/owners/[ownerId]. 디자이너·매니저와 샵이 없는 계정도 여기서 본다(조회만).
// 계정에 관한 것만 두고, 사업자 정보·정산 계좌·심사·매물 관리는 샵 상세(/admin/shops/[shopId])에서 본다
export default function AdminOwnerPage({ params }: { params: Params }) {
  return (
    <main className="flex w-full max-w-4xl flex-1 flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <BackButton fallbackHref={usersHref({ tab: 'owners' })} />
        <h1 className="text-xl font-bold">원장님 정보</h1>
      </div>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}

async function Detail({ params }: { params: Params }) {
  const admin = await ensureAdminPage();
  const { ownerId } = await params;
  if (!isUuid(ownerId)) return <AdminMissing kind="owner" />;
  const detail = await selectOwnerDetail(getDb(), ownerId);
  if (!detail) return <AdminMissing kind="owner" />;
  await recordAdminAccess(admin.userId, {
    action: 'view',
    targetType: 'owner',
    targetId: ownerId,
    path: ownerDetailHref(ownerId),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end gap-2">
        <Link href={targetNotifyHref({ owner: ownerId })} className={LINK_BUTTON}>
          알림 보내기
        </Link>
        <Link href={`${ownerDetailHref(ownerId)}/history`} className={LINK_BUTTON}>
          이력 보기
        </Link>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{detail.name}</CardTitle>
        </CardHeader>
        <CardContent>
          <ContactReveal reveal={revealOwnerContact.bind(null, ownerId)}>
            <DetailFields
              rows={[
                ['역할', detail.shop ? memberRoleLabel(detail.shop) : '샵 없음'],
                ['이메일', <RevealedValue key="email" field="email" masked={detail.maskedEmail} />],
                ['휴대폰', <RevealedValue key="phone" field="phone" masked={detail.maskedPhone} />],
                ['가입', formatKst(detail.createdAt)],
                ['탈퇴', detail.withdrawnAt ? formatKst(detail.withdrawnAt) : '-'],
              ]}
            />
            <div className="mt-3">
              <RevealButton />
            </div>
          </ContactReveal>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>샵</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.shop ? (
            <ShopInfo shop={detail.shop} />
          ) : (
            <p className="text-sm text-muted-foreground">연결된 샵이 없어요</p>
          )}
        </CardContent>
      </Card>

      {detail.shop?.role === 'owner' ? <FeeGrade shop={detail.shop} /> : null}

      {detail.ended.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>끝난 연결 {detail.ended.length}개</CardTitle>
          </CardHeader>
          <CardContent>
            <EndedConnections connections={detail.ended} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/** 샵의 수수료 등급 카드. 한 번도 승인되지 않은 샵은 등급이 없어서 그리지 않는다(A-118) */
async function FeeGrade({ shop }: { shop: OwnerDetailShop }) {
  const records = await selectFeeGradeRecords(getDb(), shop.shopId);
  if (!records) return null;
  return (
    <FeeGradeCard
      shop={{ id: shop.shopId, name: shop.shopName, withdrawn: shop.shopStatus === 'withdrawn' }}
      records={records}
      now={await getRequestNow()}
    />
  );
}

async function ShopInfo({ shop }: { shop: OwnerDetailShop }) {
  // 원장님은 아래 카드에서 본다. 매니저·디자이너가 연결된 샵은 승인된 적이 있는 샵이라 등급이 늘 있다
  const staffGrade = shop.role === 'owner' ? null : (await getShopFeeGrade(shop.shopId)).grade;
  return (
    <div className="flex flex-col gap-3">
      <DetailFields
        rows={[
          ['샵 이름', shop.shopName],
          ['입점', <StatusBadge key="status" status={shop.shopStatus} />],
          ['업종', categoryLabel(shop.category)],
          ...(shop.slotCount === null
            ? []
            : ([['매물', `${shop.slotCount.toLocaleString('ko-KR')}개`]] as [string, string][])),
          ...(staffGrade
            ? ([['수수료 등급', FEE_GRADE_LABELS[staffGrade]]] as [string, string][])
            : []),
          ...(shop.joinedAt
            ? ([['들어온 날', formatKst(shop.joinedAt)]] as [string, string][])
            : []),
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Link href={`/admin/shops/${shop.shopId}`} className={LINK_BUTTON}>
          샵 상세 보기
        </Link>
        {/* 정산은 원장님이 받는다. 디자이너·매니저 계정에는 정산이 없다(S-415) */}
        {shop.role === 'owner' ? (
          <Link href={`/admin/settlements/shops/${shop.shopId}`} className={LINK_BUTTON}>
            이 샵 정산 보기
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function EndedConnections({ connections }: { connections: OwnerEndedConnection[] }) {
  return (
    <TableBox plain>
      <table aria-label="끝난 연결" className="w-full min-w-[40rem] text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            {['샵', '역할', '들어온 날', '끝난 날', '끝난 이유'].map((head) => (
              <th key={head} className="px-2 py-2 font-medium">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {connections.map((item) => (
            <tr key={item.memberId} className="border-b last:border-0">
              <td className={cn('px-2 py-2 font-medium', NAME_CELL)}>
                <Link href={`/admin/shops/${item.shopId}`} className="hover:underline">
                  {item.shopName}
                </Link>
              </td>
              <td className="px-2 py-2">{memberRoleLabel(item)}</td>
              <td className="px-2 py-2 whitespace-nowrap">{formatKst(item.joinedAt)}</td>
              <td className="px-2 py-2 whitespace-nowrap">{formatKst(item.endedAt)}</td>
              <td className="px-2 py-2 whitespace-nowrap">
                {labelMemberEndReason(item.endReason)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-48 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

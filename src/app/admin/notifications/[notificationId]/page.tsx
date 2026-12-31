import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BackButton } from '@/components/ui/back-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { formatKstDateTime } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';

import { senderHref, senderKindLabel } from '../../inquiries/format';
import { AdminMissing } from '../../missing';
import {
  labelPushErrors,
  NO_TITLE_LABEL,
  NOTIFICATION_ISSUES_PATH,
  notificationHref,
  notificationResult,
} from '../format';
import { selectNotificationDetail } from '../queries';
import { recipientLabel } from '../recipient';
import { ResendAction } from '../resend-action';

export const metadata: Metadata = { title: '알림 정보' };

type Params = Promise<{ notificationId: string }>;

// 알림 상세 (#1240, 12/31 동훈 님). 주소: /admin/notifications/[notificationId]. 알림 목록에서 한 줄로 줄인 내용을 모두 보고,
// 받는 사람·생긴 시각·보낸 결과를 본다. 목록에서처럼 여기서도 다시 보낸다. 다시 보내서 간 알림도 열린다.
// 받는 사람 이름과 예약 내용이 보여서 열 때 열람 기록을 남긴다
export default function AdminNotificationPage({ params }: { params: Params }) {
  return (
    <main className="flex w-full max-w-4xl flex-1 flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <BackButton fallbackHref={NOTIFICATION_ISSUES_PATH} />
        <h1 className="text-xl font-bold">알림 정보</h1>
      </div>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}

async function Detail({ params }: { params: Params }) {
  const admin = await ensureAdminPage();
  const { notificationId } = await params;
  if (!isUuid(notificationId)) return <AdminMissing kind="notification" />;
  const detail = await selectNotificationDetail(getDb(), notificationId, await getRequestNow());
  if (!detail) return <AdminMissing kind="notification" />;
  await recordAdminAccess(admin.userId, {
    action: 'view',
    targetType: 'notification',
    targetId: notificationId,
    path: notificationHref(notificationId),
  });
  const result = notificationResult(detail);
  const failed = detail.status === 'failed' && !detail.inProgress;
  const resendable = failed || detail.status === 'no_device';

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle className="text-lg wrap-anywhere">
              {detail.title || NO_TITLE_LABEL}
            </CardTitle>
            <Badge variant={result.badge}>{result.label}</Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
            <Field label="받는 사람">
              {detail.recipient ? (
                <>
                  {senderKindLabel(detail.recipient)} ·{' '}
                  <Link href={senderHref(detail.recipient)} className="hover:underline">
                    {recipientLabel(detail.recipient)}
                  </Link>
                </>
              ) : (
                recipientLabel(null)
              )}
            </Field>
            <Field label="생긴 시각">{formatKstDateTime(detail.createdAt)}</Field>
            <Field label="보낸 결과">
              {result.label}
              {failed ? ` · ${labelPushErrors(detail.error)}` : null}
            </Field>
            <Field label="알림함">
              {detail.readAt ? `읽음 · ${formatKstDateTime(detail.readAt)}` : '안 읽음'}
            </Field>
            <Field label="지금 기기">{detail.devices > 0 ? `${detail.devices}대` : '없음'}</Field>
          </dl>
          {resendable ? (
            <div>
              {detail.devices > 0 ? (
                <ResendAction notificationId={detail.notificationId} title={detail.title} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  받는 사람이 푸시 알림을 켠 기기가 생기면 다시 보낼 수 있어요
                </p>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>내용</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm wrap-anywhere whitespace-pre-wrap">{detail.body || '-'}</p>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-48 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </div>
  );
}

import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BackButton } from '@/components/ui/back-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { formatKst, formatKstDateTime } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { recordAdminAccess } from '@/server/admin/access-log';
import { FALLBACK_ADMIN_NAME } from '@/server/admin/admin-profile';
import { ensureAdminPage } from '@/server/auth';
import { inquiryPhotoUrls } from '@/server/inquiries/photos';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS } from '@/server/inquiries/rules';

import { AdminMissing } from '../../missing';
import {
  INQUIRIES_PATH,
  inquiryHref,
  SENDER_KIND_LABELS,
  senderHref,
  senderLabel,
} from '../format';
import { selectAdminInquiryDetail } from '../queries';
import { AnswerForm } from './answer-form';

export const metadata: Metadata = { title: '문의 정보' };

type Params = Promise<{ inquiryId: string }>;

// 문의 상세 (A-116). 주소: /admin/inquiries/[inquiryId]. 내용·사진·관련 예약을 보고, 답변 대기면 답변을 한 번 남긴다.
// 답변하면 문의한 계정에 알림이 간다. 내용에 개인정보가 있을 수 있어 열 때 열람 기록을 남긴다. 사진은 5분 열리는 주소다
export default function AdminInquiryPage({ params }: { params: Params }) {
  return (
    <main className="flex w-full max-w-4xl flex-1 flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <BackButton fallbackHref={INQUIRIES_PATH} />
        <h1 className="text-xl font-bold">문의 정보</h1>
      </div>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}

async function Detail({ params }: { params: Params }) {
  const admin = await ensureAdminPage();
  const { inquiryId } = await params;
  if (!isUuid(inquiryId)) return <AdminMissing kind="inquiry" />;
  const detail = await selectAdminInquiryDetail(getDb(), inquiryId);
  if (!detail) return <AdminMissing kind="inquiry" />;
  await recordAdminAccess(admin.userId, {
    action: 'view',
    targetType: 'inquiry',
    targetId: inquiryId,
    path: inquiryHref(inquiryId),
  });
  const photos = await inquiryPhotoUrls(detail.photoPaths);
  const open = detail.status === 'open';

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle className="text-lg">{INQUIRY_CATEGORY_LABELS[detail.category]}</CardTitle>
            <Badge variant={open ? 'default' : 'secondary'}>
              {INQUIRY_STATUS_LABELS[detail.status]}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
            <Field label="보낸 사람">
              {SENDER_KIND_LABELS[detail.sender.kind]} ·{' '}
              <Link href={senderHref(detail.sender)} className="hover:underline">
                {senderLabel(detail.sender)}
              </Link>
            </Field>
            <Field label="받은 시각">{formatKstDateTime(detail.createdAt)}</Field>
            <Field label="관련 예약">
              {detail.reservation ? (
                <Link
                  href={`/admin/reservations/${detail.reservation.id}`}
                  className="hover:underline"
                >
                  {formatReservationCode(detail.reservation.code)} · {detail.reservation.shopName} ·{' '}
                  {detail.reservation.menuName} · {formatKst(detail.reservation.startAt)}
                </Link>
              ) : (
                '없음'
              )}
            </Field>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>내용</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm break-all whitespace-pre-wrap">{detail.body}</p>
          {detail.photoPaths.length > 0 ? (
            <div className="flex flex-wrap gap-2 text-sm">
              {photos.length > 0 ? (
                photos.map((photo, index) => (
                  <a
                    key={photo.url}
                    href={photo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full px-3 py-1 ring-1 ring-foreground/10 hover:bg-muted"
                  >
                    사진 {index + 1} 열기
                  </a>
                ))
              ) : (
                <p className="text-muted-foreground">사진을 불러오지 못했어요</p>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>답변</CardTitle>
        </CardHeader>
        <CardContent>
          {open ? (
            <AnswerForm inquiryId={detail.id} />
          ) : (
            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
              <Field label="답변">
                <span className="whitespace-pre-wrap">{detail.answer ?? '-'}</span>
              </Field>
              <Field label="답변한 시각">
                {detail.answeredAt ? formatKstDateTime(detail.answeredAt) : '-'}
              </Field>
              <Field label="답변한 운영자">{detail.answeredByName ?? FALLBACK_ADMIN_NAME}</Field>
            </dl>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-all">{children}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

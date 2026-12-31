import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight, Clock, MessageSquareText } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import type { MyInquiryDetail } from '@/server/inquiries';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS } from '@/server/inquiries/rules';

import {
  INQUIRY_ANSWER_TITLE,
  INQUIRY_FOLLOW_UP,
  INQUIRY_STATUS_BADGE,
  INQUIRY_WAITING_TEXT,
  inquiryAnsweredText,
  inquiryReservationText,
  inquirySentText,
} from './inquiry-rules';

type InquiryDetailProps = {
  /** 서버 getMyInquiry의 결과 */
  inquiry: MyInquiryDetail;
  /** [새 문의하기]가 여는 쓰기 창 */
  newHref: string;
  /** 관련 예약 상세 주소의 앞부분. 주면 관련 예약을 눌러 그 예약 상세로 간다. 예: '/reservations' */
  reservationBasePath?: string;
};

/**
 * 내 문의 상세 (C-109 고객·S-413 원장님, 연결 31 #719). 고객·원장님 화면이 같이 쓰는 공통 부품. 답변 알림이 여는 화면이다.
 * 보낸 문의(상태·유형·보낸 시각·관련 예약·내용·사진) 아래에 운영자 답변을, 답변 전이면 기다린다는 안내를 보여 준다.
 * 사진 주소는 잠깐(1시간) 열리는 주소라 next/image 최적화를 쓰지 않고 그대로 보여 주고, 누르면 새 탭에서 크게 연다
 */
export function InquiryDetail({ inquiry, newHref, reservationBasePath }: InquiryDetailProps) {
  const { reservation } = inquiry;
  return (
    <article className="flex flex-col gap-4">
      <Card className="gap-3 px-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={INQUIRY_STATUS_BADGE[inquiry.status]}>
            {INQUIRY_STATUS_LABELS[inquiry.status]}
          </Badge>
          <h2 className="text-base font-semibold">{INQUIRY_CATEGORY_LABELS[inquiry.category]}</h2>
        </div>
        <p className="text-xs text-muted-foreground">{inquirySentText(inquiry.createdAt)}</p>
        {reservation ? (
          reservationBasePath ? (
            <Link
              href={`${reservationBasePath}/${reservation.id}`}
              className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">관련 예약</span>
                {inquiryReservationText(reservation)}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ) : (
            <p className="rounded-lg border px-3 py-2 text-sm">
              <span className="block text-xs text-muted-foreground">관련 예약</span>
              {inquiryReservationText(reservation)}
            </p>
          )
        ) : null}
        <p className="text-sm break-words whitespace-pre-wrap">{inquiry.body}</p>
        {inquiry.photos.length > 0 ? (
          <ul className="grid grid-cols-3 gap-2" aria-label="보낸 사진">
            {inquiry.photos.map((photo, index) => (
              <li key={photo.url}>
                <a
                  href={photo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative block aspect-square overflow-hidden rounded-lg border bg-muted"
                  aria-label={`보낸 사진 ${index + 1} 크게 보기`}
                >
                  <Image
                    src={photo.url}
                    alt={`보낸 사진 ${index + 1}`}
                    fill
                    sizes="(min-width: 768px) 180px, 30vw"
                    unoptimized
                    className="object-cover"
                  />
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {inquiry.answer ? (
        <Card className="gap-2 px-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <MessageSquareText className="size-4" aria-hidden />
            {INQUIRY_ANSWER_TITLE}
          </h2>
          {inquiry.answeredAt ? (
            <p className="text-xs text-muted-foreground">
              {inquiryAnsweredText(inquiry.answeredAt)}
            </p>
          ) : null}
          <p className="text-sm break-words whitespace-pre-wrap">{inquiry.answer}</p>
        </Card>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-card px-4 py-3 text-sm text-muted-foreground ring-1 ring-foreground/10">
          <Clock className="size-4 shrink-0" aria-hidden />
          {INQUIRY_WAITING_TEXT}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">{INQUIRY_FOLLOW_UP}</p>
        <Button asChild variant="outline" className="max-md:h-10">
          <Link href={newHref}>새 문의하기</Link>
        </Button>
      </div>
    </article>
  );
}

/** 상세를 불러오는 동안 같은 모양의 회색 틀 */
export function InquiryDetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <div className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-16 w-full" />
      </div>
      <Skeleton className="h-12 w-full rounded-xl" />
    </div>
  );
}

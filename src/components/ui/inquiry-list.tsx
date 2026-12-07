import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { formatKst } from '@/lib/time';
import type { MyInquirySummary } from '@/server/inquiries';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS } from '@/server/inquiries/rules';

import {
  INQUIRY_EMPTY_DESCRIPTION,
  INQUIRY_EMPTY_TITLE,
  INQUIRY_STATUS_BADGE,
  inquiryReservationText,
} from './inquiry-rules';

type InquiryListProps = {
  /** 서버 listMyInquiries의 결과(최근 것부터) */
  inquiries: readonly MyInquirySummary[];
  /** 상세 주소의 앞부분. 예: '/me/inquiries' → /me/inquiries/{문의 id} */
  basePath: string;
  /** 빈 목록의 [문의하기]가 여는 쓰기 창 */
  newHref: string;
};

/**
 * 내 문의 목록 (C-109 고객·S-413 원장님, 연결 31 #719). 고객·원장님 화면이 같이 쓰는 공통 부품.
 * 한 줄에 상태(접수됨 회색·답변 완료 연한 초록), 유형, 보낸 시각, 내용 앞부분, 관련 예약을 보여 주고 누르면 상세로 간다
 */
export function InquiryList({ inquiries, basePath, newHref }: InquiryListProps) {
  if (inquiries.length === 0) {
    return (
      <Card className="py-0">
        <EmptyState
          title={INQUIRY_EMPTY_TITLE}
          description={INQUIRY_EMPTY_DESCRIPTION}
          action={
            <Button asChild variant="outline" className="max-md:h-10">
              <Link href={newHref}>문의하기</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  return (
    <ul className="flex flex-col gap-2.5" aria-label="보낸 문의">
      {inquiries.map((inquiry) => (
        <li key={inquiry.id}>
          <Card
            size="sm"
            className="py-0 transition-shadow hover:ring-foreground/20 has-focus-visible:ring-2 has-focus-visible:ring-ring"
          >
            <Link
              href={`${basePath}/${inquiry.id}`}
              className="flex items-center gap-3 p-4 outline-none"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <Badge variant={INQUIRY_STATUS_BADGE[inquiry.status]}>
                    {INQUIRY_STATUS_LABELS[inquiry.status]}
                  </Badge>
                  <span className="font-medium text-foreground">
                    {INQUIRY_CATEGORY_LABELS[inquiry.category]}
                  </span>
                  <span>{formatKst(new Date(inquiry.createdAt))}</span>
                </p>
                <p className="line-clamp-2 text-sm">{inquiry.bodyPreview}</p>
                {inquiry.reservation ? (
                  <p className="truncate text-xs text-muted-foreground">
                    관련 예약 · {inquiryReservationText(inquiry.reservation)}
                  </p>
                ) : null}
              </div>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/** 목록을 불러오는 동안 같은 모양의 회색 틀 */
export function InquiryListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="불러오는 중">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-foreground/10">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

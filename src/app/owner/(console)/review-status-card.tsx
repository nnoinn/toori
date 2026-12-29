import Link from 'next/link';
import { Clock, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatKst } from '@/lib/time';
import type { ShopReviewStatus } from '@/server/shops';

import { isReviewedAgain } from './category-review-text';

// 원장님 화면(/owner) 위쪽 입점 상태 안내 (O7 ②, S-102). 승인 대기·반려일 때만 보여준다. 승인되면 대시보드(O9)가 들어온다.
// 승인된 뒤 업종을 바꿔 다시 심사받는 샵은 처음 신청과 다르게 안내한다(AIREVIEW-13).

const WHILE_WAITING = [
  { href: '/owner/settings/shop', label: '샵 정보·영업시간' },
  { href: '/owner/settings/menu', label: '메뉴·가격표' },
  { href: '/owner/settings/images', label: '사진·링크' },
] as const;

/** 업종을 바꿔 다시 심사받는 동안. 지난 예약은 대시보드 대신 예약 현황에서 본다 */
const WHILE_REVIEWED_AGAIN = [
  { href: '/owner/settings/menu', label: '메뉴·가격표' },
  { href: '/owner/settings/business', label: '사업자 정보' },
  { href: '/owner/schedule', label: '예약 현황' },
] as const;

/** 반려면 사유와 [사업자 정보 고치고 다시 신청하기], 승인 대기면 기다리는 동안 입력할 설정 바로가기 */
export function ReviewStatusCard({ review }: { review: ShopReviewStatus }) {
  if (review.status === 'approved') return null;

  if (review.status === 'rejected') {
    return (
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <TriangleAlert className="size-5" aria-hidden />
            입점 신청이 반려됐어요
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="rounded-lg bg-muted p-3 text-sm">
            <p className="font-medium">반려 사유</p>
            <p className="whitespace-pre-line">{review.rejectionReason ?? '-'}</p>
          </div>
          <p className="text-sm text-muted-foreground">
            사유에 맞게 사업자 정보를 고친 뒤 다시 신청해 주세요. 다시 신청하면 운영팀이 다시
            확인해요.
          </p>
          <Button asChild size="lg" className="self-start">
            <Link href="/owner/settings/business">사업자 정보 고치고 다시 신청하기</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const again = isReviewedAgain(review);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="size-5 text-primary" aria-hidden />
          {again ? '업종을 바꿔서 입점 심사를 다시 받고 있어요' : '입점 승인을 기다리고 있어요'}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {again
            ? '승인될 때까지 손님에게 샵이 보이지 않고 매물을 올릴 수 없어요. 결과는 알림으로 알려 드려요. 심사 신청일'
            : '운영팀이 사업자 정보를 확인하고 있어요. 승인되면 매물을 올릴 수 있어요. 신청일'}{' '}
          {formatKst(review.appliedAt)}
        </p>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">
            {again
              ? '기다리는 동안 새 업종의 메뉴를 등록해 두세요. 지난 예약과 정산은 그대로 볼 수 있어요'
              : '기다리는 동안 미리 입력해 두세요'}
          </p>
          <div className="flex flex-wrap gap-2">
            {(again ? WHILE_REVIEWED_AGAIN : WHILE_WAITING).map((item) => (
              <Button key={item.href} asChild variant="outline">
                <Link href={item.href}>{item.label}</Link>
              </Button>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

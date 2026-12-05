import Link from 'next/link';
import { ExternalLink, MessageCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { KAKAO_CHANNEL_URL } from '@/lib/site';

import { KAKAO_CHANNEL_LABEL } from '../reservations/[reservationId]/dispute-texts';
import { MY_INQUIRIES_PATH, NEW_INQUIRY_PATH } from './inquiries/inquiry-paths';

/**
 * 내 정보의 '고객센터'(C-109, 12/2 nnoinn). [문의하기]는 쓰기 창, [내 문의]는 보낸 문의와 답변을 연다.
 * 아래에 카카오톡 채널 연결을 둔다. 정산이 걸린 예약 분쟁은 내 예약 상세의 이의제기(C-507)로 따로 받는다
 */
export function SupportCenter() {
  return (
    <section className="flex flex-col gap-3 border-t pt-6" aria-label="고객센터">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">고객센터</h2>
        <p className="text-sm text-muted-foreground">
          궁금한 점이나 불편한 점을 문의로 보내 주세요. 답변은 내 문의에서 볼 수 있어요.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className="max-md:h-10">
          <Link href={NEW_INQUIRY_PATH}>문의하기</Link>
        </Button>
        <Button asChild variant="outline" className="max-md:h-10">
          <Link href={MY_INQUIRIES_PATH}>내 문의</Link>
        </Button>
      </div>
      <a
        href={KAKAO_CHANNEL_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-2 self-start text-sm font-medium max-md:min-h-10"
      >
        <MessageCircle className="size-4 text-muted-foreground" aria-hidden />
        {KAKAO_CHANNEL_LABEL}
        <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden />
      </a>
    </section>
  );
}

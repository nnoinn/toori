'use client';

import { ChevronRight } from 'lucide-react';

import { useAdImpression } from '@/components/ui/ad-banner';
import { PhotoFrame } from '@/components/ui/photo-frame';

/** 목록 사이 카드에 보여 줄 광고(A-110). 강규민의 지금 보일 광고(LiveAd, 연결 27 #751)와 같은 모양이다 */
export type ListAd = {
  id: string;
  /** 광고 제목 */
  title: string;
  /** 가로:세로 3:1 그림의 공개 주소. 모든 광고 칸이 같은 그림을 쓴다 */
  imageUrl: string;
  /** 누르면 열 주소(/api/ads/{id}/click). 누른 수를 센 뒤 운영자가 넣은 주소로 보낸다 */
  clickHref: string;
  /** 제목 아래 설명 한 줄(#751 부탁 1). 없으면 그 줄을 그리지 않는다 */
  description?: string | null;
};

/**
 * 매물 목록 사이 광고 카드(A-110 A안, 11/30 nnoinn #671). 매물 줄과 같은 모양으로 왼쪽에 제목과 '광고' 표시(매물 줄의 업종 자리),
 * 설명 한 줄, [자세히 보기], 오른쪽에 3:1 그림을 둔다. 광고 주소는 투리 밖일 수 있어서 새 창으로 연다.
 * 다음 화면을 미리 불러오는 Link를 쓰지 않는다(미리 불러오기가 누른 수를 세는 주소를 부르면 안 된다).
 * 보인 수는 강규민 공통 UI의 useAdImpression으로 센다. 같은 광고가 한 화면에 여러 번 나와도 한 번만 센다(#751 부탁 2)
 */
export function ListAdCard({ ad }: { ad: ListAd }) {
  const impressionRef = useAdImpression('00000000-0000-0000-0000-000000000000');
  return (
    <a
      ref={impressionRef}
      href={ad.clickHref}
      target="_blank"
      rel="noopener noreferrer sponsored"
      className="flex gap-3 bg-card px-4 py-4 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-semibold">{ad.title}</span>
          <AdMark />
        </span>
        {ad.description ? (
          <span className="text-sm text-muted-foreground">{ad.description}</span>
        ) : null}
        <span className="mt-1 flex items-center text-sm font-medium text-primary">
          자세히 보기
          <ChevronRight className="size-4" aria-hidden />
        </span>
      </span>
      {/* 제목을 바로 옆 글로 읽으므로 그림은 대체 글을 비운다(화면 읽기 프로그램이 제목을 두 번 읽지 않게) */}
      <PhotoFrame
        src={ad.imageUrl}
        alt=""
        sizes="(min-width: 768px) 176px, 144px"
        className="aspect-[3/1] w-36 shrink-0 self-center rounded-xl border md:w-44"
      />
    </a>
  );
}

/** '광고' 표시(A-110: 모든 광고에 붙인다, 11/26) */
function AdMark() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded border px-1.5 text-[11px] font-medium text-muted-foreground">
      광고
    </span>
  );
}

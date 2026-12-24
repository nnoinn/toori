'use client';

// 대시보드 맨 위의 "○○님이 나갔어요" (S-415 '나가기', MEMBER-11). 원장님에게만 보인다.
// 버튼은 [닫기] 하나다: 이 브라우저에만 기억하고(left-designers.ts) 디자이너는 그대로 둔다. 숨기기는 매장 설정 > 디자이너에서 한다
// (12/24, #1039: 안내를 닫는 것과 손님 화면에서 빼는 것이 헷갈리지 않게). PC 기준
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { readBrowserRecord, useBrowserRecord, writeBrowserRecord } from '../browser-record';
import {
  closedDesignersKey,
  designersToShow,
  LEFT_DESIGNER_TEXT as TEXT,
  type LeftDesignerItem,
  leftDesignerKept,
  leftDesignerTitle,
  withClosed,
} from './left-designers';

export function LeftDesignerNotice({
  shopId,
  designers,
}: {
  shopId: string;
  designers: LeftDesignerItem[];
}) {
  const key = closedDesignersKey(shopId);
  const closed = useBrowserRecord(key);
  // 기록을 읽기 전(처음 그릴 때)에는 그리지 않는다. 닫은 안내가 잠깐 보였다 사라지지 않게
  const shown = closed === undefined ? [] : designersToShow(designers, closed);

  return shown.map((designer) => (
    <Card
      key={designer.designerId}
      role="region"
      aria-label={leftDesignerTitle(designer.designerName)}
    >
      <CardHeader>
        <CardTitle>{leftDesignerTitle(designer.designerName)}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {leftDesignerKept(designer.designerName)} {TEXT.hideBefore}{' '}
          <Link href="/owner/settings/designers" className="underline underline-offset-4">
            {TEXT.hideLink}
          </Link>
          {TEXT.hideAfter}
        </p>
      </CardHeader>
      <CardContent>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            writeBrowserRecord(key, withClosed(readBrowserRecord(key), designer, designers))
          }
        >
          {TEXT.close}
        </Button>
      </CardContent>
    </Card>
  ));
}

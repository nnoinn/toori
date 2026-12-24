'use client';

// 대시보드 맨 위의 "○○님이 나갔어요. 디자이너를 숨길까요?" (S-415 '나가기', MEMBER-11). 원장님에게만 보인다.
// [숨기기]는 매장 설정 > 디자이너의 숨기기 창(#922)을 그대로 연다(메뉴도 같이 숨기고, 판매 전 매물을 마감할지 고른다).
// [그대로 두기]는 이 브라우저에만 기억한다(left-designers.ts). PC 기준
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { readBrowserRecord, useBrowserRecord, writeBrowserRecord } from '../browser-record';
import { DesignerHideDialog } from '../settings/designers/designer-hide-dialog';
import { hiddenNotice } from '../settings/designers/designer-hide-texts';
import {
  designersToAsk,
  keptDesignersKey,
  LEFT_DESIGNER_TEXT as TEXT,
  type LeftDesignerItem,
  leftDesignerTitle,
  withKept,
} from './left-designers';

export function LeftDesignerNotice({
  shopId,
  designers,
}: {
  shopId: string;
  designers: LeftDesignerItem[];
}) {
  const key = keptDesignersKey(shopId);
  const kept = useBrowserRecord(key);
  const [hiding, setHiding] = useState<LeftDesignerItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 기록을 읽기 전(처음 그릴 때)에는 그리지 않는다. 그대로 두기로 한 안내가 잠깐 보였다 사라지지 않게
  const asking = kept === undefined ? [] : designersToAsk(designers, kept);

  return (
    <>
      {notice ? (
        <p role="status" className="text-sm font-medium text-primary">
          {notice}
        </p>
      ) : null}
      {asking.map((designer) => (
        <Card
          key={designer.designerId}
          role="region"
          aria-label={leftDesignerTitle(designer.designerName)}
        >
          <CardHeader>
            <CardTitle>{leftDesignerTitle(designer.designerName)}</CardTitle>
            <p className="text-sm text-muted-foreground">{TEXT.description}</p>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setHiding(designer)}>
              {TEXT.hide}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                writeBrowserRecord(key, withKept(readBrowserRecord(key), designer, designers))
              }
            >
              {TEXT.keep}
            </Button>
          </CardContent>
        </Card>
      ))}
      {hiding ? (
        <DesignerHideDialog
          shopId={shopId}
          designer={{ id: hiding.designerId, name: hiding.designerName }}
          onClose={() => setHiding(null)}
          onHidden={(counts) => {
            setNotice(hiddenNotice(hiding.designerName, counts));
            setHiding(null);
          }}
        />
      ) : null}
    </>
  );
}

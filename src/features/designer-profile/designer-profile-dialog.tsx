'use client';

import { useLayoutEffect, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

import { DESIGNER_INTRO_CLASS, DesignerProfileHead } from './designer-profile-content';
import { DesignerSlotsList } from './designer-slots-list';
import type { DesignerProfile } from './types';

/**
 * 디자이너 프로필 창(C-312). children(누르는 버튼)을 누르면 열린다. PC와 폰 모두 화면 가운데 창이다
 * (지도 거르기처럼 고르는 창과 달리 아래에서 올라오지 않는다, 12/23 nnoinn #1001 리뷰). 창: 사진(없으면 기본 그림)·
 * 이름·직급·소개와 이 디자이너의 지금 올라온 매물(창을 열 때 불러온다). 창 높이는 화면의 85%까지이고,
 * 내용이 길면 머리(사진·이름·직급) 아래 칸만 창 안에서 스크롤된다.
 * 사진·이름·직급·소개는 창 없이 쓰는 DesignerProfileContent(designer-profile-content.tsx)와 같은 부품이다
 */
export function DesignerProfileDialog({
  designer,
  exceptKey = null,
  children,
}: {
  designer: DesignerProfile;
  /** 지금 보고 있는 매물·시간대(listItemKey 모양, 매물 상세·시간대 상세). 창의 매물 목록에서 뺀다 */
  exceptKey?: string | null;
  /** 창을 여는 버튼 하나(button 요소). 창을 닫으면 초점이 이 버튼으로 돌아온다 */
  children: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  // 연 채 뒤로 가면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 돌아왔을 때 닫혀 있게 떠날 때 닫는다
  useLayoutEffect(() => () => setOpen(false), []);
  // 소개가 없으면 창 설명을 두지 않는다(radix가 설명 없는 창이라고 알도록 aria-describedby를 비운다)
  const described = designer.intro ? {} : { 'aria-describedby': undefined };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] max-w-md gap-4" {...described}>
        {/* 머리(사진·이름·직급): 오른쪽 위 닫기 버튼과 겹치지 않게 오른쪽을 비운다 */}
        <DesignerProfileHead designer={designer} Title={DialogTitle} className="pr-8" />
        {/* 소개·지금 매물 칸: 내용이 길면 이 칸만 세로로 스크롤된다. 세로로 스크롤되는 칸은 옆으로도 넘칠 수 있다.
            지금 매물 줄(ShopSlotRow)은 양옆으로 8px(-mx-2) 나오고 키보드로 고르면 테두리(ring-2)가 2px 더 나오므로,
            칸을 양옆으로 12px 넓히고 그만큼 안쪽 여백을 둔다. 글자 줄은 그대로이고, 가로 스크롤 막대가 생기지 않는다 */}
        <div className="-mx-3 flex min-h-0 flex-col gap-4 overflow-y-auto px-3">
          {designer.intro ? (
            <DialogDescription className={DESIGNER_INTRO_CLASS}>{designer.intro}</DialogDescription>
          ) : null}
          <DesignerSlotsList
            designerId={designer.designerId}
            exceptKey={exceptKey}
            onNavigate={() => setOpen(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

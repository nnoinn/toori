'use client';

import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { useIsDesktop } from '@/features/map/use-is-desktop';

import { DesignerAvatar } from './designer-avatar';
import { DesignerSlotsList } from './designer-slots-list';
import type { DesignerProfile } from './types';

const NAME_CLASS = 'text-lg font-semibold break-keep text-foreground';
const INTRO_CLASS = 'text-sm whitespace-pre-line text-foreground';

/**
 * 디자이너 프로필 창(C-312). children(누르는 버튼)을 누르면 열린다. PC(md 이상)는 화면 가운데 창,
 * 폰은 아래에서 올라오는 창이다(지도 거르기 창과 같은 방식). 창: 사진(없으면 기본 그림)·이름·직급·소개와
 * 이 디자이너의 지금 올라온 매물(창을 열 때 불러온다)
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
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  // 소개가 없으면 창 설명을 두지 않는다(radix가 설명 없는 창이라고 알도록 aria-describedby를 비운다)
  const described = designer.intro ? {} : { 'aria-describedby': undefined };
  const slots = (
    <DesignerSlotsList
      designerId={designer.designerId}
      exceptKey={exceptKey}
      onNavigate={() => setOpen(false)}
    />
  );

  if (isDesktop) {
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>{children}</DialogTrigger>
        <DialogContent className="max-w-md gap-4" {...described}>
          <ProfileHead designer={designer} Title={DialogTitle} />
          {designer.intro ? (
            <DialogDescription className={INTRO_CLASS}>{designer.intro}</DialogDescription>
          ) : null}
          {slots}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[85dvh] max-w-[480px] gap-4 rounded-t-2xl px-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        {...described}
      >
        <ProfileHead designer={designer} Title={SheetTitle} />
        {/* 세로로 스크롤되는 칸은 옆으로도 넘칠 수 있다. 지금 매물 줄(ShopSlotRow)은 양옆으로 8px(-mx-2) 나오고
            키보드로 고르면 테두리(ring-2)가 2px 더 나오므로, 칸을 양옆으로 12px 넓히고 그만큼 안쪽 여백을 둔다.
            글자 줄은 그대로이고, 가로 스크롤 막대가 생기지 않는다 */}
        <div className="-mx-3 flex min-h-0 flex-col gap-4 overflow-y-auto px-3">
          {designer.intro ? (
            <SheetDescription className={INTRO_CLASS}>{designer.intro}</SheetDescription>
          ) : null}
          {slots}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** 창 머리: 사진 옆에 이름(창 제목)과 직급. 오른쪽 위 닫기 버튼과 겹치지 않게 오른쪽을 비운다 */
function ProfileHead({
  designer,
  Title,
}: {
  designer: DesignerProfile;
  /** 창 종류(가운데 창·아래 창)에 맞는 제목 */
  Title: typeof DialogTitle | typeof SheetTitle;
}) {
  return (
    <div className="flex items-center gap-4 pr-8">
      <DesignerAvatar
        photoUrl={designer.photoUrl}
        sizes="80px"
        alt={designer.photoUrl ? `${designer.name} 사진` : ''}
        className="size-20"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <Title className={NAME_CLASS}>{designer.name}</Title>
        {designer.title ? <p className="text-sm text-muted-foreground">{designer.title}</p> : null}
      </div>
    </div>
  );
}

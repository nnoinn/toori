'use client';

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
import type { DesignerProfile } from './types';

const NAME_CLASS = 'text-lg font-semibold break-keep text-foreground';
const INTRO_CLASS = 'text-sm whitespace-pre-line text-foreground';

/**
 * 디자이너 프로필 창(C-312). children(누르는 버튼)을 누르면 열린다. PC(md 이상)는 화면 가운데 창,
 * 폰은 아래에서 올라오는 창이다(지도 거르기 창과 같은 방식). 창: 사진(없으면 기본 그림)·이름·직급·소개.
 * 받은 값만 그려서 원장님 수정 화면 옆 미리보기(#839)도 그대로 쓸 수 있다
 */
export function DesignerProfileDialog({
  designer,
  children,
}: {
  designer: DesignerProfile;
  /** 창을 여는 버튼 하나(button 요소). 창을 닫으면 초점이 이 버튼으로 돌아온다 */
  children: React.ReactElement;
}) {
  const isDesktop = useIsDesktop();
  // 소개가 없으면 창 설명을 두지 않는다(radix가 설명 없는 창이라고 알도록 aria-describedby를 비운다)
  const described = designer.intro ? {} : { 'aria-describedby': undefined };

  if (isDesktop) {
    return (
      <Dialog>
        <DialogTrigger asChild>{children}</DialogTrigger>
        <DialogContent className="max-w-sm gap-4" {...described}>
          <ProfileHead designer={designer} Title={DialogTitle} />
          {designer.intro ? (
            <DialogDescription className={INTRO_CLASS}>{designer.intro}</DialogDescription>
          ) : null}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[85dvh] max-w-[480px] gap-4 rounded-t-2xl px-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        {...described}
      >
        <ProfileHead designer={designer} Title={SheetTitle} />
        {designer.intro ? (
          <div className="overflow-y-auto">
            <SheetDescription className={INTRO_CLASS}>{designer.intro}</SheetDescription>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** 창 머리: 사진 동그라미 옆에 이름(창 제목)과 직급. 오른쪽 위 닫기 버튼과 겹치지 않게 오른쪽을 비운다 */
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

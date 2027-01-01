'use client';

// 메뉴 창·디자이너 창·내 디자이너 프로필·사진·링크 화면 옆 "손님에게 이렇게 보여요" 칸의 틀(#839 ②③④).
// 안에는 손님 화면이 쓰는 부품을 그대로 넣는다. 그래서 4단계에서 손님 화면 디자인이 바뀌면 미리보기도 같이 바뀐다.

import { useId } from 'react';

import { cn } from 'cn';

export const CUSTOMER_PREVIEW_TITLE = '손님에게 이렇게 보여요';

/**
 * 창 안에서 입력 칸 옆에 미리보기를 둘 때의 창 너비와 두 칸. 좁은 화면(768px 미만)은 미리보기가 입력 칸 아래로 내려간다.
 * 넘치면 두 칸이 같이 스크롤된다. 카드 테두리와 고른 칸의 초록 테두리가 가장자리에서 잘리지 않게 안쪽을 조금 띄운다(p-1)
 */
export const PREVIEW_DIALOG_CLASS = 'md:max-w-3xl lg:max-w-4xl';
export const PREVIEW_DIALOG_COLUMNS_CLASS =
  '-m-1 grid min-h-0 gap-6 overflow-y-auto p-1 md:grid-cols-[minmax(0,1fr)_17rem] md:items-start lg:grid-cols-[minmax(0,1fr)_21rem]';

export function CustomerPreview({
  waiting,
  note,
  controls,
  testId,
  className,
  children,
}: {
  /** 아직 보여 줄 값이 모자랄 때의 안내. children이 없을 때 나온다 */
  waiting?: string;
  /** 미리보기 아래 작은 글씨 */
  note?: string;
  /** 제목과 미리보기 사이에서 무엇을 볼지 고르는 칸. 미리보기 안과 달리 누를 수 있다 */
  controls?: React.ReactNode;
  /** 미리보기 안(inert)은 이름으로 찾을 수 없어서 테스트가 쓰는 표시 */
  testId?: string;
  className?: string;
  /** 손님 화면 부품. 아직 그릴 수 없으면 null */
  children: React.ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn('flex min-w-0 flex-col gap-2', className)}>
      <h2 id={titleId} className="text-sm font-semibold">
        {CUSTOMER_PREVIEW_TITLE}
      </h2>
      {controls}
      {children ? (
        <>
          {/* 안의 단추·링크는 눌러도 아무 일이 없다 */}
          <div inert data-testid={testId} className="flex flex-col gap-3">
            {children}
          </div>
          {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        </>
      ) : (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {waiting}
        </p>
      )}
    </section>
  );
}

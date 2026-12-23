// 디자이너 프로필의 사진·이름·직급·소개(C-312). 손님이 여는 프로필 창(designer-profile-dialog.tsx)과
// 원장님 디자이너 수정 화면 옆 미리보기(#839)가 같은 부품을 쓴다. 받은 값만 그리고 DB를 읽지 않는다.
// 창의 '지금 매물'은 여기에 없다. 손님용 매물 조회를 부르는 칸이고, 원장님이 디자이너를 고칠 때 바뀌는 내용이 아니다
import { cn } from 'cn';

import { DesignerAvatar } from './designer-avatar';
import type { DesignerProfile } from './types';

const NAME_CLASS = 'text-lg font-semibold break-keep text-foreground';

/** 소개 글자 모양. 창 안에서는 창 설명(DialogDescription·SheetDescription)에 붙인다 */
export const DESIGNER_INTRO_CLASS = 'text-sm whitespace-pre-line text-foreground';

/**
 * 창 없이 그리는 디자이너 프로필: 사진 옆에 이름·직급, 그 아래 소개. 손님 프로필 창(PC)과 같은 모양이다.
 * 원장님 디자이너 수정 화면 옆 미리보기(#839)에서 저장하기 전 값을 넣어 쓴다
 */
export function DesignerProfileContent({ designer }: { designer: DesignerProfile }) {
  return (
    <div className="flex flex-col gap-4">
      <DesignerProfileHead designer={designer} Title={NameText} />
      {designer.intro ? <p className={DESIGNER_INTRO_CLASS}>{designer.intro}</p> : null}
    </div>
  );
}

type NameComponent = React.ComponentType<{ className?: string; children: React.ReactNode }>;

/**
 * 사진 옆에 이름과 직급. Title은 이름을 감싸는 부품이다(창 안은 창 제목 DialogTitle·SheetTitle, 창 밖은 글자).
 * 창은 오른쪽 위 닫기 버튼과 겹치지 않게 className으로 오른쪽을 비운다
 */
export function DesignerProfileHead({
  designer,
  Title,
  className,
}: {
  designer: DesignerProfile;
  Title: NameComponent;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-4', className)}>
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

/** 창 밖에서 쓰는 이름(창 안에서는 창 제목이 이름이다) */
function NameText({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={className}>{children}</p>;
}

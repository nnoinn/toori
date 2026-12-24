import { cn } from 'cn';

import { DesignerAvatar } from './designer-avatar';
import { DesignerProfileDialog } from './designer-profile-dialog';
import type { DesignerProfile } from './types';

/**
 * 디자이너 이름 옆 작은 사진과 이름을 한 버튼으로(C-312). 이름이나 사진을 누르면 디자이너 프로필 창이 열린다.
 * 매물 상세 제목과 시간대 상세의 디자이너 묶음 제목이 쓴다. 숨긴 디자이너·'정하지 않음'에는 쓰지 않는다(이름만 보인다).
 * 이름은 매물에 남긴 그대로(name) 보여 주고, 글자 크기·색은 둘레를 따른다
 */
export function DesignerNameButton({
  designer,
  name,
  size = 'md',
  exceptKey = null,
  className,
}: {
  designer: DesignerProfile;
  /** 매물·시간대 서비스에 남긴 디자이너 이름 */
  name: string;
  /** md: 매물 상세 제목 옆(24px), sm: 시간대 상세 묶음 제목(20px) */
  size?: 'sm' | 'md';
  /** 지금 보고 있는 매물·시간대(listItemKey 모양). 창의 매물 목록에서 뺀다 */
  exceptKey?: string | null;
  className?: string;
}) {
  return (
    <DesignerProfileDialog designer={designer} exceptKey={exceptKey}>
      <button
        type="button"
        className={cn(
          'inline-flex max-w-full items-center gap-1.5 rounded-md text-left align-middle underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50',
          className,
        )}
      >
        <DesignerAvatar
          photoUrl={designer.photoUrl}
          sizes={size === 'sm' ? '20px' : '24px'}
          className={size === 'sm' ? 'size-5' : 'size-6'}
        />
        <span className="min-w-0 break-keep">{name}</span>
      </button>
    </DesignerProfileDialog>
  );
}

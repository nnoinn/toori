import { DesignerAvatar } from './designer-avatar';
import { DesignerProfileDialog } from './designer-profile-dialog';
import type { DesignerProfile } from './types';

/**
 * 샵 프로필의 '디자이너' 칸 안 목록(C-312): 보이는 디자이너의 사진·이름·직급을 받은 순서(원장님이 정한 순서) 그대로.
 * 한 사람을 누르면 그 디자이너의 프로필 창이 열린다. 폰은 두 칸, PC는 세 칸으로 놓는다
 */
export function DesignerList({ designers }: { designers: DesignerProfile[] }) {
  return (
    <ul className="grid grid-cols-2 gap-1 md:grid-cols-3">
      {designers.map((designer) => (
        <li key={designer.designerId} className="min-w-0">
          <DesignerProfileDialog designer={designer}>
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <DesignerAvatar photoUrl={designer.photoUrl} sizes="48px" className="size-12" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium">{designer.name}</span>
                {designer.title ? (
                  <span className="truncate text-xs text-muted-foreground">{designer.title}</span>
                ) : null}
              </span>
            </button>
          </DesignerProfileDialog>
        </li>
      ))}
    </ul>
  );
}

import Link from 'next/link';

import { cn } from 'cn';
import type { DesignerProfile } from '@/features/designer-profile/types';
import { shopProfilePath } from '@/app/(customer)/(tabs)/shops/[shopId]/shop-format';

export const DESIGNER_FILTER_TEXTS = {
  label: '디자이너로 거르기',
  all: '전체',
  empty: (name: string) => `${name} 디자이너의 지금 매물이 없어요.`,
} as const;

/**
 * 샵 프로필 '지금 매물'을 디자이너로 거르는 버튼 줄(C-312). [전체]와 보이는 디자이너(원장님이 정한 순서).
 * 버튼은 주소(?designer=)를 바꾸는 링크라 서버가 그 디자이너로 거른 목록을 다시 보낸다(목록은 한 쪽만 보여서
 * 화면에서 거르면 다음 쪽 매물이 빠진다). 스크롤은 그대로이고 뒤로 가기 기록은 쌓지 않는다
 */
export function DesignerFilter({
  shopId,
  designers,
  selectedId,
}: {
  shopId: string;
  designers: readonly Pick<DesignerProfile, 'designerId' | 'name'>[];
  /** 고른 디자이너. null이면 [전체] */
  selectedId: string | null;
}) {
  const chips = [
    { designerId: null, label: DESIGNER_FILTER_TEXTS.all },
    ...designers.map((designer) => ({ designerId: designer.designerId, label: designer.name })),
  ];
  return (
    <nav aria-label={DESIGNER_FILTER_TEXTS.label} className="flex flex-wrap gap-1.5 pb-2">
      {chips.map((chip) => {
        const selected = chip.designerId === selectedId;
        return (
          <Link
            key={chip.designerId ?? 'all'}
            href={shopProfilePath(shopId, chip.designerId)}
            replace
            scroll={false}
            aria-current={selected ? 'true' : undefined}
            className={cn(
              'inline-flex h-8 items-center rounded-full border px-3 text-sm break-keep outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              selected
                ? 'border-primary bg-primary/10 font-medium text-primary'
                : 'border-border text-muted-foreground hover:bg-muted',
            )}
          >
            {chip.label}
          </Link>
        );
      })}
    </nav>
  );
}

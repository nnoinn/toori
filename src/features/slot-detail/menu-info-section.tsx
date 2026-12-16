// 매물 상세의 '시술 정보' 칸. 원장님 메뉴 수정 화면 옆 미리보기(#839)도 이 부품을 그대로 쓰도록 손님 화면 폴더 밖에 둔다.
// 그리는 부분만 있고, DB 조회는 손님 화면 폴더(slots/[slotId]/page.tsx·queries.ts)에 있다.
import { Price } from '@/components/ui/price';
import { formatDuration } from '@/lib/format';

import { DetailSection } from './detail-parts';
import type { SlotDetail } from '@/app/(customer)/(tabs)/slots/[slotId]/types';

/** 이 칸의 id. 매물 상세의 탭 줄([시술 정보])이 이 id로 칸을 찾아간다 */
export const MENU_INFO_SECTION_ID = 'menu-info';

type MenuInfoSectionProps = {
  /** 시술(메뉴) 이름·서비스 종류·걸리는 시간(분)·원장님이 쓴 시술 설명 */
  menu: Pick<SlotDetail['menu'], 'name' | 'serviceType' | 'durationMinutes' | 'description'>;
  /** 정가 */
  listPrice: number;
  /** 판매가(할인가) */
  salePrice: number;
  /** 할인율(%) */
  discountRate: number;
};

/**
 * 매물 상세의 '시술 정보' 칸: 시술·서비스 종류·걸리는 시간·가격 표와 그 아래 원장님이 쓴 시술 설명.
 * 설명이 없으면 아직 쓰지 않았다는 안내를 보여 준다
 */
export function MenuInfoSection({
  menu,
  listPrice,
  salePrice,
  discountRate,
}: MenuInfoSectionProps) {
  const duration = formatDuration(menu.durationMinutes);
  return (
    <DetailSection id={MENU_INFO_SECTION_ID} title="시술 정보">
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">시술</dt>
        <dd>{menu.name}</dd>
        <dt className="text-muted-foreground">서비스 종류</dt>
        <dd>{menu.serviceType}</dd>
        <dt className="text-muted-foreground">걸리는 시간</dt>
        <dd>{duration || '정보 없음'}</dd>
        <dt className="text-muted-foreground">가격</dt>
        <dd>
          <Price
            listPrice={listPrice}
            salePrice={salePrice}
            discountRate={discountRate}
            size="sm"
          />
        </dd>
      </dl>
      {menu.description ? (
        <p className="text-sm whitespace-pre-line">{menu.description}</p>
      ) : (
        <p className="text-sm text-muted-foreground">원장님이 아직 시술 설명을 쓰지 않았어요.</p>
      )}
    </DetailSection>
  );
}

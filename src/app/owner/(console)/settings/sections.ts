// 매장 설정 첫 화면에 둘 항목 (S-415). 역할이 열 수 없는 항목은 숨긴다.
// 숨기는 것은 안내일 뿐이고, 화면(ensure…Page)과 서버 함수(require…)가 따로 막는다.

import type { ShopActorRole } from '@/db/schema/members';

export type SettingsSection = {
  title: string;
  description: string;
  href: string;
  /** 매니저도 여는 항목. 없으면 원장님만 연다 */
  manager?: true;
};

const SECTIONS: SettingsSection[] = [
  {
    title: '샵 정보',
    description: '샵 이름, 업종, 전화번호, 주소, 영업시간, 서비스 설명',
    href: '/owner/settings/shop',
    manager: true,
  },
  {
    title: '메뉴·가격표',
    description: '서비스 이름, 정가, 소요 시간',
    href: '/owner/settings/menu',
  },
  {
    title: '디자이너',
    description: '디자이너 이름·직급·소개·사진, 손님에게 보이는 순서',
    href: '/owner/settings/designers',
  },
  {
    title: '사진·링크',
    description: '대표 사진, 스타일 사진, 인스타그램·네이버 플레이스',
    href: '/owner/settings/images',
    manager: true,
  },
  {
    title: '사업자 정보',
    description:
      '상호, 대표자명, 사업자등록번호, 개업일자, 사업자등록증(승인 전까지 고칠 수 있어요)',
    href: '/owner/settings/business',
  },
  {
    title: '정산 계좌',
    description: '정산금을 받을 계좌',
    href: '/owner/settings/payout',
  },
];

/**
 * 그 역할이 여는 항목. 메뉴·가격표와 디자이너 목록도 매니저가 다루지만(S-415 권한 표) 그 화면은 아직 열지 않아서 숨긴다.
 * 화면을 여는 PR에서 여기도 같이 연다
 */
export function settingsSections(role: ShopActorRole): SettingsSection[] {
  return role === 'owner' ? SECTIONS : SECTIONS.filter((section) => section.manager);
}

// 매니저·디자이너가 보는 메뉴 표 (S-415, MEMBER-24). 메뉴 이름과 누구에게 보이는지는 화면이 쓰는 목록에서 읽고,
// 보이는 메뉴마다 '샵 전체'인지 '자기 것만'인지 설명이 있어야 한다. 기댓값은 docs/stage3-spec.md S-415 권한 표
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ownerNavItems } from '@/components/ui/owner-nav-items';
import type { ShopActorRole } from '@/db/schema/members';

import { settingsSections } from '../sections';
import { ROLE_MENU_TEXTS, roleMenuRows } from './role-menus';
import { RoleMenusTable } from './role-menus-dialog';

const ROLES: ShopActorRole[] = ['owner', 'manager', 'designer'];

function cells(label: string) {
  const row = roleMenuRows().find((item) => item.label === label);
  return row && ROLES.map((role) => row.cells[role]);
}

describe('매니저·디자이너가 보는 메뉴', () => {
  it('메뉴마다 원장님·매니저·디자이너에게 보이는 범위를 권한 표대로 적는다', () => {
    for (const label of ['대시보드', '예약 현황', '매물 등록']) {
      expect(cells(label), label).toEqual(['샵 전체', '샵 전체', '자기 것만']);
    }
    for (const label of ['샵 정보', '메뉴·가격표', '디자이너', '사진·링크']) {
      expect(cells(label), label).toEqual(['샵 전체', '샵 전체', '안 보여요']);
    }
    for (const label of ['사업자 정보', '정산 계좌', '정산', '통계']) {
      expect(cells(label), label).toEqual(['샵 전체', '안 보여요', '안 보여요']);
    }
    expect(cells('내 계정')).toEqual(['자기 것만', '자기 것만', '자기 것만']);
  });

  it('왼쪽 메뉴의 순서대로 놓고, 매장 설정 자리에는 그 안의 항목을 하나씩 놓는다', () => {
    expect(roleMenuRows().map((row) => row.label)).toEqual([
      '대시보드',
      '예약 현황',
      '매물 등록',
      '샵 정보',
      '메뉴·가격표',
      '디자이너',
      '사진·링크',
      '사업자 정보',
      '정산 계좌',
      '내 계정',
      '정산',
      '통계',
    ]);
  });

  it('역할마다 실제로 보이는 메뉴와 표가 같고, 보이는 메뉴에는 모두 설명이 있다', () => {
    const rows = roleMenuRows();
    for (const role of ROLES) {
      const nav = ownerNavItems(role, true).map((item) => item.href);
      // 매장 설정 메뉴가 없으면 그 안의 항목도 열 수 없다(디자이너)
      const visible = nav.flatMap((href) =>
        href === '/owner/settings' ? settingsSections(role).map((item) => item.href) : [href],
      );
      const shown = rows.filter((row) => row.cells[role] !== '안 보여요');
      expect(shown.map((row) => row.href).sort(), role).toEqual(visible.sort());
      for (const row of shown) {
        expect(['샵 전체', '자기 것만'], `${row.label}(${row.href})의 설명`).toContain(
          row.cells[role],
        );
      }
    }
  });

  it('표에는 색이나 표시가 아니라 글자로 적고, 아래에 원장님만 할 수 있는 일이 있다', () => {
    const html = renderToStaticMarkup(createElement(RoleMenusTable));
    for (const text of ['원장님', '매니저', '디자이너', '샵 전체', '자기 것만', '안 보여요']) {
      expect(html).toContain(text);
    }
    expect(ROLE_MENU_TEXTS.ownerOnly).toEqual([
      '업종 바꾸기',
      '초대·내보내기',
      '매니저 주기·빼기',
      '샵 탈퇴',
    ]);
    for (const text of ROLE_MENU_TEXTS.ownerOnly) expect(html).toContain(text);
  });
});

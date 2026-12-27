import { Suspense } from 'react';
import type { Metadata } from 'next';

import { ErrorState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { ensureManagerPage } from '@/server/auth';

import { isServiceTypeOf } from '@/server/policy';

import { OwnerPage } from '../../owner-page';
import { selectDesigners } from '../designers/designer-store';
import { MenuManager } from './menu-manager';
import { getMenuPhotoReader } from './menu-photo-reader';
import { selectMenus, selectShopCategory } from './menu-store';

export const metadata: Metadata = { title: '메뉴·가격표' };

const PAGE_PATH = '/owner/settings/menu';

// 매장 설정 > 메뉴·가격표 (O3, S-106). 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장). PC 기준
export default function MenuPage() {
  return (
    <OwnerPage
      title="메뉴·가격표"
      width="narrow"
      backHref="/owner/settings"
      description="미리 등록해 두면 매물을 올릴 때 메뉴를 고르고 시간·할인율만 정하면 돼요. 메뉴를 고쳐도 이미 올린 매물은 그대로예요."
    >
      <Suspense fallback={<LoadingCards count={3} />}>
        <MenuContent />
      </Suspense>
    </OwnerPage>
  );
}

async function MenuContent() {
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다. 원장님·매니저만 연다(S-415)
  const auth = await ensureManagerPage(PAGE_PATH);
  const db = getDb();
  const [category, menus, designers] = await Promise.all([
    selectShopCategory(db, auth.shopId),
    selectMenus(db, auth.shopId),
    selectDesigners(db, auth.shopId),
  ]);
  if (!category) return <ErrorState description="샵을 찾을 수 없어요" />;
  // 업종을 바꾸면 메뉴를 초기화한다(10/29 결정). 예전 업종의 메뉴는 숨겨 둔 채 목록과 '숨긴 메뉴'에서 뺀다
  return (
    <MenuManager
      shopId={auth.shopId}
      category={category}
      menus={menus.filter((menu) => isServiceTypeOf(category, menu.serviceType))}
      // 숨긴 디자이너는 고를 수 없다(S-414). 사진·소개는 창에 필요 없어서 넘기지 않는다
      designers={designers.flatMap(({ id, name, title, hidden }) =>
        hidden ? [] : [{ id, name, title }],
      )}
      photoReadable={getMenuPhotoReader() !== null}
    />
  );
}

import { Suspense } from 'react';
import type { Metadata } from 'next';

import { ErrorState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { ensureManagerPage } from '@/server/auth';
import { listShopMembers } from '@/server/members';

import { OwnerPage } from '../../owner-page';
import { DesignerAccountSection } from './designer-account-section';
import { linkedAccountNames } from './designer-accounts';
import { DesignerManager } from './designer-manager';
import { selectMenus, selectShopCategory } from '../menu/menu-store';
import { selectDesigners, selectOwnerName, selectShopApproved } from './designer-store';

export const metadata: Metadata = { title: '디자이너' };

const PAGE_PATH = '/owner/settings/designers';

// 매장 설정 > 디자이너 (S-414). 디자이너를 더하고 고치고(이름·직급·소개·사진) 순서를 정한다.
// 숨기기·다시 보이게는 이 화면에서 하고(#922), 새 디자이너를 저장하면 더하기 흐름(서비스 고르기·초대·매물 올리기)으로 이어진다(12/20).
// 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장). PC 기준
export default function DesignersPage() {
  return (
    <OwnerPage
      title="디자이너"
      width="narrow"
      backHref="/owner/settings"
      description="디자이너를 등록해 두면 손님에게 디자이너 사진과 소개를 보여 줄 수 있어요. 1인 샵은 디자이너 없이 써도 돼요."
    >
      <Suspense fallback={<LoadingCards count={2} />}>
        <DesignersContent />
      </Suspense>
    </OwnerPage>
  );
}

async function DesignersContent() {
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다. 원장님·매니저만 연다(S-415)
  const auth = await ensureManagerPage(PAGE_PATH);
  // 초대·연결된 계정과 원장님 프로필은 원장님에게만 보인다(S-415 권한 표). 매니저에게는 읽지도 않는다
  const isOwner = auth.role === 'owner';
  const db = getDb();
  const [designers, approved, members, menus, category, ownerName] = await Promise.all([
    selectDesigners(db, auth.shopId),
    selectShopApproved(db, auth.shopId),
    isOwner ? listShopMembers(auth.shopId) : null,
    selectMenus(db, auth.shopId),
    selectShopCategory(db, auth.shopId),
    isOwner ? selectOwnerName(db, auth.ownerId) : null,
  ]);
  if (!category) return <ErrorState description="샵을 찾을 수 없어요" />;
  return (
    <div className="flex flex-col gap-6">
      <DesignerManager
        shopId={auth.shopId}
        designers={designers}
        linkedAccounts={members?.ok ? linkedAccountNames(members.data) : {}}
        category={category}
        menus={menus}
        ownerName={ownerName}
        canInvite={isOwner}
      />
      {/* 디자이너 계정 초대와 연결된 계정(S-415) */}
      {members?.ok ? (
        <DesignerAccountSection
          shopId={auth.shopId}
          approved={approved}
          designers={designers
            .filter((designer) => !designer.hidden)
            .map((designer) => ({ id: designer.id, name: designer.name }))}
          view={members.data}
        />
      ) : null}
    </div>
  );
}

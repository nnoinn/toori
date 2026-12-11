import { Suspense } from 'react';
import type { Metadata } from 'next';

import { LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { ensureOwnerPage } from '@/server/auth';

import { OwnerPage } from '../../owner-page';
import { DesignerManager } from './designer-manager';
import { selectDesigners } from './designer-store';

export const metadata: Metadata = { title: '디자이너' };

const PAGE_PATH = '/owner/settings/designers';

// 매장 설정 > 디자이너 (S-414). 디자이너를 더하고 고치고(이름·직급·소개·사진) 순서를 정한다.
// 숨기기·다시 보이게와 메뉴의 디자이너 고르기는 뒤따르는 PR(같은 시간 매물 묶음을 디자이너로 바꾸는 마이그레이션 ②와 같이).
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
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const auth = await ensureOwnerPage(PAGE_PATH);
  const designers = await selectDesigners(getDb(), auth.shopId);
  return <DesignerManager shopId={auth.shopId} designers={designers} />;
}

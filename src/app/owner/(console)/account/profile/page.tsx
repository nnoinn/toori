import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { ensureMemberPage } from '@/server/auth';

import { OwnerPage } from '../../owner-page';
import { selectDesignerProfile } from '../../settings/designers/designer-store';
import { MyProfileForm } from './profile-form';
import { isWelcomeStep, MY_PROFILE_PATH, MY_PROFILE_TEXT } from './profile-rules';

export const metadata: Metadata = { title: MY_PROFILE_TEXT.pageTitle };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// 내 디자이너 프로필 (S-415, 12/20 nnoinn, #795). 디자이너에 연결된 계정이 자기 디자이너의 직급·소개를 고친다.
// 초대를 받고 디자이너로 들어가면 바로 이 화면(?welcome=1)으로 온다: 원장님이 적어 둔 값을 채워 두고 [나중에 하기]로 건너뛸 수 있다.
// 디자이너가 아닌 계정(원장님, 매니저만)이 열면 "접근 권한이 없어요"(owner/(console)/not-found.tsx). PC 기준
export default function MyDesignerProfilePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <OwnerPage
      title={MY_PROFILE_TEXT.pageTitle}
      width="narrow"
      description={MY_PROFILE_TEXT.description}
    >
      <Suspense fallback={<LoadingCards count={1} />}>
        <MyProfileContent searchParams={searchParams} />
      </Suspense>
    </OwnerPage>
  );
}

/** 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장) */
async function MyProfileContent({ searchParams }: { searchParams: SearchParams }) {
  const [auth, { welcome }] = await Promise.all([ensureMemberPage(MY_PROFILE_PATH), searchParams]);
  if (auth.designerId === null) notFound();
  const designer = await selectDesignerProfile(getDb(), auth.shopId, auth.designerId);
  // 그사이 원장님이 디자이너를 숨겼으면 연결도 끝나지만(S-415), 끝나기 전 잠깐의 틈도 막는다
  if (!designer) notFound();
  return (
    <MyProfileForm
      welcome={isWelcomeStep(welcome)}
      designer={{
        name: designer.name,
        title: designer.title,
        intro: designer.intro,
        photoPath: designer.photoPath,
      }}
    />
  );
}

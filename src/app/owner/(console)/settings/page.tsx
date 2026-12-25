import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

import { Card } from '@/components/ui/card';
import { LoadingCards } from '@/components/ui/state';
import { ensureManagerPage } from '@/server/auth';

import { OwnerPage } from '../owner-page';
import { settingsSections } from './sections';

export const metadata: Metadata = { title: '매장 설정' };

const PAGE_PATH = '/owner/settings';

// 매장 설정 첫 화면. 샵 정보(O2)·메뉴(O3)·디자이너(S-414)·사진·링크(O6)·사업자 정보·정산 계좌(O7 ②).
// 매니저에게는 매니저가 여는 항목만 보인다(S-415, sections.ts).
// 다른 원장님 화면처럼 로그인·원장님 계정 확인은 <Suspense> 안에서 한다(기술 가이드 2장). PC 기준
export default function OwnerSettingsPage() {
  return (
    <OwnerPage title="매장 설정" width="narrow">
      <Suspense fallback={<LoadingCards count={1} />}>
        <SettingsSections />
      </Suspense>
    </OwnerPage>
  );
}

/** 설정 항목 목록. 원장님 계정이 없으면 목록 대신 가입 화면으로 보낸다 */
async function SettingsSections() {
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const auth = await ensureManagerPage(PAGE_PATH);
  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y">
        {settingsSections(auth.role).map((section) => (
          <li key={section.title}>
            <Link
              href={section.href}
              className="flex items-center gap-3 px-4 py-4 hover:bg-muted/60"
            >
              <SectionText {...section} />
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SectionText({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-semibold">{title}</span>
      <span className="text-sm text-muted-foreground">{description}</span>
    </div>
  );
}

import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';

import {
  DAILY_CHECKS,
  MANUAL_GROUPS,
  WEEKLY_CHECKS,
  type ManualCheck,
  type ManualScreen,
  type ManualSection,
} from './manual';
import { ManualPicture } from './manual-picture';
import { PICTURE_WIDTH, WHOLE_PICTURE_WIDTH } from './pictures';

export const metadata: Metadata = { title: '이용 매뉴얼' };

// 운영자 이용 매뉴얼 (A-114, 3단계 3-B). 주소: /admin/manual. 왼쪽 메뉴 맨 아래에서 연다. PC 기준
// 날마다·정산 전에 볼 것과, 화면마다 언제·어떻게 쓰는지와 조심할 것을 보여 준다. 내용은 manual.ts 하나에만 둔다.
// 사진은 GitHub 검사가 찍어 올린 것을 보여 준다(pictures.ts). DB를 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인)
export default function AdminManualPage() {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">이용 매뉴얼</h1>
        <p className="text-sm text-muted-foreground">
          운영자 화면마다 언제 쓰고 어떻게 쓰는지 모았어요. 목차에서 찾는 일을 눌러 주세요. 사진은
          화면이 바뀌면 저절로 새로 찍혀요.
        </p>
      </div>
      <Suspense fallback={<ManualSkeleton />}>
        <Manual />
      </Suspense>
    </main>
  );
}

async function Manual() {
  await ensureAdminPage();
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_11rem]">
      <ManualToc />
      <div className="flex min-w-0 flex-col gap-8">
        <div className="grid gap-4 md:grid-cols-2">
          <CheckCard title="날마다 볼 것" checks={DAILY_CHECKS} />
          <CheckCard
            title="수요일까지 끝낼 것"
            description="목요일 새벽에 정산서가 만들어져요."
            checks={WEEKLY_CHECKS}
          />
        </div>
        {MANUAL_GROUPS.map((group) => (
          <section key={group.title} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">{group.title}</h2>
            {group.sections.map((section) => (
              <ManualCard key={section.id} section={section} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * 목차. 넓은 화면에서는 오른쪽에 붙어서 따라오고, 좁으면 맨 위에 둔다.
 * <a href="#칸">으로 두면 누를 때마다 Next.js가 모르는 방문 기록이 쌓여서, 다른 화면에 다녀올 때 [뒤로] 한 번으로 돌아오지 못한다(#1161)
 */
function ManualToc() {
  return (
    <nav
      aria-label="목차"
      className="flex flex-col gap-3 text-sm lg:sticky lg:top-6 lg:order-last lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto"
    >
      {MANUAL_GROUPS.map((group) => (
        <div key={group.title} className="flex flex-col gap-1">
          <p className="font-medium">{group.title}</p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 lg:flex-col">
            {group.sections.map((section) => (
              <li key={section.id}>
                <Link
                  href={`#${section.id}`}
                  replace
                  prefetch={false}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {section.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function CheckCard({
  title,
  description,
  checks,
}: {
  title: string;
  description?: string;
  checks: readonly ManualCheck[];
}) {
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <h2 className="font-semibold">{title}</h2>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
        {checks.map((check) => (
          <li key={check.text}>
            <Link href={check.href} className="hover:underline">
              {check.text}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ManualCard({ section }: { section: ManualSection }) {
  return (
    <article
      id={section.id}
      className="flex scroll-mt-6 flex-col gap-3 rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold">{section.title}</h3>
          <p className="text-muted-foreground">{section.when}</p>
        </div>
        {section.href ? (
          <Link
            href={section.href}
            aria-label={`${section.title} 화면 열기`}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0')}
          >
            화면 열기
          </Link>
        ) : null}
      </div>
      {section.screens.map((screen) => (
        <ScreenGuide key={screen.shot} title={section.title} screen={screen} />
      ))}
      {section.how ? <TextList items={section.how} /> : null}
      {section.careful ? (
        <div className="flex flex-col gap-1 rounded-lg bg-muted p-3">
          <p className="font-medium">조심할 것</p>
          <TextList items={section.careful} />
        </div>
      ) : null}
    </article>
  );
}

/** 사진 한 장과 순서. 사진의 번호와 글의 번호가 같다 */
function ScreenGuide({ title, screen }: { title: string; screen: ManualScreen }) {
  return (
    <figure className="flex flex-col gap-3">
      <ManualPicture
        shot={screen.shot}
        alt={`${title} 화면. 번호는 아래 순서와 같아요`}
        width={screen.whole ? WHOLE_PICTURE_WIDTH : PICTURE_WIDTH}
        height={screen.height}
      />
      <figcaption>
        <ol className="flex flex-col gap-1.5">
          {screen.steps.map((step, index) => (
            <li key={step.text} className="flex gap-2">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive text-xs font-semibold text-white">
                {index + 1}
              </span>
              {step.text}
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  );
}

function TextList({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function ManualSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

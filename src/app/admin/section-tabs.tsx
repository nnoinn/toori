import Link from 'next/link';

import { cn } from '@/lib/utils';

export type SectionTab<K extends string> = {
  key: K;
  href: string;
  label: string;
  /** 탭 이름 옆에 적는 처리할 수. 안 주면 수가 없는 탭이고, null이면 아직 읽는 중이다 */
  count?: number | null;
};

/** 메뉴 하나에 모은 운영자 화면들을 오가는 위쪽 탭(#1075). 화면마다 주소는 따로 둔다 */
export function SectionTabs<K extends string>({
  label,
  active,
  tabs,
}: {
  /** 화면 읽기 프로그램이 읽는 이름. 보통 메뉴 이름과 같다 */
  label: string;
  active: K;
  tabs: readonly SectionTab<K>[];
}) {
  return (
    <nav aria-label={label} className="flex border-b">
      {tabs.map(({ key, href, label: name, count }) => (
        <Link
          key={key}
          href={href}
          aria-current={key === active ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap',
            key === active
              ? 'border-primary font-semibold'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {name}
          {count === undefined ? null : (
            <>
              {' '}
              {/* 수를 읽는 동안에도 자리를 비워 둬서 탭이 밀리지 않게 한다 */}
              <span className={cn(count === null && 'invisible', count && 'text-destructive')}>
                {(count ?? 0).toLocaleString('ko-KR')}
              </span>
            </>
          )}
        </Link>
      ))}
    </nav>
  );
}

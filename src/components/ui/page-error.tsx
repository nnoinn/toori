'use client';

import Link from 'next/link';
import { useTransition } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/state';

type PageErrorProps = {
  /** error.tsx가 받는 retry. 서버에서 다시 읽어 온다(reset은 다시 읽지 않아서 같은 오류를 다시 그린다) */
  retry: () => void;
  description?: string;
  /** 다시 해도 안 될 때 갈 곳 */
  links: readonly { href: string; label: string }[];
  className?: string;
};

/**
 * 화면을 불러오다가 오류가 났을 때 error.tsx들이 같이 쓰는 내용(3-1, 12/24).
 * 메뉴 안에서 쓰면 메뉴는 그대로 두고 내용 자리에만 보인다. 모양은 4단계 디자인 통일에서 맞춘다
 */
export function PageError({
  retry,
  description = '인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.',
  links,
  className,
}: PageErrorProps) {
  const [pending, startTransition] = useTransition();
  return (
    <ErrorState
      className={className}
      titleAs="h1"
      title="화면을 불러오지 못했어요"
      description={description}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            type="button"
            className="max-md:h-10"
            disabled={pending}
            onClick={() => startTransition(() => retry())}
          >
            {pending ? '다시 불러오는 중' : '다시 시도'}
          </Button>
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={buttonVariants({ variant: 'outline', className: 'max-md:h-10' })}
            >
              {link.label}
            </Link>
          ))}
        </div>
      }
    />
  );
}

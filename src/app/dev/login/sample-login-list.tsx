'use client';

import { useEffect, useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

import { signInWithSampleAccount } from './actions';

const LOGIN_FAILED_MESSAGE = '로그인하지 못했어요. 새로고침하고 다시 시도해 주세요';

type SampleRow = {
  key: string;
  title: string;
  note: string | null;
  /** 개발 DB에서 읽은 지금 상태. 예: '샘플 헤어 본오 · 디자이너 · 지수' */
  state: string | null;
  /** 개발 DB에 있는 계정인지 */
  available: boolean;
  /** 지금 이 브라우저에서 로그인한 계정인지 */
  current: boolean;
};

type SampleLoginListProps = {
  /** 로그인하고 갈 화면(주소의 next). 고른 계정이 들어갈 수 없는 화면이면 그 계정의 첫 화면으로 간다 */
  next: string | null;
  groups: { title: string; accounts: SampleRow[] }[];
};

/** 샘플 계정 목록. [로그인]을 누르면 바로 그 계정으로 들어간다 */
export function SampleLoginList({ next, groups }: SampleLoginListProps) {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // 뒤로 가기로 돌아오면 브라우저가 이 화면을 그대로 되살려서 버튼이 "이동 중…"으로 멈춰 있다. 다시 누를 수 있게 푼다
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPendingKey(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  function signIn(key: string) {
    setMessage(null);
    setPendingKey(key);
    startTransition(async () => {
      try {
        const result = await signInWithSampleAccount({ key, next });
        if (result.ok) {
          // 화면을 새로 연다. 앞 계정으로 받아 둔 화면이 남지 않게(로그아웃과 같은 방법)
          window.location.assign(result.data.to);
          return;
        }
        setMessage(result.error.message);
      } catch (error) {
        unstable_rethrow(error);
        setMessage(LOGIN_FAILED_MESSAGE);
      }
      setPendingKey(null);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {next ? (
        <p className="text-sm">
          로그인하면 <span className="font-semibold break-all">{next}</span> 화면으로 가요.
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title} className="flex flex-col gap-2">
          <h2 className="font-semibold">{group.title}</h2>
          <Card size="sm" className="py-0">
            <CardContent className="px-0">
              <ul>
                {group.accounts.map((account) => (
                  <li
                    key={account.key}
                    className="flex items-center gap-4 border-b px-4 py-3 last:border-0"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{account.title}</span>
                        <span className="text-xs text-muted-foreground">{account.key}</span>
                        {account.current ? <Badge variant="soft">로그인 중</Badge> : null}
                      </p>
                      {account.state ? <p className="text-sm">{account.state}</p> : null}
                      {account.note ? (
                        <p className="text-sm text-muted-foreground">{account.note}</p>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`${account.title}(${account.key})로 로그인`}
                      disabled={pendingKey !== null || !account.available}
                      onClick={() => signIn(account.key)}
                    >
                      {pendingKey === account.key ? '이동 중…' : '로그인'}
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      ))}
    </div>
  );
}

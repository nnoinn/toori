import { Card, CardContent } from '@/components/ui/card';

import { noShowCaption, type StartedStats } from './stats';

const FAILED = '불러오지 못했어요';

/** 노쇼 수·노쇼율과 신규·재방문 손님 수 (S-504, #641). 서비스 시작 시각 기준이라 위 카드와 따로 둔다 */
export function StartedCard({ stats }: { stats: StartedStats }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <dl className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">노쇼</dt>
            <dd className="text-2xl font-bold tabular-nums">
              {stats ? `${comma(stats.visits.noShow)}건` : '-'}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {stats ? noShowCaption(stats.visits) : FAILED}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-muted-foreground">손님</dt>
            <dd className="text-2xl font-bold tabular-nums">
              {stats ? (
                <>
                  <span className="whitespace-nowrap">신규 {comma(stats.customers.new)}명</span> ·{' '}
                  <span className="whitespace-nowrap">
                    재방문 {comma(stats.customers.returning)}명
                  </span>
                </>
              ) : (
                '-'
              )}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {stats ? '이 달 전에 이용한 적이 있으면 재방문이에요' : FAILED}
            </dd>
          </div>
        </dl>
        <p className="border-t pt-3 text-xs text-muted-foreground">
          서비스를 시작한 날로 세요. 위 카드는 방문 처리나 취소를 한 날로 세서 달이 바뀔 때 조금
          다를 수 있어요.
        </p>
      </CardContent>
    </Card>
  );
}

const comma = (count: number) => count.toLocaleString('ko-KR');

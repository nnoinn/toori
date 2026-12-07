// 원장님 월별 통계(S-504)의 '할인율별 예약' 카드. 몇 % 할인에서 예약이 많이 나오는지 본다(11/29, #641).
// 줄마다 예약 수·비율(막대와 "12건 중 42%")·정산액이고, 계산과 정한 것은 stats.ts의 buildDiscountRows.
// 판매율은 원장님에게 보여 주지 않는다(11/29 nnoinn). PC 기준

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

import { wonOrUnknown } from '../settlements/settlement-format';
import { discountShare, discountShareText, type DiscountRow } from './stats';

export function DiscountCard({ rows }: { rows: readonly DiscountRow[] | null }) {
  const total = rows ? rows.reduce((sum, row) => sum + row.count, 0) : 0;
  return (
    <Card data-discount-card>
      <CardHeader>
        <CardTitle>할인율별 예약</CardTitle>
        <CardDescription>
          위 &apos;추가 수입&apos;과 같은 거래를 예약한 매물의 할인율로 나눴어요. 시간대 매물은
          손님이 고른 서비스의 할인율로 세요.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows === null ? (
          <p className="text-sm text-muted-foreground">정산 내역을 불러오지 못했어요.</p>
        ) : total === 0 ? (
          <p className="text-sm text-muted-foreground">이 달에는 아직 거래가 없어요.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">
                  할인율
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  예약
                </th>
                <th scope="col" className="w-1/2 py-2 pr-4 font-medium">
                  비율
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  정산액
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.rate} className="border-b last:border-b-0">
                  <th scope="row" className="py-2 pr-4 text-left font-medium">
                    {row.rate}% 할인
                  </th>
                  <td className="py-2 pr-4 text-right tabular-nums">{row.count}건</td>
                  <td className="py-2 pr-4">
                    <div className="flex items-center gap-3">
                      <div aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${discountShare(row.count, total)}%` }}
                        />
                      </div>
                      <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">
                        {discountShareText(row.count, total)}
                      </span>
                    </div>
                  </td>
                  <td className="py-2 text-right tabular-nums">{wonOrUnknown(row.payoutAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

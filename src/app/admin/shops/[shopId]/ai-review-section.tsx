// 운영자 입점 심사 상세의 'AI 확인' 칸(A-115, #660 11/29 nnoinn '걸린 이유').
// 결과와 모델·시각, 걸린 이유를 항목마다 한 줄, AI가 읽은 값과 원장님이 적은 값을 나란히 보여 준다.
// 국세청 결과와 등록증 열기는 같은 화면의 '사업자 정보' 칸에 있다.

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatKst } from '@/lib/time';

import { AiReviewBadge } from '../ai-review-badge';
import { type AppliedForCompare, aiCompareRows, aiIssueText } from '../ai-review-format';
import type { ShopAiReview } from '../ai-review-queries';
import { TableBox } from '../../table-box';

const CELL = 'px-3 py-2 text-left align-top';

export function AiReviewSection({
  review,
  applied,
}: {
  review: ShopAiReview | null;
  applied: AppliedForCompare;
}) {
  return (
    <Card id="ai-review" className="scroll-mt-4">
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle>AI 확인</CardTitle>
          <AiReviewBadge result={review?.result ?? null} />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {review === null ? (
          <p className="text-muted-foreground">
            이 신청은 AI가 확인하지 않았어요. 등록증과 국세청 결과를 보고 직접 심사해 주세요.
          </p>
        ) : (
          <>
            <p className="text-muted-foreground">
              {formatKst(review.checkedAt)} 확인
              {review.model ? ` · ${review.model}` : ' · AI를 부르지 않음'}
            </p>
            {review.issues.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {review.issues.map((issue, index) => (
                  // 같은 코드가 두 번 나오지 않지만, 순서가 뜻이 있어서 차례를 키에 넣는다
                  <li key={`${issue.code}-${index}`}>{aiIssueText(issue)}</li>
                ))}
              </ul>
            ) : (
              <p>걸린 이유가 없어서 AI가 자동으로 승인했어요.</p>
            )}
            {review.readValues ? (
              <TableBox plain className="rounded-lg ring-1 ring-foreground/10">
                <table className="w-full min-w-[32rem]">
                  <thead className="text-muted-foreground">
                    <tr className="border-b">
                      <th className={CELL}>항목</th>
                      <th className={CELL}>원장님이 적은 값</th>
                      <th className={CELL}>AI가 등록증에서 읽은 값</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiCompareRows(applied, review.readValues).map((row) => (
                      <tr key={row.label} className="border-b last:border-0">
                        <th scope="row" className={`${CELL} font-normal text-muted-foreground`}>
                          {row.label}
                        </th>
                        <td className={`${CELL} break-all`}>{row.applied}</td>
                        <td className={`${CELL} break-all`}>{row.read}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            ) : (
              <p className="text-muted-foreground">
                {review.erasedAt
                  ? '원장님이 탈퇴해서 AI가 읽은 값을 지웠어요(걸린 이유는 항목만 남아요).'
                  : 'AI가 읽은 값이 없어요.'}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

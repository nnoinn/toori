// 원장님 상세의 '수수료 등급' 카드 (A-118, #1204): 지금 등급과 혜택, [등급 바꾸기], 지난 기록.
// 샵의 등급이라 샵 주인(원장님)의 상세에만 둔다. 매니저·디자이너 상세에는 등급 이름만 보인다.

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { kstDateKey } from '@/lib/time';
import { lastDayKey } from '@/server/fee-grades/last-day';
import { FEE_GRADE_LABELS } from '@/server/policy';

import { DetailFields } from '../../detail-fields';
import { FeeGradeChangeAction } from './fee-grade-change';
import {
  BY_SYSTEM,
  FEE_GRADE_BENEFITS,
  gradeText,
  liveRecord,
  periodText,
} from './fee-grade-format';
import type { FeeGradeRecord } from './fee-grade-queries';

const HEADS = ['등급', '기간', '준 사유', '끝낸 사유'];

export function FeeGradeCard({
  shop,
  records,
  now,
}: {
  shop: { id: string; name: string; withdrawn: boolean };
  records: FeeGradeRecord[];
  now: Date;
}) {
  const live = liveRecord(records, now);
  const grade = live?.grade ?? 'standard';
  const lastDay = live?.endsAt ? lastDayKey(live.endsAt) : null;
  return (
    <Card>
      <CardHeader className="flex items-center justify-between gap-2">
        <CardTitle>수수료 등급</CardTitle>
        {/* 탈퇴한 샵은 되살린 뒤에 바꾼다 */}
        {shop.withdrawn ? null : (
          <FeeGradeChangeAction
            shopId={shop.id}
            shopName={shop.name}
            current={{ recordId: live?.id ?? null, grade, lastDay }}
            today={kstDateKey(now)}
          />
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DetailFields
          rows={[
            [
              '지금 등급',
              <span key="grade" className="font-medium">
                {gradeText(grade, lastDay)}
              </span>,
            ],
            ['혜택', FEE_GRADE_BENEFITS[grade]],
          ]}
        />
        {records.length > 0 ? <GradeRecords records={records} /> : null}
      </CardContent>
    </Card>
  );
}

function GradeRecords({ records }: { records: FeeGradeRecord[] }) {
  return (
    <div className="relative overflow-x-auto">
      <table aria-label="수수료 등급 기록" className="w-full min-w-[40rem] text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            {HEADS.map((head) => (
              <th key={head} className="px-2 py-2 font-medium">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr key={record.id} className="border-b align-top last:border-0">
              <td className="px-2 py-2 font-medium whitespace-nowrap">
                {FEE_GRADE_LABELS[record.grade]}
              </td>
              <td className="px-2 py-2 whitespace-nowrap">{periodText(record)}</td>
              <td className="px-2 py-2">
                <Reason text={record.reason} by={record.givenBy} />
              </td>
              <td className="px-2 py-2">
                {record.revokedAt ? (
                  <Reason text={record.revokeReason} by={record.revokedBy} />
                ) : (
                  '-'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 사유와 그 아래 누가. 저절로 한 것은 사유가 없을 수 있다 */
function Reason({ text, by }: { text: string | null; by: string | null }) {
  return (
    <>
      {text ? <span className="block break-words">{text}</span> : null}
      <span className="block text-xs text-muted-foreground">{by ?? BY_SYSTEM}</span>
    </>
  );
}

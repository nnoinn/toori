'use client';

// 부분 마감 화면 (S-210). ① 날짜 → 디자이너 → 시간 → ② 확인(미리보기) → 결과. PC 기준.
// - 날짜는 매물 등록 달력, 시간은 시간대 매물 시간표를 그대로 쓰고 고른 칸만 붉은 계열로 칠한다(tone="close").
//   지금 올린 매물이 있는 시간은 시간표에 표시하지 않는다(12/2 정민석). 걸리는 매물은 ② 확인에서 보여 준다
// - 디자이너는 날짜 다음, 시간표 앞에서 고른다(#707 12/2). 매물 등록과 같은 펼치는 이름 목록(designer-filter-menu.tsx)이고
//   기본은 전체다. 메뉴에 디자이너 이름이 있는 샵만 보인다. 이름 앞뒤에 '디자이너'를 붙이지 않는다(#694 12/2)
// - ② 확인은 서버 미리보기(previewPartialClose)다. 마감할 것이 없으면 [마감하기]를 잠근다
// - 되돌리기는 없다(🟡 #707). 저장은 아직 가짜 결과라 결과 카드에 그 사실을 적는다(partial-close-switch.ts)

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { BusinessHours } from '@/db/schema/shops';
import { kstDateKey } from '@/lib/time';
import { ADVANCE_LISTING_DAYS } from '@/server/policy';

import { keptSlotsNotice } from '../../dashboard/dashboard';
import { SlotDateCalendar } from '../slot-date-calendar';
import { DesignerFilter } from '../designer-filter-menu';
import { groupByKstDate, startCandidates, type TimeRange } from '../slot-time';
import { dayCells, rangeLabel, rangesSummary, selectedRanges } from '../window/window-cells';
import { WindowTimetable } from '../window/window-timetable';
import { type PartialCloseResult, partialClose, previewPartialClose } from './actions';
import {
  hasPartialCloseWork,
  type KeptListing,
  type PartialCloseInput,
  type PartialClosePlan,
} from './partial-close';

type Step =
  | { kind: 'choose' }
  | { kind: 'confirm'; plan: PartialClosePlan; input: PartialCloseInput }
  | { kind: 'done'; result: PartialCloseResult };

export function PartialCloseForm({
  shopId,
  nowIso,
  businessHours,
  designerNames,
}: {
  shopId: string;
  nowIso: string;
  businessHours: BusinessHours;
  /** 메뉴에 적은 디자이너 이름. 없으면 디자이너 목록을 그리지 않는다(전체) */
  designerNames: string[];
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const days = useMemo(() => groupByKstDate(startCandidates(now)), [now]);
  const [dateKey, setDateKey] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [designers, setDesigners] = useState<string[]>([]);
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const cells = useMemo(
    () => (dateKey ? dayCells(dateKey, businessHours, now, []) : []),
    [dateKey, businessHours, now],
  );
  const ranges = useMemo(() => selectedRanges(cells, selected), [cells, selected]);
  const summary = rangesSummary(ranges, dateKey);

  function chooseDate(key: string) {
    setDateKey(key);
    setSelected(new Set());
    setMessage(null);
  }

  function check() {
    const input: PartialCloseInput = {
      ranges: ranges.map((range) => ({
        startAt: range.start.toISOString(),
        endAt: range.end.toISOString(),
      })),
      designers,
    };
    setMessage(null);
    startTransition(async () => {
      const preview = await previewPartialClose(shopId, input);
      if (!preview.ok) {
        setMessage(preview.error.message);
        return;
      }
      setStep({ kind: 'confirm', plan: preview.data, input });
    });
  }

  function submit(input: PartialCloseInput) {
    setMessage(null);
    startTransition(async () => {
      const result = await partialClose(shopId, input);
      if (!result.ok) {
        setMessage(result.error.message);
        return;
      }
      setStep({ kind: 'done', result: result.data });
    });
  }

  function restart() {
    setSelected(new Set());
    setStep({ kind: 'choose' });
    setMessage(null);
  }

  if (step.kind === 'done') {
    return <PartialCloseDone result={step.result} onRestart={restart} />;
  }

  if (step.kind === 'confirm') {
    return (
      <PartialCloseConfirm
        plan={step.plan}
        dateKey={dateKey}
        summary={summary}
        designers={designers}
        pending={pending}
        message={message}
        onBack={() => {
          setStep({ kind: 'choose' });
          setMessage(null);
        }}
        onSubmit={() => submit(step.input)}
      />
    );
  }

  const noOpenCell = cells.length > 0 && cells.every((cell) => cell.lock !== null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>① 언제를 마감할까요?</CardTitle>
        <p className="text-sm text-muted-foreground">
          다른 곳에서 예약이 들어온 시간을 고르면, 그 시간에 걸친 판매 전 매물을 한 번에 내려요.
          시간대 매물은 고른 시간만 막고 나머지 시간은 그대로 팔아요. 지금부터{' '}
          {ADVANCE_LISTING_DAYS}일 안을 고를 수 있어요.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SlotDateCalendar
          todayKey={kstDateKey(now)}
          days={days}
          selectedKey={dateKey || null}
          businessHours={businessHours}
          onChoose={chooseDate}
        />
        {dateKey && designerNames.length > 0 ? (
          <section aria-label="디자이너" className="flex flex-col gap-2 border-t pt-4">
            <DesignerFilter
              names={designerNames}
              picked={designers}
              onChange={setDesigners}
              note="디자이너 이름이 빈 매물은 늘 같이 마감돼요."
            />
            <p className="text-xs text-muted-foreground">
              목록에서 고른 디자이너의 매물만 마감해요(기본은 전체). 디자이너 이름이 빈 매물은 누가
              할지 몰라서 어느 디자이너를 골라도 같이 마감돼요.
            </p>
          </section>
        ) : null}
        {dateKey ? (
          <section aria-label="마감할 시간" className="flex flex-col gap-3 border-t pt-4">
            {noOpenCell ? (
              <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
                이 날은 마감할 수 있는 시간이 없어요. 다른 날을 골라 주세요.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-4 rounded-lg bg-muted p-3 text-sm">
                  <p aria-live="polite">
                    {summary ? (
                      <>
                        마감할 시간: <strong>{summary}</strong>
                      </>
                    ) : (
                      '아직 고른 시간이 없어요'
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!summary}
                    onClick={() => setSelected(new Set())}
                  >
                    모두 지우기
                  </Button>
                </div>
                <p className="text-sm font-medium">드래그해서 마감할 시간을 골라 주세요</p>
                <WindowTimetable
                  dateKey={dateKey}
                  cells={cells}
                  selected={selected}
                  onChange={setSelected}
                  tone="close"
                />
                <p className="text-xs text-muted-foreground">
                  여러 번 끌어서 떨어진 시간도 같이 고를 수 있어요. 켜진 칸을 끌면 꺼져요. 키보드는
                  화살표로 옮기고 Space로 켜고 꺼요(Shift를 누르면 범위).
                </p>
              </>
            )}
          </section>
        ) : null}
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button type="button" size="lg" disabled={!summary || pending} onClick={check}>
            {pending ? '확인하는 중…' : '다음'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** ② 확인: 무엇을 마감하고 막고 남길지(서버 미리보기) */
function PartialCloseConfirm({
  plan,
  dateKey,
  summary,
  designers,
  pending,
  message,
  onBack,
  onSubmit,
}: {
  plan: PartialClosePlan;
  dateKey: string;
  summary: string | null;
  designers: readonly string[];
  pending: boolean;
  message: string | null;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const work = hasPartialCloseWork(plan);
  const label = (range: TimeRange) => rangeLabel(range, dateKey);
  const designerLabel = (names: readonly (string | null)[]) =>
    names.includes(null) ? '모든 디자이너' : names.join(', ');

  return (
    <Card>
      <CardHeader>
        <CardTitle>② 이렇게 마감할까요?</CardTitle>
        <p className="text-sm text-muted-foreground">
          {summary} · {designers.length === 0 ? '모든 디자이너' : designers.join(', ')}. 마감한
          뒤에는 되돌릴 수 없어요.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {plan.closeSlots.length > 0 ? (
          <PlanSection title={`마감할 한 시술 매물 ${plan.closeSlots.length}개`}>
            {plan.closeSlots.map((slot) => (
              <li key={slot.id}>
                {label(slot)} {slot.menuName}
                {slot.designerName ? ` · ${slot.designerName}` : null}
              </li>
            ))}
          </PlanSection>
        ) : null}
        {plan.closeWindows.length > 0 ? (
          <PlanSection title={`마감할 시간대 매물 ${plan.closeWindows.length}개`}>
            {plan.closeWindows.map((window) => (
              <li key={window.id}>
                {label(window)} 시간대 전체 · {window.menus.map((menu) => menu.menuName).join(', ')}
              </li>
            ))}
          </PlanSection>
        ) : null}
        {plan.blockWindows.length > 0 ? (
          <PlanSection title={`고른 시간만 막을 시간대 매물 ${plan.blockWindows.length}개`}>
            {plan.blockWindows.map((block) => (
              <li key={block.windowId}>
                {label(block)} 시간대에서 {block.ranges.map(label).join(', ')} 막기 ·{' '}
                {designerLabel(block.designers)} (
                {block.menus.map((menu) => menu.menuName).join(', ')}
                ). 나머지 시간은 그대로 팔아요.
              </li>
            ))}
          </PlanSection>
        ) : null}
        <KeptNotices reserved={plan.keptReserved} holding={plan.keptHolding} dateKey={dateKey} />
        {!work ? (
          <p className="rounded-lg bg-muted p-3 text-muted-foreground">
            고른 시간에 마감할 매물이 없어요. 시간이나 디자이너를 다시 골라 주세요.
          </p>
        ) : null}
        {message ? (
          <p role="alert" className="text-destructive">
            {message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onBack}>
            다시 고르기
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="lg"
            disabled={!work || pending}
            onClick={onSubmit}
          >
            {pending ? '마감하는 중…' : '마감하기'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** 결과: 마감한 수와 남긴 것 */
function PartialCloseDone({
  result,
  onRestart,
}: {
  result: PartialCloseResult;
  onRestart: () => void;
}) {
  const parts = [
    result.closedSlots > 0 ? `한 시술 매물 ${result.closedSlots}개` : null,
    result.closedWindows > 0 ? `시간대 매물 ${result.closedWindows}개` : null,
  ].filter((part) => part !== null);
  const sentences = [
    parts.length > 0 ? `${parts.join(', ')}를 마감했어요.` : null,
    result.blockedWindows > 0
      ? `시간대 매물 ${result.blockedWindows}개는 고른 시간만 막았어요.`
      : null,
    '손님 화면에서 그 시간이 바로 사라져요.',
  ].filter((sentence) => sentence !== null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>마감했어요</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p role="status">{sentences.join(' ')}</p>
        <KeptNotices reserved={result.keptReserved} holding={result.keptHolding} />
        <p className="rounded-lg bg-warning/20 p-3 text-xs text-warning-foreground">
          로컬 시험 화면이에요. 지금은 실제로 마감하지 않았어요(진짜 저장은 다음 PR, #707).
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="lg" onClick={onRestart}>
            다른 시간 마감하기
          </Button>
          <Button asChild size="lg">
            <Link href="/owner">대시보드로</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function PlanSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="font-semibold">{title}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5">{children}</ul>
    </section>
  );
}

/** 남기는 것: 예약된 매물, 손님이 결제 중인 칸(시간대 마감과 같은 안내, #385) */
function KeptNotices({
  reserved,
  holding,
  dateKey,
}: {
  reserved: readonly KeptListing[];
  holding: readonly KeptListing[];
  dateKey?: string;
}) {
  const holdingNotice = keptSlotsNotice(
    holding.map((slot) => ({
      startAt: new Date(slot.start).toISOString(),
      endAt: new Date(slot.end).toISOString(),
      menuName: slot.menuName,
    })),
  );
  if (reserved.length === 0 && !holdingNotice) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-muted p-3">
      {reserved.length > 0 ? (
        <p>
          예약된 매물이 있어요. 예약된 매물은 마감하지 않아요:{' '}
          {reserved
            .map(
              (slot) =>
                `${rangeLabel({ start: new Date(slot.start), end: new Date(slot.end) }, dateKey)} ${slot.menuName}`,
            )
            .join(', ')}
        </p>
      ) : null}
      {holdingNotice ? <p>{holdingNotice}</p> : null}
    </div>
  );
}

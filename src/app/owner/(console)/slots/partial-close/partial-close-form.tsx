'use client';

// 부분 마감 화면 (S-210). ① 날짜 → 디자이너 → 시간 → ② 확인(미리보기) → 결과. PC 기준.
// - 날짜는 매물 등록 달력, 시간은 시간대 매물 시간표를 그대로 쓰고 고른 칸만 톤을 낮춘 붉은 계열로 칠한다(tone="close", 12/6 nnoinn).
//   지금 올린 매물이 있는 시간은 시간표에 표시하지 않는다(12/2 정민석). 걸리는 매물은 ② 확인에서 보여 준다
// - 디자이너는 날짜 다음, 시간표 앞에서 고른다(#707 12/2). 매물 등록과 같은 펼치는 이름 목록(designer-filter-menu.tsx)이고
//   기본은 전체고 한 명은 늘 골라 둔다(매물 등록과 다르다). 메뉴에 디자이너 이름이 있는 샵만 보인다. 이름 앞뒤에 '디자이너'를 붙이지 않는다(#694 12/2)
// - ② 확인은 서버 미리보기(previewPartialClose)다. 마감할 것이 없으면 [마감하기]를 잠근다
// - 되돌리기는 없다(🟡 #707). [마감하기]를 누르면 바로 저장한다(partialClose)
// - 예약됨·결제 중이라 남는 매물은 확인 단계와 마감을 마친 화면에서 투리 색 묶음으로 따로 보여 준다(KeptListings, 12/4 nnoinn)

import { useMemo, useState, useTransition } from 'react';
import { Info } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { BusinessHours } from '@/db/schema/shops';
import { kstDateKey } from '@/lib/time';
import { ADVANCE_LISTING_DAYS } from '@/server/policy';

import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { SlotDateCalendar } from '../slot-date-calendar';
import { type DesignerPick, pickedDesignerIds } from '../designer-filter';
import { DesignerFilter } from '../designer-filter-menu';
import { groupByKstDate, startCandidates, type TimeRange } from '../slot-time';
import {
  CHOSEN_OUTSIDE_HOURS_MESSAGE,
  chosenOutsideHours,
  dayCells,
  rangeLabel,
  rangesSummary,
  selectedRanges,
} from '../window/window-cells';
import { WindowTimetable } from '../window/window-timetable';
import { type PartialCloseResult, partialClose, previewPartialClose } from './actions';
import {
  closedAsPlanned,
  type ClosedListings,
  closedUnlikeConfirmed,
  hasPartialCloseWork,
  type KeptListing,
  type PartialCloseInput,
  type PartialClosePlan,
  type PickedDesigner,
  plannedResult,
} from './partial-close';

/** 화면을 떠난 사이 고른 디자이너가 목록에서 없어졌을 때([다음]) */
const PICK_DESIGNER_AGAIN =
  '고른 디자이너의 이름이 바뀌었거나 숨겨졌어요. 디자이너를 다시 골라 주세요';

type ConfirmStep = {
  kind: 'confirm';
  plan: PartialClosePlan;
  input: PartialCloseInput;
  /** 앞에서 [마감하기]의 답을 받지 못했다. 이미 마감됐을 수도 있다(ERR-05) */
  replyLost: boolean;
};

/** 마감을 마친 화면. changed는 확인 화면과 다르게 마감한 매물(SLOT-24) */
type DoneStep = { kind: 'done'; result: PartialCloseResult; changed: ClosedListings };
type Step = { kind: 'choose' } | ConfirmStep | DoneStep;

export function PartialCloseForm({
  shopId,
  nowIso,
  businessHours,
  designers,
  ownOnly,
}: {
  shopId: string;
  nowIso: string;
  businessHours: BusinessHours;
  /** 메뉴의 디자이너. 없으면 디자이너 목록을 그리지 않는다(전체) */
  designers: PickedDesigner[];
  /** 디자이너 계정인지(S-415). 자기 것만 마감해서 디자이너를 고르는 칸이 없다. 서버도 무엇을 보냈든 자기 것만 마감한다 */
  ownOnly: boolean;
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const days = useMemo(() => groupByKstDate(startCandidates(now)), [now]);
  const [dateKey, setDateKey] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  // 고르는 목록은 이름으로 보여 주고, 서버에는 그 이름의 디자이너 id를 보낸다(S-414)
  const designerNames = [...new Set(designers.map((designer) => designer.name))];
  const [chosenNames, setPickedNames] = useState<DesignerPick>(null);
  // 디자이너 목록이 없는 샵(모두 숨긴 뒤 포함)은 고를 수 없으므로 전체로 본다
  const pickedNames = designerNames.length > 0 ? chosenNames : null;
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const cells = useMemo(
    () => (dateKey ? dayCells(dateKey, businessHours, now, []) : []),
    [dateKey, businessHours, now],
  );
  // 고른 시간이 영업시간 밖이 됐으면(시간을 고른 채 샵 정보에서 영업시간을 바꾸고 돌아온 때) 남은 시간만 올리거나 마감하지
  // 않게 모두 비우고 다시 고르게 한다(#1034 원-5)
  if (step.kind === 'choose' && chosenOutsideHours(cells, selected)) {
    setSelected(new Set());
    setMessage(CHOSEN_OUTSIDE_HOURS_MESSAGE);
  }
  const ranges = useMemo(() => selectedRanges(cells, selected), [cells, selected]);
  const summary = rangesSummary(ranges, dateKey);

  function chooseDate(key: string) {
    setDateKey(key);
    setSelected(new Set());
    setMessage(null);
  }

  function check() {
    // 서버는 빈 목록을 '모든 디자이너'로 받는다. 목록에서 한 명은 늘 골라져 있지만(keepOne), 화면을 떠난 사이
    // 고른 디자이너의 이름을 바꾸거나 숨기면 목록에 없는 이름만 남는다. 그때는 보내지 않고 다시 고르게 한다
    const designerIds = pickedDesignerIds(designers, pickedNames);
    if (designerIds === null) {
      setMessage(PICK_DESIGNER_AGAIN);
      return;
    }
    const input: PartialCloseInput = {
      ranges: ranges.map((range) => ({
        startAt: range.start.toISOString(),
        endAt: range.end.toISOString(),
      })),
      designers: designerIds,
    };
    setMessage(null);
    startTransition(async () => {
      try {
        const preview = await previewPartialClose(shopId, input);
        if (preview.ok) {
          setStep({ kind: 'confirm', plan: preview.data, input, replyLost: false });
        } else setMessage(preview.error.message);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function submit(confirm: ConfirmStep) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await partialClose(shopId, confirm.input);
        if (result.ok) setStep(doneStep(confirm.plan, result.data));
        else if (confirm.replyLost && result.error.code === 'NOTHING_TO_CLOSE') {
          // 앞에서 이미 마감됐거나, 그사이 손님이 예약해서 마감할 것이 없다. 다시 읽어서 가린다
          const preview = await previewPartialClose(shopId, confirm.input);
          if (!preview.ok) setMessage(preview.error.message);
          else if (closedAsPlanned(confirm.plan, preview.data)) {
            setStep(doneStep(confirm.plan, plannedResult(confirm.plan)));
          } else setStep({ ...confirm, plan: preview.data, replyLost: false });
        } else setMessage(result.error.message);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
        setStep({ ...confirm, replyLost: true });
      }
    });
  }

  function restart() {
    setSelected(new Set());
    setStep({ kind: 'choose' });
    setMessage(null);
  }

  if (step.kind === 'done') {
    return <PartialCloseDone result={step.result} changed={step.changed} onRestart={restart} />;
  }

  if (step.kind === 'confirm') {
    return (
      <PartialCloseConfirm
        plan={step.plan}
        dateKey={dateKey}
        summary={summary}
        designerLabel={
          ownOnly ? '내 매물' : pickedNames === null ? '모든 디자이너' : pickedNames.join(', ')
        }
        pending={pending}
        message={message}
        onBack={() => {
          setStep({ kind: 'choose' });
          setMessage(null);
        }}
        onSubmit={() => submit(step)}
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
        {dateKey && ownOnly ? (
          <p className="border-t pt-4 text-sm text-muted-foreground">
            내 매물과 서비스만 마감해요. 디자이너를 정하지 않은 매물은 원장님이나 매니저가 마감할 수
            있어요.
          </p>
        ) : null}
        {dateKey && !ownOnly && designerNames.length > 0 ? (
          <section aria-label="디자이너" className="flex flex-col gap-2 border-t pt-4">
            <DesignerFilter
              names={designerNames}
              picked={pickedNames}
              onChange={(picked) => {
                setPickedNames(picked);
                setMessage(null);
              }}
              keepOne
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
                  onChange={(next) => {
                    setMessage(null);
                    setSelected(next);
                  }}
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
  designerLabel,
  pending,
  message,
  onBack,
  onSubmit,
}: {
  plan: PartialClosePlan;
  dateKey: string;
  summary: string | null;
  /** 누구 것을 마감하는지(고른 디자이너, 디자이너 계정이면 '내 매물') */
  designerLabel: string;
  pending: boolean;
  message: string | null;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const work = hasPartialCloseWork(plan);

  return (
    <Card>
      <CardHeader>
        <CardTitle>② 이렇게 마감할까요?</CardTitle>
        <p className="text-sm text-muted-foreground">
          {summary} · {designerLabel}. 마감한 뒤에는 되돌릴 수 없어요.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {plan.closeSlots.length > 0 ? (
          <PlanSection title={`마감할 한 시술 매물 ${plan.closeSlots.length}개`}>
            <ClosedRows closeSlots={plan.closeSlots} dateKey={dateKey} />
          </PlanSection>
        ) : null}
        {plan.closeWindows.length > 0 ? (
          <PlanSection title={`마감할 시간대 매물 ${plan.closeWindows.length}개`}>
            <ClosedRows closeWindows={plan.closeWindows} dateKey={dateKey} />
          </PlanSection>
        ) : null}
        {plan.blockWindows.length > 0 ? (
          <PlanSection title={`고른 시간만 막을 시간대 매물 ${plan.blockWindows.length}개`}>
            <ClosedRows blockWindows={plan.blockWindows} dateKey={dateKey} />
          </PlanSection>
        ) : null}
        <KeptListings reserved={plan.keptReserved} holding={plan.keptHolding} dateKey={dateKey} />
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

/** 마감을 마친 화면으로. 확인 화면(plan)과 다르게 마감한 매물을 가려 둔다 */
function doneStep(plan: PartialClosePlan, result: PartialCloseResult): DoneStep {
  return { kind: 'done', result, changed: closedUnlikeConfirmed(plan, result.closed) };
}

/** 결과: 마감한 수, 확인 화면과 다르게 마감한 것, 남긴 것 */
function PartialCloseDone({
  result,
  changed,
  onRestart,
}: {
  result: PartialCloseResult;
  changed: ClosedListings;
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
        <ChangedListings changed={changed} />
        <KeptListings reserved={result.keptReserved} holding={result.keptHolding} />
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

/** 마감하거나 막는 매물의 줄. 확인 화면과 결과 화면이 같이 쓴다 */
function ClosedRows({
  closeSlots = [],
  closeWindows = [],
  blockWindows = [],
  dateKey,
}: Partial<ClosedListings> & { dateKey?: string }) {
  const label = (range: TimeRange) => rangeLabel(range, dateKey);
  return (
    <>
      {closeSlots.map((slot) => (
        <li key={`slot-${slot.id}`}>
          {label(slot)} {slot.menuName}
          {slot.designerName ? ` · ${slot.designerName}` : null}
        </li>
      ))}
      {closeWindows.map((window) => (
        <li key={`window-${window.id}`}>
          {label(window)} 시간대 전체 · {window.menus.map((menu) => menu.menuName).join(', ')}
        </li>
      ))}
      {blockWindows.map((block) => (
        <li key={`block-${block.windowId}`}>
          {label(block)} 시간대에서 {block.ranges.map(label).join(', ')} 막기 ·{' '}
          {block.designers.map((designer) => designer?.name ?? '모든 디자이너').join(', ')} (
          {block.menus.map((menu) => menu.menuName).join(', ')}). 나머지 시간은 그대로 팔아요.
        </li>
      ))}
    </>
  );
}

/** 확인 화면과 다르게 마감한 매물(SLOT-24, #1034 원-9). 되돌릴 수 없어서, 못 본 매물이 닫힌 것을 바로 알게 한다 */
function ChangedListings({ changed }: { changed: ClosedListings }) {
  const count =
    changed.closeSlots.length + changed.closeWindows.length + changed.blockWindows.length;
  if (count === 0) return null;
  return (
    <section
      aria-label="확인 화면과 다르게 마감한 매물"
      className="flex flex-col gap-2 rounded-lg border p-3"
    >
      <h3 className="font-semibold">확인 화면과 다르게 마감한 매물이 있어요 ({count}개)</h3>
      <p className="text-muted-foreground">
        확인 화면을 연 사이 새로 올라왔거나 손님이 결제를 그만둔 매물이에요. 고른 시간과 겹쳐서 같이
        마감했어요.
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        <ClosedRows {...changed} />
      </ul>
    </section>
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

/**
 * 마감되지 않고 남는 매물(예약됨·결제 중). 확인 단계와 마감을 마친 화면에서 투리 색으로 강조한 묶음으로 따로 보여 준다
 * (12/4 nnoinn, #716, stage3-spec S-210). 결제 중인 칸은 결제하면 예약으로 남는다. 결제하지 않으면 시간대 안의 칸은
 * 닫히고(hold_released, #385) 한 시술 매물은 다시 판매 중이 된다(releaseMyHold)
 */
function KeptListings({
  reserved,
  holding,
  dateKey,
}: {
  reserved: readonly KeptListing[];
  holding: readonly KeptListing[];
  dateKey?: string;
}) {
  const rows = [
    ...reserved.map((slot) => ({ slot, state: 'reserved' as const })),
    ...holding.map((slot) => ({ slot, state: 'holding' as const })),
  ].sort((a, b) => new Date(a.slot.start).getTime() - new Date(b.slot.start).getTime());
  if (rows.length === 0) return null;
  const holdingSingle = holding.some((slot) => slot.windowId === null);
  const holdingInWindow = holding.some((slot) => slot.windowId !== null);
  return (
    <section
      aria-label="마감되지 않고 남는 매물"
      data-kept-listings
      className="flex flex-col gap-2 rounded-lg border border-primary bg-accent p-3 text-accent-foreground"
    >
      <h3 className="flex items-center gap-1.5 font-semibold">
        <Info aria-hidden className="size-4 shrink-0" />이 매물은 마감되지 않고 남아요 (
        {rows.length}
        개)
      </h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map(({ slot, state }) => (
          <li key={slot.id} className="flex flex-wrap items-center gap-2">
            <Badge variant={state === 'reserved' ? 'default' : 'warning'}>
              {state === 'reserved' ? '예약됨' : '결제 중'}
            </Badge>
            <span>
              {rangeLabel({ start: new Date(slot.start), end: new Date(slot.end) }, dateKey)}{' '}
              {slot.menuName}
              {slot.designerName ? ` · ${slot.designerName}` : null}
            </span>
          </li>
        ))}
      </ul>
      <ul className="flex list-disc flex-col gap-0.5 pl-5 text-xs">
        {reserved.length > 0 ? <li>예약된 매물은 예약 그대로 남아요.</li> : null}
        {holding.length > 0 ? <li>결제 중인 매물은 손님이 결제하면 예약으로 남아요.</li> : null}
        {holdingInWindow ? (
          <li>시간대 안의 결제 중인 칸은 손님이 결제하지 않으면 자동으로 닫혀요.</li>
        ) : null}
        {holdingSingle ? (
          <li>
            결제 중인 한 시술 매물은 손님이 결제하지 않으면 다시 판매 중이 돼요. 그때 대시보드에서
            마감해 주세요.
          </li>
        ) : null}
      </ul>
    </section>
  );
}

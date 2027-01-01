'use client';

// 디자이너 숨기기 창 (S-414, 연결 33). 열면 숨기면 바뀌는 수를 먼저 읽고(previewHideDesigner),
// 판매 전 매물이 있으면 [모두 마감](🟡 기본)·[그대로 두기] 중 고르게 한다. 손님이 결제 중인 매물은 마감하지 않으므로 따로 안내한다(12/19).
import { useEffect, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRefresh } from '@/components/ui/use-refresh';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import {
  type DesignerHideCounts,
  type HideListings,
  hasUnsoldListings,
} from '@/server/designers/hide';

import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { hideDesigner, previewHideDesigner } from './actions';
import {
  closeSummary,
  HIDE_TEXTS as T,
  hideDialogTitle,
  hideEffectLines,
  holdingNotice,
  linkedAccountNotice,
} from './designer-hide-texts';

export function DesignerHideDialog({
  shopId,
  designer,
  linkedAccountName = null,
  onClose,
  onHidden,
  onReplyLost,
}: {
  shopId: string;
  designer: { id: string; name: string };
  /** 이 디자이너에 연결된 계정 이름. 있으면 숨길 때 그 연결도 끝난다고 알린다 */
  linkedAccountName?: string | null;
  onClose: () => void;
  /** 숨긴 뒤 실제로 한 일의 수 */
  onHidden: (counts: DesignerHideCounts) => void;
  /** 답을 받지 못했을 때. 새로 읽은 목록에서 이미 숨겨졌으면 부른 쪽이 창을 닫는다. 미리 본 수를 같이 넘긴다 */
  onReplyLost: (counts: DesignerHideCounts | null) => void;
}) {
  const refresh = useRefresh();
  const [counts, setCounts] = useState<DesignerHideCounts | null>(null);
  const [listings, setListings] = useState<HideListings>('close');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    previewHideDesigner(shopId, designer.id).then(
      (result) => {
        if (!active) return;
        if (result.ok) setCounts(result.data);
        else setError(result.error.message);
      },
      (caught) => {
        if (active) setError(maintenanceMessageOf(caught) ?? T.loadFailed);
      },
    );
    return () => {
      active = false;
    };
  }, [shopId, designer.id]);

  function confirm() {
    setError(null);
    startTransition(async () => {
      // 판매 전 매물이 없으면 고를 것이 없으므로 'close'로 부른다(서버 약속)
      const choice = counts && hasUnsoldListings(counts) ? listings : 'close';
      try {
        const result = await hideDesigner(shopId, designer.id, choice);
        if (result.ok) onHidden(result.data);
        else setError(result.error.message);
      } catch (caught) {
        // 전체 점검이면 점검 문구만 보여 준다. 새로 읽으면 화면이 점검 안내로 바뀐다(A-117)
        const maintenance = maintenanceMessageOf(caught);
        setError(maintenance ?? RESULT_UNKNOWN_MESSAGE);
        if (maintenance) return;
        onReplyLost(counts);
        await refresh();
      }
    });
  }

  const unsold = counts ? hasUnsoldListings(counts) : false;
  const holding = counts ? holdingNotice(counts) : null;
  const accountNotice = linkedAccountNotice(linkedAccountName);

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{hideDialogTitle(designer.name)}</DialogTitle>
          <DialogDescription>{T.description}</DialogDescription>
        </DialogHeader>
        {/* 계정의 연결이 끝나는 것은 매물을 불러오기 전에도 알 수 있어서 먼저 보여 준다 */}
        {accountNotice ? (
          <p role="note" className="rounded-xl bg-muted px-3 py-2 text-sm font-medium">
            {accountNotice}
          </p>
        ) : null}
        {counts ? (
          <div className="flex flex-col gap-4 text-sm">
            {hideEffectLines(counts).length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {hideEffectLines(counts).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
            {unsold ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-semibold">{T.unsoldTitle}</legend>
                <ListingsChoice
                  value="close"
                  checked={listings === 'close'}
                  label={T.close}
                  hint={`${closeSummary(counts)}. ${T.closeHint}`}
                  onChange={setListings}
                />
                <ListingsChoice
                  value="keep"
                  checked={listings === 'keep'}
                  label={T.keep}
                  hint={T.keepHint}
                  onChange={setListings}
                />
              </fieldset>
            ) : null}
            {holding ? (
              <p role="note" className="rounded-xl bg-muted px-3 py-2 font-medium">
                {holding}
              </p>
            ) : null}
          </div>
        ) : error ? null : (
          <p className="text-sm text-muted-foreground" role="status">
            {T.loading}
          </p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            닫기
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!counts || pending}
            onClick={confirm}
          >
            {pending ? T.confirming : T.confirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ListingsChoice({
  value,
  checked,
  label,
  hint,
  onChange,
}: {
  value: HideListings;
  checked: boolean;
  label: string;
  hint: string;
  onChange: (value: HideListings) => void;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border p-3">
      <input
        type="radio"
        name="hide-listings"
        value={value}
        className="mt-0.5 size-5 accent-primary"
        checked={checked}
        onChange={() => onChange(value)}
      />
      <span className="flex flex-col">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

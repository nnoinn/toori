'use client';

// 연결된 계정 [내보내기] 확인 창 (S-415 '내보내기', 연결 34 #898 ③). 원장님만 연다.
// 디자이너가 연결된 계정이면 '디자이너도 숨기기(샵을 그만둔 경우)'를 켜 둔 채 보여 주고(🟡 기본 켜짐),
// 켜면 S-414 숨기기와 같이 판매 전 매물을 [모두 마감]·[그대로 두기] 중에서 고른다(숨기기 창 #922와 같은 문구)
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
import type { DesignerHideCounts, HideListings } from '@/server/designers/hide';
import { previewRemoveMember, removeMember } from '@/server/members/members';

import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { closeSummary, HIDE_TEXTS, holdingNotice } from './designer-hide-texts';
import {
  hideDesignerLabel,
  MEMBER_MANAGE_TEXTS as T,
  needsListingsChoice,
  removeDialogTitle,
  removeEffectLines,
  removeInput,
} from './member-manage';

/** 미리 본 결과. counts가 null이면 같이 숨길 디자이너가 없다(디자이너가 없는 매니저) */
type Preview = { counts: DesignerHideCounts | null };

export function MemberRemoveDialog({
  shopId,
  member,
  onClose,
  onRemoved,
  onReplyLost,
}: {
  shopId: string;
  member: { memberId: string; name: string; designerName: string | null };
  onClose: () => void;
  /** 내보낸 뒤. 디자이너도 숨겼으면 그 미리 본 수 */
  onRemoved: (hidden: DesignerHideCounts | null) => void;
  /** 답을 받지 못했을 때. 새로 읽은 목록에서 이미 내보냈으면 부른 쪽이 창을 닫는다. 넘기는 값은 onRemoved와 같다 */
  onReplyLost: (hidden: DesignerHideCounts | null) => void;
}) {
  const refresh = useRefresh();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [hideDesigner, setHideDesigner] = useState(true);
  const [listings, setListings] = useState<HideListings>('close');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    previewRemoveMember(shopId, member.memberId).then(
      (result) => {
        if (!active) return;
        if (result.ok) setPreview({ counts: result.data });
        else setError(result.error.message);
      },
      (caught) => {
        if (active) setError(maintenanceMessageOf(caught) ?? T.loadFailed);
      },
    );
    return () => {
      active = false;
    };
  }, [shopId, member.memberId]);

  const counts = preview?.counts ?? null;
  const hiding = counts !== null && hideDesigner;

  function confirm() {
    if (!preview) return;
    setError(null);
    startTransition(async () => {
      const hidden = hiding ? counts : null;
      try {
        const result = await removeMember(
          shopId,
          member.memberId,
          removeInput(preview.counts, hideDesigner, listings),
        );
        if (result.ok) onRemoved(hidden);
        else setError(result.error.message);
      } catch (caught) {
        // 전체 점검이면 점검 문구만 보여 준다. 새로 읽으면 화면이 점검 안내로 바뀐다(A-117)
        const maintenance = maintenanceMessageOf(caught);
        setError(maintenance ?? RESULT_UNKNOWN_MESSAGE);
        if (maintenance) return;
        onReplyLost(hidden);
        await refresh();
      }
    });
  }

  const holding = hiding ? holdingNotice(counts) : null;

  return (
    <Dialog open onOpenChange={(open) => (open || pending ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{removeDialogTitle(member.name)}</DialogTitle>
          <DialogDescription>이 샵과 {member.name}님 계정의 연결을 끝내요.</DialogDescription>
        </DialogHeader>
        {preview ? (
          <div className="flex flex-col gap-4 text-sm">
            {counts !== null && member.designerName ? (
              <label className="flex items-start gap-3 rounded-xl border p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 accent-primary"
                  checked={hideDesigner}
                  disabled={pending}
                  onChange={(event) => setHideDesigner(event.target.checked)}
                />
                <span className="flex flex-col">
                  <span className="font-medium">{hideDesignerLabel(member.designerName)}</span>
                  <span className="text-muted-foreground">{T.hideDesignerHint}</span>
                </span>
              </label>
            ) : null}
            <ul className="flex list-disc flex-col gap-1 pl-5" aria-label="내보내면 바뀌는 것">
              {removeEffectLines(member.name, counts, hideDesigner).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {counts && needsListingsChoice(counts, hideDesigner) ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-semibold">{HIDE_TEXTS.unsoldTitle}</legend>
                <ListingsChoice
                  value="close"
                  checked={listings === 'close'}
                  label={HIDE_TEXTS.close}
                  hint={`${closeSummary(counts)}. ${HIDE_TEXTS.closeHint}`}
                  onChange={setListings}
                />
                <ListingsChoice
                  value="keep"
                  checked={listings === 'keep'}
                  label={HIDE_TEXTS.keep}
                  hint={HIDE_TEXTS.keepHint}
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
            {T.close}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!preview || pending}
            onClick={confirm}
          >
            {pending ? T.removing : T.remove}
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
        name="remove-listings"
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

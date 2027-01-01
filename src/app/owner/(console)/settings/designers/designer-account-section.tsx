'use client';

// 매장 설정 > 디자이너의 '계정' 칸 (S-415, 연결 34 #898). 원장님만 본다.
// 디자이너마다 [초대 링크 만들기]·[링크 취소], 디자이너가 아닌 사람은 [매니저 초대], 아래에 연결된 계정 목록.
// 링크 주소는 만든 직후에만 받을 수 있어서(서버는 원래 값을 남기지 않는다, #899) 만들자마자 복사하고 창에 보여 준다(12/19 nnoinn).
// 권한을 주기 전에 무엇이 보이게 되는지는 [매니저·디자이너가 보는 메뉴] 창에서 알려 준다(12/25 nnoinn).
// 연결된 계정마다 '매니저' 스위치와 [내보내기](#898 ③). 디자이너가 없는 매니저는 스위치를 잠그고 내보내기를 안내한다.
import { useState, useTransition } from 'react';
import { Copy, Link2, Share2, UserPlus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useRefresh } from '@/components/ui/use-refresh';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { formatKst } from '@/lib/time';
import type { DesignerHideCounts } from '@/server/designers/hide';
import type { ShopMembersView } from '@/server/members/invite-store';
import { cancelShopInvite, createShopInvite } from '@/server/members/invites';
import { setMemberManager } from '@/server/members/members';

import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import {
  ACCOUNT_TEXTS as T,
  type DesignerAccountState,
  designerAccountStates,
  inviteExpiryLabel,
  memberRoleLabel,
  openInviteLabel,
  openManagerInvite,
} from './designer-accounts';
import { accountDone, type LostAccountChange } from './lost-result';
import {
  managerChangedNotice,
  managerControl,
  MEMBER_MANAGE_TEXTS as M,
  removedNotice,
} from './member-manage';
import { MemberRemoveDialog } from './member-remove-dialog';
import { RoleMenusButton } from './role-menus-dialog';

/** 초대할 대상. designerId가 null이면 디자이너 없이 매니저만 초대 */
type Target = { designerId: string | null; designerName: string | null };

type Member = ShopMembersView['members'][number];

/** 답을 받지 못한 일과, 끝난 것을 알았을 때 보여 줄 안내(링크 취소는 안내가 없다) */
type Lost = { change: LostAccountChange; doneNotice: string | null };

export function DesignerAccountSection({
  shopId,
  approved,
  designers,
  view,
}: {
  shopId: string;
  /** 입점 승인 전이면 링크를 만들 수 없다 */
  approved: boolean;
  /** 숨기지 않은 디자이너(숨긴 디자이너에는 초대하지 않는다) */
  designers: { id: string; name: string }[];
  view: ShopMembersView;
}) {
  const refresh = useRefresh();
  const [target, setTarget] = useState<Target | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  const [pending, startTransition] = useTransition();
  const states = designerAccountStates(
    designers.map((designer) => designer.id),
    view,
  );
  const managerInvite = openManagerInvite(view);

  // 답만 끊기고 서버에서는 끝난 일이면, 새로 읽은 목록을 보고 답을 받은 때처럼 마친다
  if (lost && accountDone(lost.change, view)) {
    setLost(null);
    setError(null);
    setNotice(lost.doneNotice);
    if (lost.change.kind === 'remove') setRemoving(null);
  }

  function start() {
    setError(null);
    setNotice(null);
    setLost(null);
  }

  function cancel(inviteId: string) {
    start();
    startTransition(async () => {
      try {
        const result = await cancelShopInvite(shopId, inviteId);
        if (!result.ok) setError(result.error.message);
      } catch (caught) {
        // 전체 점검이면 점검 문구만 보여 준다. 새로 읽으면 화면이 점검 안내로 바뀐다(A-117)
        const maintenance = maintenanceMessageOf(caught);
        setError(maintenance ?? RESULT_UNKNOWN_MESSAGE);
        if (maintenance) return;
        setLost({ change: { kind: 'cancel', inviteId }, doneNotice: null });
      }
      await refresh();
    });
  }

  function changeManager(member: Member, isManager: boolean) {
    const changed = managerChangedNotice(member.name, isManager);
    start();
    startTransition(async () => {
      try {
        const result = await setMemberManager(shopId, member.memberId, isManager);
        if (result.ok) setNotice(changed);
        else setError(result.error.message);
      } catch (caught) {
        const maintenance = maintenanceMessageOf(caught);
        setError(maintenance ?? RESULT_UNKNOWN_MESSAGE);
        if (maintenance) return;
        setLost({
          change: { kind: 'manager', memberId: member.memberId, isManager },
          doneNotice: changed,
        });
      }
      await refresh();
    });
  }

  function noticeOfRemoved(member: Member, hidden: DesignerHideCounts | null) {
    return removedNotice(
      member.name,
      hidden && member.designer ? { designerName: member.designer.name, counts: hidden } : null,
    );
  }

  function removed(member: Member, hidden: DesignerHideCounts | null) {
    setRemoving(null);
    setLost(null);
    setError(null);
    setNotice(noticeOfRemoved(member, hidden));
    void refresh();
  }

  return (
    <Card className="gap-0 py-0" aria-labelledby="designer-accounts-title">
      <div className="flex flex-col gap-1 border-b p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="designer-accounts-title" className="font-semibold">
            {T.title}
          </h2>
          <RoleMenusButton />
        </div>
        <p className="text-sm text-muted-foreground">{T.description}</p>
        {approved ? null : <p className="text-sm font-medium">{T.notApproved}</p>}
      </div>
      <ul className="divide-y" aria-label="디자이너별 계정">
        {designers.map((designer) => (
          <AccountRow
            key={designer.id}
            name={designer.name}
            state={states.get(designer.id) ?? { kind: 'none' }}
            disabled={!approved || pending}
            onInvite={() => setTarget({ designerId: designer.id, designerName: designer.name })}
            onCancel={cancel}
          />
        ))}
        <AccountRow
          name={T.managerRow}
          hint={T.managerHint}
          state={
            managerInvite
              ? {
                  kind: 'invited',
                  inviteId: managerInvite.inviteId,
                  grantManager: false,
                  expiresAt: managerInvite.expiresAt,
                }
              : { kind: 'none' }
          }
          inviteLabel={T.inviteManager}
          disabled={!approved || pending}
          onInvite={() => setTarget({ designerId: null, designerName: null })}
          onCancel={cancel}
        />
      </ul>
      {error ? (
        <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="px-4 pb-3 text-sm font-medium text-primary">
          {notice}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 border-t p-4">
        <h3 className="text-sm font-semibold">{T.members}</h3>
        {view.members.length === 0 ? (
          <p className="text-sm text-muted-foreground">{T.noMembers}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm" aria-label={T.members}>
            {view.members.map((member) => (
              <MemberRow
                key={member.memberId}
                member={member}
                disabled={pending}
                onManagerChange={(isManager) => changeManager(member, isManager)}
                onRemove={() => {
                  setNotice(null);
                  setRemoving(member);
                }}
              />
            ))}
          </ul>
        )}
      </div>
      {removing ? (
        <MemberRemoveDialog
          key={`remove-${removing.memberId}`}
          shopId={shopId}
          member={{
            memberId: removing.memberId,
            name: removing.name,
            designerName: removing.designer?.name ?? null,
          }}
          onClose={() => {
            setRemoving(null);
            setLost(null);
          }}
          onRemoved={(hidden) => removed(removing, hidden)}
          onReplyLost={(hidden) =>
            setLost({
              change: { kind: 'remove', memberId: removing.memberId },
              doneNotice: noticeOfRemoved(removing, hidden),
            })
          }
        />
      ) : null}
      {target ? (
        <InviteDialog
          key={`invite-${target.designerId ?? 'manager'}`}
          shopId={shopId}
          target={target}
          onClose={() => setTarget(null)}
          onCreated={() => void refresh()}
        />
      ) : null}
    </Card>
  );
}

/** 연결된 계정 한 줄: 이름·역할·들어온 날, 원장님이 아니면 '매니저' 스위치와 [내보내기] */
function MemberRow({
  member,
  disabled,
  onManagerChange,
  onRemove,
}: {
  member: Member;
  disabled: boolean;
  onManagerChange: (isManager: boolean) => void;
  onRemove: () => void;
}) {
  const control = managerControl(member);
  const switchLabelId = `member-manager-${member.memberId}`;
  return (
    <li className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span>
          <span className="font-medium">{member.name}</span>
          <span className="text-muted-foreground"> · {memberRoleLabel(member)}</span>
        </span>
        <span className="text-xs text-muted-foreground">{formatKst(member.joinedAt)} 연결</span>
        {control === 'managerOnly' ? (
          <span className="text-xs text-muted-foreground">{M.managerOnlyHint}</span>
        ) : null}
      </div>
      {control === 'none' ? null : (
        <div className="flex shrink-0 items-center gap-3">
          <span className="flex items-center gap-2">
            <span id={switchLabelId} className="sr-only">
              {member.name} {M.manager}
            </span>
            <span aria-hidden className="text-xs text-muted-foreground">
              {M.manager}
            </span>
            <Switch
              aria-labelledby={switchLabelId}
              checked={member.isManager}
              disabled={disabled || control === 'managerOnly'}
              onCheckedChange={onManagerChange}
            />
            <RoleMenusButton iconOnly />
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={`${member.name} ${M.remove}`}
            onClick={onRemove}
          >
            {M.remove}
          </Button>
        </div>
      )}
    </li>
  );
}

function AccountRow({
  name,
  hint,
  state,
  inviteLabel = T.createLink,
  disabled,
  onInvite,
  onCancel,
}: {
  name: string;
  hint?: string;
  state: DesignerAccountState;
  inviteLabel?: string;
  disabled: boolean;
  onInvite: () => void;
  onCancel: (inviteId: string) => void;
}) {
  return (
    <li className="flex items-center justify-between gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{name}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        {state.kind === 'connected' ? (
          <span className="text-sm text-muted-foreground">
            {[T.connected, state.memberName, ...(state.isManager ? ['매니저'] : [])].join(' · ')}
          </span>
        ) : null}
        {state.kind === 'invited' ? (
          <span className="text-sm text-muted-foreground">{openInviteLabel(state)}</span>
        ) : null}
      </div>
      {state.kind === 'connected' ? null : (
        <div className="flex shrink-0 items-center gap-2">
          {state.kind === 'invited' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => onCancel(state.inviteId)}
            >
              {T.cancelLink}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={`${name} ${state.kind === 'invited' ? T.newLink : inviteLabel}`}
            onClick={onInvite}
          >
            {state.kind === 'invited' ? <Link2 aria-hidden /> : <UserPlus aria-hidden />}
            {state.kind === 'invited' ? T.newLink : inviteLabel}
          </Button>
        </div>
      )}
    </li>
  );
}

/** 클립보드에 쓴다. 실패하면 false(안내 없이 창의 [링크 복사]로 복사하게 둔다) */
async function writeText(url: Promise<string>): Promise<boolean> {
  try {
    // Safari는 서버 답을 기다린 뒤 쓰면 막는다. 누른 그 처리 안에서 링크를 기다리는 ClipboardItem을 넘긴다
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const blob = url.then((value) => new Blob([value], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    }
    await navigator.clipboard.writeText(await url);
    return true;
  } catch {
    return false;
  }
}

function InviteDialog({
  shopId,
  target,
  onClose,
  onCreated,
}: {
  shopId: string;
  target: Target;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [grantManager, setGrantManager] = useState(false);
  const [created, setCreated] = useState<{ url: string; expiresAt: Date } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const title = target.designerName ? `${target.designerName} 초대 링크` : '매니저 초대 링크';

  function createAndCopy() {
    setError(null);
    setNotice(null);
    const request = createShopInvite(shopId, {
      designerId: target.designerId,
      // 디자이너 없이 초대하면 매니저다
      grantManager: target.designerId === null || grantManager,
    });
    const url = request.then((result) => {
      if (!result.ok) throw new Error(result.error.code);
      return result.data.url;
    });
    const copied = writeText(url);
    startTransition(async () => {
      try {
        const result = await request;
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setCreated({ url: result.data.url, expiresAt: result.data.expiresAt });
        if (await copied) setNotice(T.copied);
        onCreated();
      } catch (caught) {
        setError(maintenanceMessageOf(caught) ?? T.createFailed);
      }
    });
  }

  async function copyAgain(url: string) {
    setNotice((await writeText(Promise.resolve(url))) ? T.copied : T.copyFailed);
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {created ? T.afterCreate : `${T.description} ${T.replaceNote}`}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="flex flex-col gap-3">
            <Input
              readOnly
              value={created.url}
              aria-label={T.linkLabel}
              onFocus={(event) => event.currentTarget.select()}
            />
            <p className="text-xs text-muted-foreground">{inviteExpiryLabel(created.expiresAt)}</p>
            <div className="flex justify-end gap-2">
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    navigator.share({ title: T.shareTitle, url: created.url }).catch(() => {})
                  }
                >
                  <Share2 aria-hidden />
                  {T.share}
                </Button>
              ) : null}
              <Button type="button" onClick={() => void copyAgain(created.url)}>
                <Copy aria-hidden />
                {T.copy}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {target.designerId ? (
              <div className="flex items-center gap-3">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-5 accent-primary"
                    checked={grantManager}
                    onChange={(event) => setGrantManager(event.target.checked)}
                  />
                  <span className="flex flex-col">
                    <span className="font-medium">{T.grantManager}</span>
                    <span className="text-muted-foreground">{T.grantManagerHint}</span>
                  </span>
                </label>
                <RoleMenusButton iconOnly className="shrink-0" />
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" disabled={pending} onClick={createAndCopy}>
                <Link2 aria-hidden />
                {pending ? '만드는 중…' : T.createAndCopy}
              </Button>
            </div>
          </div>
        )}
        <p role="status" aria-live="polite" className="min-h-5 text-sm text-primary">
          {notice}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

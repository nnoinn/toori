'use client';

// 대상 지정 알림(A-109)을 쓰는 칸들: 종류, 제목·본문·주소, 받는 사람에게 보이는 모습.
// [알림 보내기] 화면(target-notify-form.tsx)과 회원 목록의 [알림 보내기] 창(../users/user-notify-dialog.tsx, A-109 ③)이 같이 쓴다

import { useId } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  TARGET_NOTIFY_BODY_MAX,
  TARGET_NOTIFY_TITLE_MAX,
  TARGET_NOTIFY_URL_MAX,
} from '@/server/policy/target-notify';
import {
  TARGET_KIND_LABELS,
  type TargetAudience,
  targetInboxHref,
  type TargetKind,
} from '@/server/target-notify/rules';

const KINDS = Object.keys(TARGET_KIND_LABELS) as TargetKind[];

/** 서버에 닿지 못했을 때 */
export const SEND_FAILED = '처리하지 못했어요. 잠시 후 다시 시도해 주세요.';

export function Chip({
  pressed,
  disabled,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10 disabled:cursor-not-allowed disabled:opacity-50',
        pressed ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}

/** 종류(정보성·광고성) 고르기. 원장님에게는 광고성을 고를 수 없다 */
export function KindPicker({
  audience,
  kind,
  onChange,
}: {
  audience: TargetAudience;
  kind: TargetKind;
  onChange: (next: TargetKind) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">종류</legend>
      <div className="flex gap-2">
        {KINDS.map((value) => (
          <Chip
            key={value}
            pressed={kind === value}
            disabled={audience === 'owner' && value === 'ad'}
            onClick={() => onChange(value)}
          >
            {TARGET_KIND_LABELS[value]}
          </Chip>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {audience === 'owner'
          ? '원장님에게는 정보성 알림만 보내요(광고성 정보 수신 동의를 받지 않아요).'
          : kind === 'ad'
            ? '광고성은 광고성 정보 수신에 동의한 고객에게만 가요. 제목 앞에 "(광고)", 본문 끝에 알림 끄는 방법이 붙고, 밤 9시~아침 8시에는 보낼 수 없어요.'
            : '정보성은 서비스 안내처럼 광고가 아닌 알림이에요. 할인·이벤트 안내는 광고성으로 보내 주세요.'}
      </p>
    </fieldset>
  );
}

export type MessageDraft = { title: string; body: string; url: string };

/** 제목·본문·누르면 열 주소 */
export function MessageFields({
  audience,
  value,
  onChange,
}: {
  audience: TargetAudience;
  value: MessageDraft;
  onChange: (next: MessageDraft) => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const urlId = useId();
  const { title, body, url } = value;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={titleId}>제목</Label>
        <Input
          id={titleId}
          value={title}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
          maxLength={TARGET_NOTIFY_TITLE_MAX}
          placeholder="예: 이번 주말 빈 시간 할인 모아 보기"
        />
        <p className="text-xs text-muted-foreground">
          {Array.from(title.trim()).length}/{TARGET_NOTIFY_TITLE_MAX}자
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={bodyId}>본문</Label>
        <Textarea
          id={bodyId}
          value={body}
          onChange={(event) => onChange({ ...value, body: event.target.value })}
          maxLength={TARGET_NOTIFY_BODY_MAX}
          rows={3}
        />
        <p className="text-xs text-muted-foreground">
          {Array.from(body.trim()).length}/{TARGET_NOTIFY_BODY_MAX}자
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={urlId}>누르면 열 주소 (선택)</Label>
        <Input
          id={urlId}
          value={url}
          onChange={(event) => onChange({ ...value, url: event.target.value })}
          maxLength={TARGET_NOTIFY_URL_MAX}
          placeholder={targetInboxHref(audience)}
        />
        <p className="text-xs text-muted-foreground">
          투리 안 주소를 /부터 적어 주세요(예: /home). 비우면 받는 사람의 알림함이 열려요.
        </p>
      </div>
    </>
  );
}

/** 받는 사람의 알림함·푸시에 보이는 모습(targetNotifyMessage) */
export function MessagePreview({ message }: { message: { title: string; body: string } }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
      <p className="text-xs text-muted-foreground">받는 사람에게 이렇게 보여요</p>
      <p className="font-medium">{message.title}</p>
      <p className="whitespace-pre-line text-muted-foreground">{message.body}</p>
    </div>
  );
}

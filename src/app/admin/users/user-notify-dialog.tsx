'use client';

// 회원 목록에서 체크 칸으로 고른 사람에게 같은 알림을 한 번에 보내는 창(A-109 ③, 12/15 nnoinn).
// 1) 종류·제목·본문·주소를 적고 [다음] → 2) 고른 사람 중 몇 명이 받는지와 보이는 모습을 보고 [보내기].
// 검사·받을 사람 세기·보내기는 [알림 보내기] 화면과 같은 서버 함수를 쓴다(src/server/target-notify/admin.ts)

import { useRef, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { previewTargetNotification, sendTargetNotification } from '@/server/target-notify/admin';
import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';
import {
  checkTargetNotifyInput,
  TARGET_AUDIENCE_LABELS,
  TARGET_KIND_LABELS,
  type TargetAudience,
  type TargetKind,
  type TargetNotifyInput,
  targetNotifyMessage,
} from '@/server/target-notify/rules';

import { chosenCountText, sentSummaryText } from '../notify/format';
import {
  KindPicker,
  type MessageDraft,
  MessageFields,
  MessagePreview,
  SEND_FAILED,
} from '../notify/notify-fields';
import { type SendTicket, sendTicketFor } from '../notify/send-ticket';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

/** 창에 이름을 늘어놓는 사람 수. 넘으면 "외 N명" */
const NAMES_SHOWN = 5;
const EMPTY_DRAFT: MessageDraft = { title: '', body: '', url: '' };

/** [다음]에서 검사를 통과한 알림과 받을 사람 수. [보내기]는 이 값을 그대로 보낸다 */
type Ready = { notice: TargetNotifyInput; count: number; quietHours: boolean };

export function UserNotifyDialog({
  audience,
  users,
  onSent,
}: {
  audience: TargetAudience;
  /** 고른 사람. id는 고객이면 customers.id, 원장님이면 owners.id */
  users: { id: string; name: string }[];
  /** 보낸 뒤 결과 문구를 넘긴다 */
  onSent: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<TargetKind>('info');
  const [draft, setDraft] = useState<MessageDraft>(EMPTY_DRAFT);
  const [ready, setReady] = useState<Ready | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);

  const message = ready ? targetNotifyMessage(ready.notice) : null;
  const more = users.length - NAMES_SHOWN;
  const names = users
    .slice(0, NAMES_SHOWN)
    .map((user) => user.name)
    .join(', ');

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    setReady(null);
    setError(null);
  }

  function next() {
    const checked = checkTargetNotifyInput({
      audience,
      kind,
      accountIds: users.map((user) => user.id),
      ...draft,
    });
    if (!checked.ok) {
      setError(TARGET_NOTIFY_ERRORS[checked.code]);
      return;
    }
    const notice = checked.data;
    setError(null);
    startTransition(async () => {
      try {
        const result = await previewTargetNotification(notice);
        if (result.ok) setReady({ notice, ...result.data });
        else setError(result.error.message);
      } catch {
        setError(SEND_FAILED);
      }
    });
  }

  function send() {
    if (!ready) return;
    setError(null);
    ticket.current = sendTicketFor(ticket.current, ready.notice);
    const { sendId } = ticket.current;
    startTransition(async () => {
      try {
        const result = await sendTargetNotification({
          ...ready.notice,
          expectedCount: ready.count,
          sendId,
        });
        if (result.ok) {
          ticket.current = null;
          setOpen(false);
          setReady(null);
          setDraft(EMPTY_DRAFT);
          setKind('info');
          onSent(sentSummaryText(result.data));
          return;
        }
        setError(result.error.message);
        // 그사이 받을 사람 수가 바뀌었으면 처음 단계로 돌아가 다시 센다
        if (result.error.code === 'COUNT_CHANGED') setReady(null);
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  return (
    <>
      <Button size="sm" onClick={() => changeOpen(true)}>
        알림 보내기
      </Button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {ready
                ? `${ready.count.toLocaleString('ko-KR')}명에게 알림을 보낼까요?`
                : `고른 ${TARGET_AUDIENCE_LABELS[audience]} ${users.length.toLocaleString('ko-KR')}명에게 알림 보내기`}
            </DialogTitle>
            <DialogDescription>
              {ready
                ? '보낸 알림은 거둘 수 없어요. 알림함에 들어가고, 푸시 알림을 켜 둔 기기에는 푸시로도 가요.'
                : `${names}${more > 0 ? ` 외 ${more.toLocaleString('ko-KR')}명` : ''}`}
            </DialogDescription>
          </DialogHeader>
          {ready && message ? (
            <>
              <p className="text-sm">
                {TARGET_KIND_LABELS[ready.notice.kind]} 알림이에요.{' '}
                {chosenCountText({
                  chosen: ready.notice.accountIds?.length ?? 0,
                  count: ready.count,
                  kind: ready.notice.kind,
                })}
              </p>
              <MessagePreview message={message} />
              <p className="text-xs text-muted-foreground">누르면 {message.url} 화면이 열려요.</p>
              {ready.quietHours ? (
                <p role="alert" className="text-sm text-destructive">
                  {TARGET_NOTIFY_ERRORS.QUIET_HOURS}
                </p>
              ) : null}
            </>
          ) : (
            <>
              <KindPicker
                audience={audience}
                kind={kind}
                onChange={(next) => {
                  setKind(next);
                  setError(null);
                }}
              />
              <MessageFields
                audience={audience}
                value={draft}
                onChange={(next) => {
                  setDraft(next);
                  setError(null);
                }}
              />
            </>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {ready ? (
              <>
                <Button variant="outline" onClick={() => setReady(null)} disabled={pending}>
                  고치기
                </Button>
                <Button onClick={send} disabled={pending || ready.quietHours}>
                  보내기
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => changeOpen(false)} disabled={pending}>
                  취소
                </Button>
                <Button onClick={next} disabled={pending}>
                  다음
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

'use client';

import { useId, useRef, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import type { Result } from '@/lib/result';
import {
  markShopContacted,
  sendInactiveShopNotice,
  sendInactiveShopNotices,
} from '@/server/admin/inactive-shops';
import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';

import { type SendTicket, sendTicketFor } from '../../notify/send-ticket';
import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import { DEFAULT_NOTICE_CHOICE, type NoticeChoice, NoticeFields } from './notice-fields';

type Kind = 'notice' | 'contact';

const TEXT: Record<Kind, { button: string; title: string; description: string; submit: string }> = {
  notice: {
    button: '알림 보내기',
    title: '이 샵 원장님에게 알림을 보낼까요?',
    description:
      '원장님 알림함에 들어가고, 푸시 알림을 켜 둔 기기로도 가요. 보낸 것은 알림 보내기 기록에도 남아요.',
    submit: '보내기',
  },
  contact: {
    button: '연락함',
    title: '이 샵에 연락한 것을 남길까요?',
    description: `운영자 처리 기록에 남아요. 남긴 지 ${INACTIVE_SHOP_DAYS}일 동안은 첫 화면 카드에서 세지 않고, 이 목록에는 그대로 보여요.`,
    submit: '남기기',
  },
};

// 활동이 줄어든 샵 목록의 [알림 보내기]·[연락함](A-112). 확인 창을 거치고, 성공하면 창을 닫고 화면을 새로 읽는다.
// 알림은 저절로 보내지 않고 운영자가 누를 때만 보낸다. 알림은 양식을 고르거나 직접 쓴다(NoticeFields). [연락함] 메모는 선택이다
export function InactiveShopAction({
  kind,
  shopId,
  shopName,
}: {
  kind: Kind;
  shopId: string;
  shopName: string;
}) {
  const refresh = useRefresh();
  const memoId = useId();
  const text = TEXT[kind];
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState('');
  const [notice, setNotice] = useState<NoticeChoice>(DEFAULT_NOTICE_CHOICE);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);

  function run(): Promise<Result<unknown>> {
    if (kind !== 'notice') return markShopContacted({ shopId, memo });
    ticket.current = sendTicketFor(ticket.current, notice);
    return sendInactiveShopNotice({ shopId, notice, sendId: ticket.current.sendId });
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await run();
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        ticket.current = null;
        setOpen(false);
        setMemo('');
        setNotice(DEFAULT_NOTICE_CHOICE);
        await refresh();
      } catch {
        // [연락함]은 다시 누르면 기록이 한 줄 더 남아서 '다시 시도'를 권하는 이 안내를 쓰지 않는다
        setError(
          kind === 'notice'
            ? RESULT_UNKNOWN_MESSAGE
            : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
        );
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`${shopName} ${text.button}`}
      >
        {text.button}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">{shopName}</p>
          {kind === 'notice' ? (
            <NoticeFields value={notice} onChange={setNotice} disabled={pending} />
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={memoId}>메모 (선택)</Label>
              <Textarea
                id={memoId}
                value={memo}
                onChange={(event) => setMemo(event.target.value)}
                maxLength={ADMIN_REASON_LIMIT}
                rows={3}
                placeholder="예: 전화로 이번 주 매물 등록 안내"
              />
              <p className="text-xs text-muted-foreground">
                운영자만 봐요. 원장님에게는 보이지 않아요.
              </p>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending}>
              {text.submit}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 확인 창에 이름을 늘어놓는 샵 수. 넘으면 "외 N곳" */
const NAMES_SHOWN = 5;

/**
 * 체크 칸으로 고른 샵에 같은 알림(양식 또는 직접 쓰기)을 한꺼번에 보낸다(12/15 nnoinn). 확인 창에 고른 샵 이름과, 그중 최근
 * INACTIVE_SHOP_DAYS 안에 알림을 받은 샵 수를 보여 준다. 끝나면 창을 닫고 보낸 수·못 보낸 수를 onSent로 알리고 화면을 새로 읽는다
 */
export function InactiveShopBulkNotice({
  shops,
  onSent,
}: {
  shops: { shopId: string; name: string; noticedRecently: boolean }[];
  onSent: (summary: { sent: number; failed: number; already: number }) => void;
}) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<NoticeChoice>(DEFAULT_NOTICE_CHOICE);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);
  const count = shops.length;
  const recent = shops.filter((shop) => shop.noticedRecently).length;
  const names = shops
    .slice(0, NAMES_SHOWN)
    .map((shop) => shop.name)
    .join(', ');
  const more = count - NAMES_SHOWN;

  function submit() {
    setError(null);
    // 번호는 알림 내용으로만 정한다. 결과를 못 받고 고른 샵을 바꿔 다시 보내도 이미 받은 원장님에게는 가지 않는다
    ticket.current = sendTicketFor(ticket.current, notice);
    const { sendId } = ticket.current;
    startTransition(async () => {
      try {
        const result = await sendInactiveShopNotices({
          shopIds: shops.map((shop) => shop.shopId),
          notice,
          sendId,
        });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        ticket.current = null;
        setOpen(false);
        setNotice(DEFAULT_NOTICE_CHOICE);
        onSent(result.data);
        await refresh();
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={count === 0}>
        선택한 샵에 알림 보내기
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>고른 샵 {count}곳 원장님에게 알림을 보낼까요?</DialogTitle>
            <DialogDescription>
              원장님마다 알림함에 들어가고, 푸시 알림을 켜 둔 기기로도 가요. 샵마다 알림 보내기
              기록에 남아요.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">
            {names}
            {more > 0 ? ` 외 ${more}곳` : ''}
          </p>
          {recent > 0 ? (
            <p className="text-sm">
              이 중 <span className="font-medium">{recent}곳</span>은 최근 {INACTIVE_SHOP_DAYS}일
              안에 알림을 받았어요.
            </p>
          ) : null}
          <NoticeFields value={notice} onChange={setNotice} disabled={pending} />
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? '보내는 중…' : `${count}곳에 보내기`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import type { NoticeAudience } from '@/db/schema/notifications';
import { createNotice } from '@/server/notices/admin';
import { NOTICE_AUDIENCE_LABELS, NOTICE_AUDIENCE_OPTIONS } from '@/server/notices/rules';
import {
  NOTICE_BANNER_DAYS_DEFAULT,
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BANNER_DAYS_MIN,
  NOTICE_BODY_MAX,
  NOTICE_TITLE_MAX,
} from '@/server/policy/notices';

import { type SendTicket, sendTicketFor } from '../notify/send-ticket';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

const DAY_OPTIONS = Array.from(
  { length: NOTICE_BANNER_DAYS_MAX - NOTICE_BANNER_DAYS_MIN + 1 },
  (_, index) => NOTICE_BANNER_DAYS_MIN + index,
);

// [새 공지] (A-107). 제목·본문·대상·띠 기간을 받아 쓴다. 쓰면 대상 계정의 알림함에 바로 들어가고 띠가 보여서,
// 쓴 뒤에는 고칠 수 없다고 창 안에 알린다. 결과(알림함에 넣은 계정 수)는 창 안에 보여 주고 [닫기]를 누를 때 목록을 새로 읽는다.
// 결과를 받지 못하고 같은 글을 다시 올리면 같은 번호로 불러서 공지가 두 번 가지 않는다. 글을 바꾸면 새 공지다
export function NewNoticeAction() {
  const refresh = useRefresh();
  const titleId = useId();
  const bodyId = useId();
  const audienceId = useId();
  const daysId = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<NoticeAudience>('all');
  const [bannerDays, setBannerDays] = useState(NOTICE_BANNER_DAYS_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);
  // 결과를 받지 못했으면 창을 닫을 때 목록을 새로 읽어서, 올라갔는지 바로 볼 수 있게 한다
  const unknown = useRef(false);

  function submit() {
    setError(null);
    const notice = { title, body, audience, bannerDays };
    ticket.current = sendTicketFor(ticket.current, notice);
    const noticeId = ticket.current.sendId;
    startTransition(async () => {
      try {
        const result = await createNotice({ ...notice, noticeId });
        unknown.current = false;
        if (result.ok) {
          setDone(
            `공지를 올렸어요. 알림함 ${result.data.inboxCount.toLocaleString('ko-KR')}명에게 들어갔고, 띠는 ${bannerDays}일 동안 보여요.`,
          );
        } else if (result.error.code === 'ALREADY_POSTED') {
          setDone(result.error.message);
        } else {
          setError(result.error.message);
        }
      } catch {
        unknown.current = true;
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
    if (done) {
      ticket.current = null;
      setDone(null);
      setTitle('');
      setBody('');
      setAudience('all');
      setBannerDays(NOTICE_BANNER_DAYS_DEFAULT);
    }
    if (done || unknown.current) {
      unknown.current = false;
      void refresh();
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>새 공지</Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>새 공지</DialogTitle>
            <DialogDescription>
              올리면 대상 계정의 알림함에 &quot;[공지] 제목&quot;으로 들어가고(푸시 알림은 가지
              않아요), 고객·원장님 화면 위 띠로 보여요. 올린 뒤에는 고칠 수 없어요. 틀렸으면 띠를
              내리고 새로 써 주세요.
            </DialogDescription>
          </DialogHeader>
          {done ? (
            <p role="status" className="text-sm">
              {done}
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={titleId}>제목</Label>
                <Input
                  id={titleId}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={NOTICE_TITLE_MAX}
                  placeholder="예: 12월 6일 새벽 2시~4시 점검 안내"
                />
                <p className="text-xs text-muted-foreground">
                  {Array.from(title.trim()).length}/{NOTICE_TITLE_MAX}자
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={bodyId}>본문</Label>
                <Textarea
                  id={bodyId}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  maxLength={NOTICE_BODY_MAX}
                  rows={6}
                />
                <p className="text-xs text-muted-foreground">
                  {Array.from(body.trim()).length.toLocaleString('ko-KR')}/
                  {NOTICE_BODY_MAX.toLocaleString('ko-KR')}자. 알림함에는 앞부분만 보이고, 누르면
                  본문 전체가 열려요.
                </p>
              </div>
              <div className="flex flex-wrap gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor={audienceId}>대상</Label>
                  <NativeSelect
                    id={audienceId}
                    value={audience}
                    onChange={(event) => setAudience(event.target.value as NoticeAudience)}
                  >
                    {NOTICE_AUDIENCE_OPTIONS.map((item) => (
                      <option key={item} value={item}>
                        {NOTICE_AUDIENCE_LABELS[item]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={daysId}>띠 기간</Label>
                  <NativeSelect
                    id={daysId}
                    value={String(bannerDays)}
                    onChange={(event) => setBannerDays(Number(event.target.value))}
                  >
                    {DAY_OPTIONS.map((days) => (
                      <option key={days} value={days}>
                        {days}일
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {done ? (
              <Button onClick={close}>닫기</Button>
            ) : (
              <>
                <Button variant="outline" onClick={close} disabled={pending}>
                  취소
                </Button>
                <Button
                  onClick={submit}
                  disabled={pending || title.trim() === '' || body.trim() === ''}
                >
                  올리기
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

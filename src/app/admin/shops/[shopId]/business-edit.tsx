'use client';

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DigitInput } from '@/components/ui/digit-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import { BUSINESS_NUMBER_INPUT } from '@/lib/business-number';
import { BUSINESS_DOC_ALLOWED_TYPES, UPLOAD_MAX_BYTES } from '@/server/policy';
import type { AdminBusinessFieldErrors } from '@/server/shops/business-info';
import { uploadToSignedUrl } from '@/server/storage/browser';
import { createAdminBusinessDocUploadUrl } from '@/server/storage/upload';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';

import { updateBusinessInfoAction } from './actions';
import {
  type BusinessEditValues,
  initialForm,
  isDocRejected,
  withLatest,
} from './business-edit-form';
import { RefreshButton } from './refresh-button';

// 승인된 샵의 사업자 정보 수정(#50 4장, W18). 원장님이 카카오톡 채널로 보낸 내용을 운영자가 확인하고 고친다.
// 저장하면 서버 함수가 화면을 새로 읽게 해서 사업자 정보 칸이 새 값으로 바뀐다.
// 창을 연 때의 값을 저장할 때 같이 보내서, 그사이 다른 운영자가 고친 칸을 예전 값으로 되돌리지 않는다(OPS-59).
// 막히면 새로고침하라고 알리고, 새로고침 버튼을 누르면 바뀐 칸만 새 값으로 바꾼다(적던 다른 칸은 남긴다).
export function BusinessEdit({ shopId, current }: { shopId: string; current: BusinessEditValues }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => initialForm(current));
  // 창에 채운 값의 바탕. 화면이 새로 읽혀 current가 바뀌어도 창을 연 때의 값을 그대로 보낸다
  const [seen, setSeen] = useState(current);
  // 그사이 값이 바뀌어 막혔을 때 서버가 알려 준 지금 값. 있으면 [취소] 자리에 새로고침 버튼을 둔다
  const [latest, setLatest] = useState<BusinessEditValues | null>(null);
  const [docName, setDocName] = useState<string | null>(null);
  // 파일 칸을 비울 때 바꾼다(파일 칸의 값은 코드로 비울 수 없어 새로 그린다)
  const [docInputKey, setDocInputKey] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<AdminBusinessFieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, startTransition] = useTransition();
  // 화면을 새로 읽는 중. 창을 여는 버튼만 잠근다. 다 읽기 전에 열면 예전 값이 채워진다
  const [refreshing, startRefresh] = useTransition();
  const refresh = useRefresh();

  function openDialog() {
    setForm(initialForm(current));
    setSeen(current);
    setLatest(null);
    setDocName(null);
    setFieldErrors({});
    setMessage(null);
    setOpen(true);
  }

  /** 창 뒤의 사업자 정보 칸도 지금 값으로 바꾼다 */
  function refreshPage() {
    startRefresh(async () => {
      await refresh();
    });
  }

  /** 창을 닫는다. 막힌 채였으면 화면을 새로 읽어서, 다시 열 때 지금 값으로 채운다 */
  function close() {
    setOpen(false);
    if (latest) refreshPage();
  }

  /** 새로고침 버튼: 창은 열어 두고 그사이 바뀐 칸만 새 값으로 바꾼다 */
  function showLatest(values: BusinessEditValues) {
    setForm((prev) => withLatest(prev, seen, values));
    setSeen(values);
    setLatest(null);
    setMessage(null);
    refreshPage();
  }

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  /** 올리지 못한 파일은 칸에서 비운다. 그대로 두면 같은 파일을 다시 골라도 브라우저가 알려 주지 않는다 */
  function uploadFailed(text: string) {
    setMessage(text);
    setDocInputKey((key) => key + 1);
  }

  async function chooseDoc(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (!(BUSINESS_DOC_ALLOWED_TYPES as readonly string[]).includes(file.type)) {
      setMessage('JPG·PNG·WEBP 사진이나 PDF만 올릴 수 있어요');
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setMessage(`${UPLOAD_MAX_BYTES / 1_000_000}MB 이하 파일만 올릴 수 있어요`);
      return;
    }
    setUploading(true);
    try {
      const signed = await createAdminBusinessDocUploadUrl({
        shopId,
        contentType: file.type,
        size: file.size,
      });
      if (!signed.ok) {
        uploadFailed(signed.error.message);
        return;
      }
      const uploaded = await uploadToSignedUrl({
        bucket: 'business-docs',
        path: signed.data.path,
        token: signed.data.token,
        file,
      });
      if (!uploaded.ok) {
        uploadFailed(uploaded.error.message);
        return;
      }
      set('businessDocPath', uploaded.data.path);
      setDocName(file.name);
    } catch {
      uploadFailed('파일을 올리지 못했어요. 인터넷 연결을 확인하고 다시 골라 주세요.');
    } finally {
      setUploading(false);
    }
  }

  function save() {
    setMessage(null);
    setFieldErrors({});
    startTransition(async () => {
      try {
        const result = await updateBusinessInfoAction(shopId, form, seen);
        if (result.ok) {
          setOpen(false);
          return;
        }
        if (isDocRejected(result.error.code)) {
          // 그대로 두면 받지 않는 파일을 계속 보내고, 같은 이름으로 고친 파일을 다시 골라도 브라우저가 알려 주지 않는다
          set('businessDocPath', seen.businessDocPath);
          setDocName(null);
          setDocInputKey((key) => key + 1);
        }
        // 뒷자리를 가린 뒤에 막혔으면 처음 올린 파일은 지워졌다. 다시 저장할 때 가린 파일을 보낸다
        if (result.error.docPath) set('businessDocPath', result.error.docPath);
        if (result.error.latest) {
          setLatest({
            ...result.error.latest,
            businessDocPath: result.error.latest.businessDocPath ?? '',
          });
        }
        setFieldErrors(result.error.fieldErrors ?? {});
        setMessage(result.error.message);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  const busy = pending || uploading;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={pending || refreshing}
        onClick={openDialog}
      >
        사업자 정보 수정
      </Button>

      <Dialog open={open} onOpenChange={(next) => (busy || next ? null : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>사업자 정보 수정</DialogTitle>
            <DialogDescription>
              원장님이 보낸 새 사업자등록증으로 내용을 확인한 뒤 고쳐 주세요. 사업자등록번호를
              바꾸면 정산 지급을 위한 셀러 등록을 다시 해야 해요.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <Field id="business-name" label="상호" error={fieldErrors.businessName}>
              <Input
                id="business-name"
                value={form.businessName}
                onChange={(event) => set('businessName', event.target.value)}
              />
            </Field>
            <Field id="representative-name" label="대표자명" error={fieldErrors.representativeName}>
              <Input
                id="representative-name"
                value={form.representativeName}
                onChange={(event) => set('representativeName', event.target.value)}
              />
            </Field>
            <Field
              id="business-number"
              label="사업자등록번호"
              error={fieldErrors.businessRegistrationNumber}
            >
              <DigitInput
                id="business-number"
                rule={BUSINESS_NUMBER_INPUT}
                value={form.businessRegistrationNumber}
                onValueChange={(value) => set('businessRegistrationNumber', value)}
              />
            </Field>
            <Field id="opened-on" label="개업일자" error={fieldErrors.openedOn}>
              <Input
                id="opened-on"
                type="date"
                value={form.openedOn}
                onChange={(event) => set('openedOn', event.target.value)}
              />
            </Field>
            <Field
              id="business-doc"
              label="사업자등록증 (바꿀 때만)"
              error={fieldErrors.businessDocPath}
            >
              <Input
                key={docInputKey}
                id="business-doc"
                type="file"
                accept={BUSINESS_DOC_ALLOWED_TYPES.join(',')}
                disabled={busy}
                onChange={(event) => void chooseDoc(event.target.files?.[0])}
              />
              <p className="text-xs text-muted-foreground">
                {uploading
                  ? '올리는 중이에요…'
                  : docName
                    ? `새 등록증을 올렸어요: ${docName}`
                    : '고르지 않으면 지금 등록증을 그대로 둬요'}
              </p>
            </Field>
            <Field id="business-reason" label="변경 사유" error={fieldErrors.reason}>
              <Textarea
                id="business-reason"
                value={form.reason}
                onChange={(event) => set('reason', event.target.value)}
                placeholder="예: 11/10 카카오톡 문의, 상호 변경"
                rows={3}
              />
            </Field>
          </div>

          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {latest ? (
              <RefreshButton onClick={() => showLatest(latest)} disabled={busy} />
            ) : (
              <Button variant="outline" onClick={close} disabled={busy}>
                취소
              </Button>
            )}
            <Button onClick={save} disabled={busy || latest !== null || form.reason.trim() === ''}>
              저장하기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

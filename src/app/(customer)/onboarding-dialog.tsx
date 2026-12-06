'use client';

import { type CSSProperties, useRef, useState } from 'react';
import { cn } from 'cn';
import { getImageProps } from 'next/image';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

import {
  ONBOARDING_IMAGE_SIZE,
  ONBOARDING_IMAGES,
  type OnboardingImage,
} from './onboarding-images';
import { nextOnboardingStep, ONBOARDING_STEPS, previousOnboardingStep } from './onboarding-rules';

/** PC 그림으로 바꾸는 화면 너비(Tailwind md와 같다) */
const PC_MEDIA = '(min-width: 48rem)';
/**
 * 그림 칸이 화면에서 차지하는 너비. 브라우저가 알맞은 크기의 그림 파일을 고르는 데 쓴다.
 * PC는 창 안쪽 너비(max-w-xl 576px − 양쪽 여백 48px), 폰은 화면 너비 − 창 바깥 여백(2rem) − 창 안쪽 여백(3rem)
 */
const PC_SIZES = '528px';
const PHONE_SIZES = 'calc(100vw - 5rem)';
/** 그림 칸 비율은 그림 파일 크기(onboarding-images.ts)를 따라간다. 그림이 늦게 떠도 글이 밀리지 않는다 */
const PICTURE_BOX_STYLE = {
  '--onboarding-phone-ratio': `${ONBOARDING_IMAGE_SIZE.phone.width} / ${ONBOARDING_IMAGE_SIZE.phone.height}`,
  '--onboarding-pc-ratio': `${ONBOARDING_IMAGE_SIZE.pc.width} / ${ONBOARDING_IMAGE_SIZE.pc.height}`,
} as CSSProperties;

/** 장 하나의 그림. PC 그림과 폰 그림 중 화면 너비에 맞는 것 하나만 받는다(Next 문서 'Art direction') */
function StepPicture({ image, shown }: { image: OnboardingImage; shown: boolean }) {
  const pc = getImageProps({
    src: image.pc,
    alt: image.alt,
    sizes: PC_SIZES,
    ...ONBOARDING_IMAGE_SIZE.pc,
  }).props;
  const phone = getImageProps({
    src: image.phone,
    alt: image.alt,
    sizes: PHONE_SIZES,
    loading: 'eager',
    ...ONBOARDING_IMAGE_SIZE.phone,
  }).props;
  return (
    <picture className={shown ? 'block size-full' : 'hidden'}>
      <source media={PC_MEDIA} srcSet={pc.srcSet} sizes={pc.sizes} />
      {/* getImageProps로 만든 값이라 next/image처럼 크기를 줄여 받는다 */}
      <img {...phone} alt={image.alt} className="size-full object-cover" />
    </picture>
  );
}

/** 글 위의 그림 칸. 창을 열 때 네 장의 그림을 모두 받아 두고 지금 장만 보여 줘서, [다음]을 눌러도 그림이 바로 바뀐다 */
function StepPictures({ index }: { index: number }) {
  return (
    <div
      className="aspect-(--onboarding-phone-ratio) w-full overflow-hidden rounded-lg border bg-muted md:aspect-(--onboarding-pc-ratio)"
      style={PICTURE_BOX_STYLE}
    >
      {ONBOARDING_STEPS.map((item, i) => (
        <StepPicture key={item.key} image={ONBOARDING_IMAGES[item.key]} shown={i === index} />
      ))}
    </div>
  );
}

/**
 * 첫 로그인 안내 창(C-107). 4장을 [다음]으로 넘기고 마지막 장의 [시작하기]나 닫기(×)로 닫는다.
 * 고객 계정으로 처음 들어오면 저절로 열리고(onboarding-gate.tsx·onboarding-auto.tsx, 닫으면 본 시각을 남긴다),
 * 내 정보의 [안내 다시 보기]로 다시 연다(본 시각은 바꾸지 않는다).
 * 열 때마다 첫 장부터 보여 준다(부르는 쪽이 열 때 key를 바꾸지 않아도 되게 닫히면 첫 장으로 돌린다)
 */
export function OnboardingDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const step = ONBOARDING_STEPS[index];
  const next = nextOnboardingStep(index);
  const previous = previousOnboardingStep(index);

  function changeOpen(nextOpen: boolean) {
    if (!nextOpen) setIndex(0);
    onOpenChange(nextOpen);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {/* 위를 비워 닫기(×)가 그림을 가리지 않게 한다. 키가 작은 화면에서는 창 안에서 스크롤한다 */}
      <DialogContent className="gap-5 overflow-y-auto p-6 pt-10 sm:max-w-md md:max-w-xl">
        <div className="flex flex-col items-center gap-4 pt-2 text-center">
          <StepPictures index={index} />
          <p className="text-xs font-medium text-muted-foreground">
            <span className="sr-only">안내 </span>
            {index + 1} / {ONBOARDING_STEPS.length}
          </p>
          <DialogTitle className="text-lg leading-snug font-bold">{step.title}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              {step.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </DialogDescription>
          {step.bullets.length > 0 ? (
            <ul className="flex w-full flex-col gap-1 rounded-xl bg-muted p-3 text-left text-sm">
              {step.bullets.map((line) => (
                <li key={line}>- {line}</li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* 몇 번째 장인지 점으로도 보여 준다(글자 "1 / 4"가 같은 뜻이라 화면 읽기에서는 뺀다) */}
        <div className="flex justify-center gap-1.5" aria-hidden>
          {ONBOARDING_STEPS.map((item, i) => (
            <span
              key={item.key}
              className={cn(
                'h-1.5 rounded-full transition-all',
                i === index ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/30',
              )}
            />
          ))}
        </div>

        {/* 키보드로 넘길 때 초점이 창 밖으로 빠지지 않게 한다(12/6 점검). [다음]·[시작하기]는 한 버튼의 글자만 바꾸고,
            첫 장으로 돌아가 [이전]이 사라지면 초점을 그 버튼으로 옮긴다 */}
        <div className="flex gap-2">
          {previous !== null ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-11 flex-1"
              onClick={() => {
                if (previousOnboardingStep(previous) === null) mainButtonRef.current?.focus();
                setIndex(previous);
              }}
            >
              이전
            </Button>
          ) : null}
          <Button
            ref={mainButtonRef}
            type="button"
            size="lg"
            className="h-11 flex-[2]"
            onClick={() => (next !== null ? setIndex(next) : changeOpen(false))}
          >
            {next !== null ? '다음' : '시작하기'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

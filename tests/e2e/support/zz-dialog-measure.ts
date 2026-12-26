// 임시(check 브랜치에서만 쓴다. PR에 넣지 않는다, #1012 가18): 모든 E2E에서 창이 열릴 때마다 창 안 넘침을 재서
// 로그에 "[창-측정] 프로젝트 {…}"로 남긴다. spec의 `from '@playwright/test'`를 이 파일로 바꿔서 쓴다
import { test as base } from '@playwright/test';

export * from '@playwright/test';

function measureInPage() {
  const w = window as unknown as {
    __dialogMeasureInstalled?: boolean;
    __dialogMeasureReport?: (row: unknown) => void;
    __dialogMeasureRows?: unknown[];
  };
  if (window.top !== window || w.__dialogMeasureInstalled) return;
  w.__dialogMeasureInstalled = true;
  w.__dialogMeasureRows = [];
  const RING = 3;
  const lastSignature = new WeakMap<Element, string>();
  const timers = new WeakMap<Element, number>();

  function clipParent(node: Element, root: Element): Element {
    for (let p = node.parentElement; p && p !== root; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return p;
    }
    return root;
  }
  function label(el: Element) {
    const h = el as HTMLElement;
    const text = (
      h.getAttribute('aria-label') ||
      h.innerText ||
      h.getAttribute('placeholder') ||
      ''
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 14);
    return `${el.tagName.toLowerCase()} "${text}"`;
  }
  function measure(root: HTMLElement) {
    if (!root.isConnected || root.getAttribute('data-state') !== 'open') return;
    const r = root.getBoundingClientRect();
    if (r.width === 0) return;
    const v = root.scrollHeight - root.clientHeight;
    const x = root.scrollWidth - root.clientWidth;
    const inner: string[] = [];
    const edge: string[] = [];
    for (const d of root.querySelectorAll('*')) {
      const cs = getComputedStyle(d);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const dr = d.getBoundingClientRect();
      if (dr.width === 0 && dr.height === 0) continue;
      const scrollsY = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
      const scrollsX = cs.overflowX === 'auto' || cs.overflowX === 'scroll';
      if (scrollsY && d.scrollHeight > d.clientHeight + 1)
        inner.push(`${d.tagName.toLowerCase()} 세로 ${d.clientHeight}/${d.scrollHeight}`);
      if (scrollsX && d.scrollWidth > d.clientWidth + 1 && cs.scrollbarWidth !== 'none')
        inner.push(`${d.tagName.toLowerCase()} 가로 ${d.clientWidth}/${d.scrollWidth}`);
      if (clipParent(d, root) !== root) continue;
      if (cs.position === 'absolute' && cs.clip !== 'auto') continue; // 글자만 읽어 주는 것(sr-only)
      const focusable = d.matches(
        'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
      );
      const pad = focusable ? RING : 0;
      const outX = Math.max(r.left - (dr.left - pad), dr.right + pad - r.right);
      const outY = v > 1 ? 0 : Math.max(r.top - (dr.top - pad), dr.bottom + pad - r.bottom);
      if (outX > 0.5 || outY > 0.5) edge.push(`${label(d)} ${Math.round(Math.max(outX, outY))}px`);
    }
    const title = (root.querySelector('[data-slot=dialog-title]')?.textContent ?? '')
      .trim()
      .slice(0, 40);
    const row = {
      p: location.pathname.replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        ':id',
      ),
      t: title,
      size: `${window.innerWidth}x${window.innerHeight}`,
      h: `${Math.round(r.height)}/${root.scrollHeight}`,
      v,
      x,
      oy: getComputedStyle(root).overflowY,
      inner,
      edge: edge.slice(0, 5),
    };
    const signature = JSON.stringify({ ...row, h: undefined });
    if (lastSignature.get(root) === signature) return;
    lastSignature.set(root, signature);
    w.__dialogMeasureRows?.push(row);
    w.__dialogMeasureReport?.(row);
  }
  const seen = new WeakSet<Element>();
  // E2E는 창을 열자마자 누르고 닫기도 해서, 새 창은 생긴 그 자리(DOM이 바뀐 직후)에서 바로 잰다.
  // 높이·넓이 비교(v·x)는 여는 움직임 중에도 맞다. 내용이 멈춘 뒤(0.45초) 한 번 더 재고, 같은 결과는 한 번만 남긴다
  new MutationObserver(() => {
    for (const root of document.querySelectorAll<HTMLElement>(
      '[data-slot=dialog-content][data-state=open]',
    )) {
      if (!seen.has(root)) {
        seen.add(root);
        measure(root);
      }
      const old = timers.get(root);
      if (old) clearTimeout(old);
      timers.set(
        root,
        window.setTimeout(() => measure(root), 450),
      );
    }
  }).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-state', 'class', 'style'],
  });
}

export const test = base.extend<{ dialogMeasure: void }>({
  dialogMeasure: [
    async ({ context }, use, testInfo) => {
      await context.exposeBinding('__dialogMeasureReport', (_source, row: unknown) => {
        console.log(`[창-측정] ${testInfo.project.name} ${JSON.stringify(row)}`);
      });
      await context.addInitScript(measureInPage);
      await use();
    },
    { auto: true },
  ],
});

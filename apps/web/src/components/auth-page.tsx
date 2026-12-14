import { type ReactNode, useEffect, useRef } from "react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { useDocumentTitle } from "@/lib/document-title";

export const authPrimaryAction = "hover:bg-primary/95 active:bg-primary/90";

export function AuthPage({ title, heading, children }: { title: string; heading?: string; children: ReactNode }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  useDocumentTitle(title);
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  const wordmark = (
    <span className="flex items-center gap-3 text-3xl leading-none font-extrabold tracking-[-0.03em]" translate="no">
      <BrandMark className="size-10" />
      NeoReport
    </span>
  );

  return (
    <>
      <a
        href="#inhalt"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
        className="sr-only z-20 touch-manipulation rounded-lg bg-card text-sm font-semibold hover:bg-muted focus:not-sr-only focus:fixed focus:top-[max(--spacing(4),env(safe-area-inset-top))] focus:left-[max(--spacing(4),env(safe-area-inset-left))] focus:flex focus:items-center focus:px-3 focus:py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid active:bg-foreground/10 pointer-coarse:focus:min-h-11"
      >
        Zum Inhalt springen
      </a>
      <ThemeToggle className="fixed top-[max(--spacing(4),env(safe-area-inset-top))] right-[max(--spacing(4),env(safe-area-inset-right))] z-10 touch-manipulation" />
      <main
        id="inhalt"
        ref={mainRef}
        tabIndex={-1}
        className="flex min-h-svh items-center justify-center pt-[max(--spacing(16),env(safe-area-inset-top))] pr-[max(--spacing(6),env(safe-area-inset-right))] pb-[max(--spacing(16),env(safe-area-inset-bottom))] pl-[max(--spacing(6),env(safe-area-inset-left))] outline-none"
      >
        <div className="flex w-full max-w-md min-w-0 flex-col gap-6 [&_button]:touch-manipulation [&_button[aria-busy=true]]:opacity-100">
          {heading && wordmark}
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-3xl leading-[1.2] font-bold tracking-[-0.03em] wrap-anywhere outline-none"
          >
            {heading ?? wordmark}
          </h1>
          {children}
        </div>
      </main>
    </>
  );
}

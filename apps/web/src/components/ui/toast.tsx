"use client";

import * as React from "react";
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { CheckIcon, CircleAlertIcon, InfoIcon, XIcon } from "lucide-react";

const manager = ToastPrimitive.createToastManager();

// WHY: an error must stay readable until dismissed; Base UI's 5 s default would hide it
const toast = {
  add(options: Parameters<typeof manager.add>[0]) {
    return manager.add(options.type === "error" ? { timeout: 0, ...options } : options);
  },
};

function ToastProvider({ ...props }: ToastPrimitive.Provider.Props) {
  return <ToastPrimitive.Provider {...props} />;
}

function ToastPortal({ ...props }: ToastPrimitive.Portal.Props) {
  return <ToastPrimitive.Portal data-slot="toast-portal" {...props} />;
}

function ToastViewport({ className, ...props }: ToastPrimitive.Viewport.Props) {
  return (
    <ToastPrimitive.Viewport
      data-slot="toast-viewport"
      aria-label="Benachrichtigungen"
      className={cn(
        "pointer-events-none fixed right-[max(--spacing(4),env(safe-area-inset-right))] bottom-[calc(88px+env(safe-area-inset-bottom))] left-[max(--spacing(4),env(safe-area-inset-left))] z-60 outline-none md:bottom-4 md:left-auto md:w-full md:max-w-sm",
        className,
      )}
      {...props}
    />
  );
}

function Toast({ className, ...props }: ToastPrimitive.Root.Props) {
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      className={cn(
        "group/toast pointer-events-auto absolute right-0 bottom-0 z-[calc(1000-var(--toast-index))] w-full origin-bottom rounded-lg border bg-card text-card-foreground shadow-lg outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "[--gap:0.75rem] [--height:var(--toast-frontmost-height,var(--toast-height))] [--offset-y:calc(var(--toast-offset-y)*-1+calc(var(--toast-index)*var(--gap)*-1))] [--peek:0.75rem] [--scale:calc(max(0,1-(var(--toast-index)*0.1)))] [--shrink:calc(1-var(--scale))]",
        "h-(--height) [transform:translateY(calc(0px-(var(--toast-index)*var(--peek))-(var(--shrink)*var(--height))))_scale(var(--scale))]",
        "after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
        "data-expanded:h-(--toast-height) data-expanded:[transform:translateY(var(--offset-y))] data-limited:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function ToastContent({ className, ...props }: ToastPrimitive.Content.Props) {
  return (
    <ToastPrimitive.Content
      data-slot="toast-content"
      className={cn(
        "grid h-full grid-cols-[auto_1fr_auto] items-start gap-x-2.5 overflow-hidden p-4 data-behind:opacity-0 data-expanded:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
  return <ToastPrimitive.Title data-slot="toast-title" className={cn("text-sm font-semibold", className)} {...props} />;
}

function ToastDescription({ className, ...props }: ToastPrimitive.Description.Props) {
  return (
    <ToastPrimitive.Description
      data-slot="toast-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

const closeButton = <Button variant="ghost" size="icon" />;

function ToastClose({ className, children, render = closeButton, ...props }: ToastPrimitive.Close.Props) {
  return (
    <ToastPrimitive.Close
      data-slot="toast-close"
      aria-label="Schließen"
      // WHY: Base UI hides the close button from assistive tech while the stack is collapsed, though it stays visible and focusable
      aria-hidden={false}
      // WHY: a clicked close button would take focus and drop it to body once the toast unmounts
      onMouseDown={(event) => event.preventDefault()}
      render={render}
      className={cn("-mt-2 -mr-2 text-muted-foreground hover:text-foreground", className)}
      {...props}
    >
      {children ?? <XIcon aria-hidden="true" />}
    </ToastPrimitive.Close>
  );
}

const toastIcons: Record<string, React.ReactNode> = {
  error: <CircleAlertIcon className="text-destructive" aria-hidden="true" />,
  success: <CheckIcon className="text-success" aria-hidden="true" />,
  info: <InfoIcon className="text-foreground" aria-hidden="true" />,
};

function ToastIcon({ type }: { type: string | undefined }) {
  const icon = type ? toastIcons[type] : undefined;
  if (!icon) return null;

  return (
    <span data-slot="toast-icon" className="mt-0.5 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4">
      {icon}
    </span>
  );
}

function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager();

  return toasts.map((toastItem) => (
    <Toast key={toastItem.id} toast={toastItem}>
      <ToastContent>
        <ToastIcon type={toastItem.type} />
        <div className="col-start-2 flex min-w-0 flex-col gap-0.5">
          <ToastTitle />
          <ToastDescription />
        </div>
        <ToastClose />
      </ToastContent>
    </Toast>
  ));
}

function Toaster({ children, toastManager = manager, ...props }: ToastPrimitive.Provider.Props) {
  return (
    <ToastProvider toastManager={toastManager} {...props}>
      {children}
      <ToastPortal>
        <ToastViewport>
          <ToastList />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  );
}

const createToastManager = ToastPrimitive.createToastManager;
const useToastManager = ToastPrimitive.useToastManager;

export {
  Toaster,
  Toast,
  ToastClose,
  ToastContent,
  ToastDescription,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  createToastManager,
  toast,
  useToastManager,
};

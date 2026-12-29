"use client";

import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type ToastVariant = "success" | "error" | "warning" | "info";

type ToastItem = {
  id: number;
  message: string;
  variant: ToastVariant;
};

type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
};

interface FeedbackContextValue {
  notify: (message: string, variant?: ToastVariant) => void;
  confirmAction: (options: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackContextValue>({
  notify: () => {},
  confirmAction: async () => false,
});

export function useFeedback() {
  return useContext(FeedbackContext);
}

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, variant: ToastVariant = "info") => {
    const id = nextIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, variant === "error" ? 6000 : 3800);
  }, []);

  const confirmAction = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  const closeConfirm = (result: boolean) => {
    const resolver = resolverRef.current;
    resolverRef.current = null;
    setConfirmState(null);
    if (resolver) resolver(result);
  };

  return (
    <FeedbackContext.Provider value={{ notify, confirmAction }}>
      {children}

      {/* 非ブロッキング通知（Toast） */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none print:hidden"
      >
        {toasts.map((toast) => {
          const styleMap: Record<ToastVariant, string> = {
            success: "bg-emerald-50 border-emerald-300 text-emerald-900",
            error: "bg-red-50 border-red-300 text-red-900",
            warning: "bg-amber-50 border-amber-300 text-amber-900",
            info: "bg-slate-50 border-slate-300 text-slate-900",
          };
          const Icon =
            toast.variant === "success"
              ? CheckCircle2
              : toast.variant === "error"
                ? XCircle
                : toast.variant === "warning"
                  ? AlertTriangle
                  : Info;
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 shadow-lg text-sm font-bold whitespace-pre-line ${styleMap[toast.variant]}`}
            >
              <Icon className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 leading-snug">{toast.message}</div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="opacity-60 hover:opacity-100"
                aria-label="通知を閉じる"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>

      {/* 確認ダイアログ */}
      <Dialog
        open={confirmState !== null}
        onOpenChange={(open) => {
          if (!open) closeConfirm(false);
        }}
      >
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-800">
              {confirmState?.title || "確認"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed py-1">
            {confirmState?.message}
          </p>
          <DialogFooter className="flex gap-2 mt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => closeConfirm(false)}
              className="flex-1 sm:flex-none"
            >
              {confirmState?.cancelLabel || "キャンセル"}
            </Button>
            <Button
              type="button"
              onClick={() => closeConfirm(true)}
              className={`flex-1 sm:flex-none font-bold text-white ${
                confirmState?.destructive
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-blue-600 hover:bg-blue-700"
              }`}
            >
              {confirmState?.confirmLabel || "実行する"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FeedbackContext.Provider>
  );
}

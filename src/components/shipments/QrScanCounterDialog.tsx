"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
} from "lucide-react";
import { displayToPcs, formatCsAndP, pcsToDisplay } from "@/lib/bom-calculator";
import { parseLotFromQrText } from "@/lib/erp-extensions";
import type { ShipmentOrderGroup, ShipmentProductStock } from "@/components/shipments/types";

type DetectedBarcode = { rawValue?: string };
type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
};
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function playTone(kind: "ok" | "warn" | "error") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = kind === "error" ? "sawtooth" : "sine";
    osc.frequency.value = kind === "ok" ? 960 : kind === "warn" ? 560 : 240;
    gain.gain.value = 0.08;
    osc.start();
    osc.stop(ctx.currentTime + (kind === "error" ? 0.25 : 0.1));
  } catch {
    // 音再生不可端末は無視
  }
}

/**
 * 段ボール・パレット札のQRを読み取るたびに該当ロットの出荷数量を自動カウントアップするダイアログ（#4）。
 */
export function QrScanCounterDialog({
  open,
  onOpenChange,
  selectedGroup,
  groupedStocks,
  currentInputs,
  onApplyInputs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedGroup: ShipmentOrderGroup | null;
  groupedStocks: Record<string, ShipmentProductStock[]>;
  currentInputs: Record<string, { cs: number | ""; p: number | "" }>;
  onApplyInputs: (nextInputs: Record<string, { cs: number | ""; p: number | "" }>) => void;
}) {
  const [countsByStockId, setCountsByStockId] = useState<Record<string, number>>({});
  const [stepCs, setStepCs] = useState<number>(1);
  const [manualInput, setManualInput] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMsg, setCameraMsg] = useState("");
  const [banner, setBanner] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(
    null,
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const prevOpenRef = useRef(false);

  // ダイアログを開いたとき現在の入力ケース数を初期値として取り込む
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const initial: Record<string, number> = {};
      Object.entries(currentInputs).forEach(([stockId, val]) => {
        const cs = Number(val?.cs) || 0;
        if (cs > 0) initial[stockId] = cs;
      });
      const timer = window.setTimeout(() => {
        setCountsByStockId(initial);
        setBanner(null);
        setManualInput("");
      }, 0);
      prevOpenRef.current = true;
      return () => window.clearTimeout(timer);
    }
    if (!open) {
      prevOpenRef.current = false;
    }
  }, [open, currentInputs]);

  const stockLookupByLot = useMemo(() => {
    const map = new Map<string, ShipmentProductStock>();
    for (const stocks of Object.values(groupedStocks)) {
      for (const stock of stocks) {
        map.set(stock.lot_code.trim(), stock);
      }
    }
    return map;
  }, [groupedStocks]);

  const handleScanRaw = useCallback(
    (rawText: string) => {
      const lotCode = parseLotFromQrText(rawText);
      if (!lotCode) return;

      const stock = stockLookupByLot.get(lotCode);
      if (!stock) {
        playTone("error");
        setBanner({
          kind: "error",
          text: `NG: Lot「${lotCode}」はこの受注の対象製品在庫に存在しません`,
        });
        return;
      }

      const unitPerCs = stock.products?.unit_per_cs || 24;
      const maxCs = Math.floor(stock.total_pieces / unitPerCs);

      setCountsByStockId((prev) => {
        const current = prev[stock.id] ?? 0;
        const next = current + stepCs;
        if (next > maxCs) {
          playTone("warn");
          setBanner({
            kind: "warn",
            text: `在庫上限: Lot「${lotCode}」の最大出荷可能数は ${maxCs} c/s です（現在 ${current} c/s）`,
          });
          return prev;
        }
        playTone("ok");
        setBanner({
          kind: "ok",
          text: `OK: ${lotCode} +${stepCs} c/s（合計 ${next} c/s）`,
        });
        return { ...prev, [stock.id]: next };
      });
    },
    [stockLookupByLot, stepCs],
  );

  // カメラ QR 連続スキャン
  useEffect(() => {
    if (!open || !cameraActive) return;

    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const start = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraMsg("このブラウザはカメラ起動に対応していません。手入力/USBスキャナをご利用ください。");
        return;
      }
      const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
        .BarcodeDetector;
      if (!ctor) {
        setCameraMsg("この端末はQR自動読取（BarcodeDetector）非対応です。手入力欄をご利用ください。");
        return;
      }

      try {
        setCameraMsg("カメラ起動中... 箱やパレットのQRを順に映してください");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setCameraMsg("連続読取中（同じQRは1.2秒間隔で加算されます）");

        const detector = new ctor({ formats: ["qr_code", "code_128", "ean_13"] });
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              const raw = codes[0]?.rawValue?.trim();
              if (raw) {
                const now = Date.now();
                if (raw !== lastScanRef.current.value || now - lastScanRef.current.at > 1200) {
                  lastScanRef.current = { value: raw, at: now };
                  handleScanRaw(raw);
                }
              }
            }
          } catch {
            // フレーム検出エラーは無視
          }
          rafId = window.requestAnimationFrame(() => void tick());
        };
        rafId = window.requestAnimationFrame(() => void tick());
      } catch (err) {
        console.error("Scan counter camera error:", err);
        setCameraMsg("カメラの許可がありません。手入力またはUSBバーコードスキャナをご利用ください。");
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [open, cameraActive, handleScanRaw]);

  const handleAdjustStock = (stockId: string, delta: number, maxCs: number) => {
    setCountsByStockId((prev) => {
      const next = Math.max(0, Math.min(maxCs, (prev[stockId] ?? 0) + delta));
      const updated = { ...prev };
      if (next === 0) delete updated[stockId];
      else updated[stockId] = next;
      return updated;
    });
  };

  const handleApply = () => {
    const nextInputs: Record<string, { cs: number | ""; p: number | "" }> = {};
    for (const [stockId, val] of Object.entries(currentInputs)) {
      if ((Number(val?.p) || 0) > 0) {
        nextInputs[stockId] = { cs: "", p: val.p };
      }
    }
    for (const [stockId, cs] of Object.entries(countsByStockId)) {
      if (cs > 0) {
        nextInputs[stockId] = { cs, p: currentInputs[stockId]?.p ?? "" };
      }
    }
    onApplyInputs(nextInputs);
    setCameraActive(false);
    onOpenChange(false);
  };

  const totalCountedCs = Object.values(countsByStockId).reduce((sum, n) => sum + n, 0);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setCameraActive(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[96vw] max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 p-5 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <QrCode className="w-5 h-5 text-blue-600" />
            QR数量カウント登録（スキャン加算）
          </DialogTitle>
        </DialogHeader>

        {selectedGroup && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-xs">
              <div>
                <div className="font-black text-sm text-slate-900 dark:text-slate-100">
                  {selectedGroup.customerName}
                </div>
                {selectedGroup.customerOrderNo && (
                  <div className="text-slate-500">注番: {selectedGroup.customerOrderNo}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-600 dark:text-slate-300">1回の加算:</span>
                {[1, 5, 10].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setStepCs(v)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold border transition-colors ${
                      stepCs === v
                        ? "bg-blue-700 text-white border-blue-700"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-600"
                    }`}
                  >
                    +{v} c/s
                  </button>
                ))}
              </div>
            </div>

            {/* カメラ / 手入力 */}
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && manualInput.trim()) {
                      handleScanRaw(manualInput);
                      setManualInput("");
                    }
                  }}
                  placeholder="Lot番号またはQR文字列を入力（USBスキャナ対応）"
                  className="h-10 font-mono font-bold"
                />
                <Button
                  type="button"
                  onClick={() => {
                    if (!manualInput.trim()) return;
                    handleScanRaw(manualInput);
                    setManualInput("");
                  }}
                  className="h-10 bg-blue-700 hover:bg-blue-800 text-white font-bold shrink-0"
                >
                  +{stepCs} 加算
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCameraActive((prev) => !prev)}
                  className={`h-10 font-bold shrink-0 ${
                    cameraActive ? "border-red-300 text-red-700 bg-red-50" : "border-blue-300 text-blue-700"
                  }`}
                >
                  <Camera className="w-4 h-4 mr-1.5" />
                  {cameraActive ? "カメラ停止" : "カメラ"}
                </Button>
              </div>

              {cameraActive && (
                <div className="space-y-1">
                  <div className="relative overflow-hidden rounded-lg bg-slate-950 aspect-[16/9] max-h-56 flex items-center justify-center">
                    <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                    <div className="pointer-events-none absolute inset-6 border-2 border-emerald-400/80 rounded-lg" />
                  </div>
                  {cameraMsg && (
                    <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300 text-center">
                      {cameraMsg}
                    </p>
                  )}
                </div>
              )}

              {banner && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-bold flex items-center gap-2 ${
                    banner.kind === "ok"
                      ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                      : banner.kind === "warn"
                        ? "bg-amber-50 border-amber-300 text-amber-800"
                        : "bg-red-50 border-red-300 text-red-800"
                  }`}
                >
                  {banner.kind === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{banner.text}</span>
                </div>
              )}
            </div>

            {/* 製品・Lot別カウント進捗 */}
            <div className="space-y-3">
              {selectedGroup.items.map((order) => {
                const unitPerCs = order.products?.unit_per_cs || 24;
                const stocks = groupedStocks[order.product_id] ?? [];
                const orderDisp = pcsToDisplay(order.quantity, unitPerCs);
                const countedPcs = stocks.reduce(
                  (sum, s) =>
                    sum +
                    displayToPcs(
                      countsByStockId[s.id] ?? 0,
                      Number(currentInputs[s.id]?.p) || 0,
                      unitPerCs,
                    ),
                  0,
                );
                const remainPcs = Math.max(0, order.quantity - countedPcs);
                const countedDisp = pcsToDisplay(countedPcs, unitPerCs);
                const remainDisp = pcsToDisplay(remainPcs, unitPerCs);
                const isDone = remainPcs === 0;

                return (
                  <div
                    key={order.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden"
                  >
                    <div className="bg-slate-50 dark:bg-slate-800 px-3 py-2 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        <span className="font-mono text-blue-700 dark:text-blue-400 mr-1.5">
                          {order.product_id}
                        </span>
                        {order.products?.name}
                        {order.products?.variant_name && ` (${order.products.variant_name})`}
                      </div>
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="text-slate-500">
                          受注: {formatCsAndP(orderDisp.cs, orderDisp.p)}
                        </span>
                        <Badge
                          className={
                            isDone
                              ? "bg-emerald-100 text-emerald-800 border-none"
                              : "bg-blue-100 text-blue-800 border-none"
                          }
                        >
                          {isDone
                            ? `完了 ${formatCsAndP(countedDisp.cs, countedDisp.p)}`
                            : `現在 ${formatCsAndP(countedDisp.cs, countedDisp.p)} / 残 ${formatCsAndP(remainDisp.cs, remainDisp.p)}`}
                        </Badge>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {stocks.map((stock) => {
                        const maxCs = Math.floor(stock.total_pieces / unitPerCs);
                        const qty = countsByStockId[stock.id] ?? 0;
                        return (
                          <div
                            key={stock.id}
                            className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                              qty > 0 ? "bg-blue-50/40 dark:bg-blue-950/20" : "bg-white dark:bg-slate-900"
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-black text-slate-800 dark:text-slate-100 tracking-wider">
                                {stock.lot_code}
                              </span>
                              <span className="ml-2 text-slate-400 tabular-nums">
                                在庫 {maxCs} c/s
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={() => handleAdjustStock(stock.id, -1, maxCs)}
                                disabled={qty === 0}
                                className="h-7 w-7"
                                aria-label="1ケース減らす"
                              >
                                <Minus className="w-3 h-3" />
                              </Button>
                              <span className="w-16 text-center font-black text-sm tabular-nums text-slate-900 dark:text-slate-100">
                                {qty} c/s
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={() => handleAdjustStock(stock.id, 1, maxCs)}
                                disabled={qty >= maxCs}
                                className="h-7 w-7"
                                aria-label="1ケース増やす"
                              >
                                <Plus className="w-3 h-3" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                      {stocks.length === 0 && (
                        <div className="px-3 py-3 text-xs text-slate-400 text-center">
                          出荷可能な在庫がありません
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <DialogFooter className="mt-4 border-t pt-4 flex flex-col sm:flex-row gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setCountsByStockId({});
              setBanner(null);
            }}
            className="text-slate-500 font-bold"
          >
            <RotateCcw className="w-4 h-4 mr-1.5" /> リセット
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCameraActive(false);
                onOpenChange(false);
              }}
            >
              キャンセル
            </Button>
            <Button
              type="button"
              onClick={handleApply}
              className="bg-blue-700 hover:bg-blue-800 text-white font-bold"
            >
              この数量（計 {totalCountedCs} c/s）を反映
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

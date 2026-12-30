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
  QrCode,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { parseLotFromQrText } from "@/lib/erp-extensions";
import type { ShipmentOrderGroup, ShipmentProductStock } from "@/components/shipments/types";

type ScanLog = {
  id: number;
  lotCode: string;
  status: "ok" | "over" | "ng";
  message: string;
  time: string;
};

type ExpectedLot = {
  stockId: string;
  lotCode: string;
  productName: string;
  expectedCs: number;
  expectedP: number;
};

function playTone(type: "ok" | "ng") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type === "ok" ? "sine" : "sawtooth";
    osc.frequency.value = type === "ok" ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (type === "ok" ? 0.12 : 0.28));
  } catch {
    // 音が出せない環境では無視する
  }
}

export function QrInspectionDialog({
  open,
  onOpenChange,
  selectedGroup,
  groupedStocks,
  shipInputs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedGroup: ShipmentOrderGroup | null;
  groupedStocks: Record<string, ShipmentProductStock[]>;
  shipInputs: Record<string, { cs: number | ""; p: number | "" }>;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMessage, setCameraMessage] = useState("");
  const [manualInput, setManualInput] = useState("");
  const [scanCounts, setScanCounts] = useState<Record<string, number>>({});
  const [logs, setLogs] = useState<ScanLog[]>([]);
  const [lastResult, setLastResult] = useState<ScanLog | null>(null);

  const expectedLots = useMemo<ExpectedLot[]>(() => {
    if (!selectedGroup) return [];
    const list: ExpectedLot[] = [];
    for (const order of selectedGroup.items) {
      const stocks = groupedStocks[order.product_id] || [];
      for (const stock of stocks) {
        const input = shipInputs[stock.id];
        const cs = Number(input?.cs) || 0;
        const p = Number(input?.p) || 0;
        if (cs > 0 || p > 0) {
          list.push({
            stockId: stock.id,
            lotCode: stock.lot_code,
            productName: order.products?.name || order.product_id,
            expectedCs: cs,
            expectedP: p,
          });
        }
      }
    }
    return list;
  }, [selectedGroup, groupedStocks, shipInputs]);

  const handleScanValue = useCallback(
    (rawValue: string) => {
      const lotCode = parseLotFromQrText(rawValue);
      if (!lotCode) return;

      const matched = expectedLots.find(
        (item) => item.lotCode.toUpperCase() === lotCode.toUpperCase(),
      );
      const timeStr = new Date().toLocaleTimeString("ja-JP", { hour12: false });

      if (!matched) {
        const entry: ScanLog = {
          id: Date.now() + Math.random(),
          lotCode,
          status: "ng",
          message: `未引当ロット「${lotCode}」です。誤出荷の恐れがあるため確認してください。`,
          time: timeStr,
        };
        setLastResult(entry);
        setLogs((prev) => [entry, ...prev].slice(0, 12));
        playTone("ng");
        return;
      }

      setScanCounts((prev) => {
        const nextCount = (prev[matched.stockId] || 0) + 1;
        const isOver = matched.expectedCs > 0 && nextCount > matched.expectedCs;
        const entry: ScanLog = {
          id: Date.now() + Math.random(),
          lotCode: matched.lotCode,
          status: isOver ? "over" : "ok",
          message: isOver
            ? `「${matched.lotCode}」超過スキャン（${nextCount} / ${matched.expectedCs} c/s）`
            : `OK: ${matched.productName} / ${matched.lotCode}（${nextCount} / ${matched.expectedCs || 1} c/s）`,
          time: timeStr,
        };
        setLastResult(entry);
        setLogs((prevLogs) => [entry, ...prevLogs].slice(0, 12));
        playTone(isOver ? "ng" : "ok");
        return { ...prev, [matched.stockId]: nextCount };
      });
    },
    [expectedLots],
  );

  useEffect(() => {
    if (!open || !cameraActive) return;
    let stream: MediaStream | null = null;
    let rafId: number | null = null;
    let stopped = false;

    const timer = window.setTimeout(() => {
      void (async () => {
        type BarcodeDetectorCtor = new (opts: { formats: string[] }) => {
          detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
        const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
          .BarcodeDetector;
        if (!Detector || !navigator.mediaDevices?.getUserMedia) {
          setCameraMessage(
            "このブラウザはカメラQR読取に未対応です。USBバーコードリーダーまたは下の入力欄をご利用ください。",
          );
          return;
        }
        try {
          setCameraMessage("カメラ起動中... 現品票のQRコードを枠内に合わせてください。");
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment" },
          });
          if (stopped) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
          }
          const detector = new Detector({ formats: ["qr_code", "code_128", "ean_13"] });
          const scan = async () => {
            if (stopped || !videoRef.current) return;
            try {
              const codes = await detector.detect(videoRef.current);
              const val = codes.find((c) => c.rawValue)?.rawValue?.trim();
              if (val) {
                const now = Date.now();
                // 同一QRの連続誤カウントを防ぐ（1.5秒クールダウン）
                if (lastScanRef.current.value !== val || now - lastScanRef.current.at > 1500) {
                  lastScanRef.current = { value: val, at: now };
                  handleScanValue(val);
                }
              }
            } catch {
              // フレーム未準備時は次フレームへ
            }
            rafId = window.requestAnimationFrame(() => void scan());
          };
          rafId = window.requestAnimationFrame(() => void scan());
        } catch {
          setCameraMessage(
            "カメラの利用が許可されませんでした。ブラウザ設定を確認するか手入力をご利用ください。",
          );
        }
      })();
    }, 0);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [open, cameraActive, handleScanValue]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setCameraActive(false);
    }
    onOpenChange(nextOpen);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleScanValue(manualInput);
    setManualInput("");
  };

  const handleReset = () => {
    setScanCounts({});
    setLogs([]);
    setLastResult(null);
  };

  const allVerified =
    expectedLots.length > 0 &&
    expectedLots.every((lot) => {
      const target = lot.expectedCs > 0 ? lot.expectedCs : 1;
      return (scanCounts[lot.stockId] || 0) >= target;
    });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[95vw] max-w-lg max-h-[92vh] overflow-y-auto bg-white p-5 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-800">
            <QrCode className="w-5 h-5 text-indigo-600" />
            スマホQR 出荷検品モード（誤出荷防止）
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 mt-2">
          {expectedLots.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 font-bold">
              先に出荷数量を入力するか「FEFOで仮引当を提案」を押してから検品を開始してください。
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={cameraActive ? "outline" : "default"}
                  onClick={() => setCameraActive((prev) => !prev)}
                  className={
                    cameraActive
                      ? "font-bold border-slate-300"
                      : "bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                  }
                >
                  <Camera className="w-4 h-4 mr-1.5" />
                  {cameraActive ? "カメラを停止" : "カメラでQRをスキャン"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={handleReset}
                  className="text-slate-600 font-bold ml-auto"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" />
                  回数リセット
                </Button>
              </div>

              {cameraActive && (
                <div className="space-y-1.5">
                  <div className="overflow-hidden rounded-lg border-2 border-indigo-400 bg-black aspect-video">
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  </div>
                  {cameraMessage && (
                    <p className="text-[11px] text-slate-600">{cameraMessage}</p>
                  )}
                </div>
              )}

              <form onSubmit={handleManualSubmit} className="flex gap-2">
                <Input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="QRコード読取 / Lot番号を手入力してEnter"
                  className="h-10 font-mono text-sm"
                />
                <Button type="submit" className="h-10 px-4 font-bold bg-slate-800 text-white">
                  照合
                </Button>
              </form>

              {lastResult && (
                <div
                  className={`rounded-lg border p-3 text-xs font-bold flex items-start gap-2 ${
                    lastResult.status === "ok"
                      ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                      : lastResult.status === "over"
                        ? "bg-amber-50 border-amber-300 text-amber-800"
                        : "bg-red-50 border-red-300 text-red-800"
                  }`}
                >
                  {lastResult.status === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : lastResult.status === "over" ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{lastResult.message}</span>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="bg-slate-100 px-3 py-2 flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>引当ロット照合リスト</span>
                  {allVerified && (
                    <Badge className="bg-emerald-600 text-white border-none text-[10px]">
                      全ロット検品完了
                    </Badge>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {expectedLots.map((lot) => {
                    const count = scanCounts[lot.stockId] || 0;
                    const target = lot.expectedCs > 0 ? lot.expectedCs : 1;
                    const done = count >= target && (lot.expectedCs === 0 || count <= target);
                    const over = lot.expectedCs > 0 && count > lot.expectedCs;
                    return (
                      <div
                        key={lot.stockId}
                        className={`px-3 py-2.5 flex items-center justify-between text-xs ${
                          over
                            ? "bg-amber-50"
                            : done
                              ? "bg-emerald-50/70"
                              : "bg-white"
                        }`}
                      >
                        <div>
                          <div className="font-mono font-black text-sm text-slate-800">
                            {lot.lotCode}
                          </div>
                          <div className="text-[11px] text-slate-500">{lot.productName}</div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div
                            className={`font-black text-sm ${
                              over
                                ? "text-amber-700"
                                : done
                                  ? "text-emerald-700"
                                  : "text-slate-700"
                            }`}
                          >
                            {count} / {lot.expectedCs > 0 ? `${lot.expectedCs} c/s` : "端数のみ"}
                          </div>
                          {lot.expectedP > 0 && (
                            <div className="text-[10px] text-slate-500">
                              +{lot.expectedP} p
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {logs.length > 0 && (
                <div className="text-[11px] space-y-1 max-h-28 overflow-y-auto border-t pt-2">
                  {logs.map((entry) => (
                    <div
                      key={entry.id}
                      className={`flex justify-between gap-2 ${
                        entry.status === "ng"
                          ? "text-red-700 font-bold"
                          : entry.status === "over"
                            ? "text-amber-700 font-bold"
                            : "text-slate-600"
                      }`}
                    >
                      <span className="truncate">{entry.message}</span>
                      <span className="font-mono text-slate-400 shrink-0">{entry.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="mt-4 border-t pt-4">
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            className="w-full font-bold"
          >
            検品画面を閉じる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

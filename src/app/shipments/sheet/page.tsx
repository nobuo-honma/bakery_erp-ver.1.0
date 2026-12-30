"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Package,
  Printer,
  QrCode,
  Search,
  Truck,
} from "lucide-react";
import { formatCsAndP, pcsToDisplay } from "@/lib/bom-calculator";
import { parseLocalDate } from "@/lib/date-utils";
import {
  buildOrderShipmentSheetSummaries,
  buildShipmentSheetQrPayload,
  getOrderGroupPrefix,
  parseShipmentQrTarget,
  type OrderShipmentSheetSummary,
  type ShipmentQrTarget,
} from "@/lib/shipment-sheet";
import { ShipmentTicketQr } from "@/components/shipments/ShipmentTicketQr";
import type { ShipmentItem } from "@/components/shipments/types";

type DetectedBarcode = { rawValue?: string };
type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
};
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

const LOT_BAR_COLORS = [
  "bg-blue-600",
  "bg-emerald-600",
  "bg-amber-500",
  "bg-indigo-600",
  "bg-cyan-600",
  "bg-rose-500",
];

const LOT_DOT_COLORS = [
  "bg-blue-600",
  "bg-emerald-600",
  "bg-amber-500",
  "bg-indigo-600",
  "bg-cyan-600",
  "bg-rose-500",
];

const SHIPMENT_SELECT =
  "*, orders(product_id, quantity, desired_ship_date, planned_ship_date, customer_order_no, customers(name), products(name, variant_name, unit_per_cs))";

function formatDateTimeJa(dateStr: string): string {
  if (!dateStr) return "-";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatDateJa(dateStr: string): string {
  if (!dateStr) return "-";
  const d = parseLocalDate(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export default function ShipmentSheetPage() {
  const [queryInput, setQueryInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [summaries, setSummaries] = useState<OrderShipmentSheetSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [scannedLabel, setScannedLabel] = useState<string>("");
  const [origin, setOrigin] = useState<string>("");

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraMessage, setCameraMessage] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: "", at: 0 });

  const executeLookup = useCallback(async (target: ShipmentQrTarget, displayLabel?: string) => {
    setErrorMsg("");
    setScannedLabel(displayLabel || "");

    if (!isSupabaseConfigured) {
      setSummaries([]);
      setSelectedKey("");
      setErrorMsg("Supabaseが未接続のため、出荷管理表のデータを取得できません。");
      return;
    }

    setLoading(true);
    try {
      let rows: ShipmentItem[] = [];

      if (target.kind === "order") {
        // 注番一致する受注IDを取得し、紐付く全ロットの出荷実績を取得する
        const { data: ordData, error: ordError } = await supabase
          .from("orders")
          .select("id")
          .eq("customer_order_no", target.customerOrderNo);
        if (ordError) throw ordError;

        const orderIds = ((ordData ?? []) as Array<{ id: string }>).map((o) => o.id);
        if (orderIds.length === 0) {
          setSummaries([]);
          setSelectedKey("");
          setErrorMsg(`注番「${target.customerOrderNo}」に該当する受注が見つかりませんでした。`);
          return;
        }

        let shipQuery = supabase
          .from("shipments")
          .select(SHIPMENT_SELECT)
          .in("order_id", orderIds)
          .order("ship_date", { ascending: false });

        if (target.shipDate) {
          shipQuery = shipQuery
            .gte("ship_date", `${target.shipDate}T00:00:00`)
            .lte("ship_date", `${target.shipDate}T23:59:59`);
        }

        const { data: shipData, error: shipError } = await shipQuery;
        if (shipError) throw shipError;
        rows = (shipData ?? []) as ShipmentItem[];

        // 日付指定で見つからなかった場合は注番全体で再検索する
        if (rows.length === 0 && target.shipDate) {
          const { data: fallbackData, error: fallbackError } = await supabase
            .from("shipments")
            .select(SHIPMENT_SELECT)
            .in("order_id", orderIds)
            .order("ship_date", { ascending: false });
          if (fallbackError) throw fallbackError;
          rows = (fallbackData ?? []) as ShipmentItem[];
        }
      } else if (target.kind === "orderId") {
        const prefix = getOrderGroupPrefix(target.orderId);
        const safePrefix = prefix.replace(/[%_,]/g, "");
        let shipQuery = supabase
          .from("shipments")
          .select(SHIPMENT_SELECT)
          .ilike("order_id", `${safePrefix}%`)
          .order("ship_date", { ascending: false });

        if (target.shipDate) {
          shipQuery = shipQuery
            .gte("ship_date", `${target.shipDate}T00:00:00`)
            .lte("ship_date", `${target.shipDate}T23:59:59`);
        }

        const { data: shipData, error: shipError } = await shipQuery;
        if (shipError) throw shipError;
        rows = (shipData ?? []) as ShipmentItem[];
      } else {
        // Lot番号をスキャンした場合: そのLotが出荷された全受注を特定し、同じ受注に紐付く他ロットもまとめて展開する
        const { data: matchedLots, error: lotError } = await supabase
          .from("shipments")
          .select("order_id, ship_date, orders(customer_order_no)")
          .eq("lot_code", target.lotCode)
          .order("ship_date", { ascending: false })
          .limit(30);
        if (lotError) throw lotError;

        const lotRows = (matchedLots ?? []) as Array<{
          order_id: string;
          ship_date: string;
          orders?: { customer_order_no?: string | null } | Array<{ customer_order_no?: string | null }> | null;
        }>;

        if (lotRows.length === 0) {
          setSummaries([]);
          setSelectedKey("");
          setErrorMsg(`Lot「${target.lotCode}」の出荷実績が見つかりませんでした。`);
          return;
        }

        const orderNos = new Set<string>();
        const orderPrefixes = new Set<string>();
        for (const r of lotRows) {
          const ordObj = Array.isArray(r.orders) ? r.orders[0] : r.orders;
          const no = ordObj?.customer_order_no?.trim();
          if (no) orderNos.add(no);
          else orderPrefixes.add(getOrderGroupPrefix(r.order_id));
        }

        const fetchedById = new Map<string, ShipmentItem>();

        if (orderNos.size > 0) {
          const { data: ordIdsData, error: ordIdsErr } = await supabase
            .from("orders")
            .select("id")
            .in("customer_order_no", Array.from(orderNos));
          if (ordIdsErr) throw ordIdsErr;
          const allOrderIds = ((ordIdsData ?? []) as Array<{ id: string }>).map((o) => o.id);
          if (allOrderIds.length > 0) {
            const { data: shipData, error: shipErr } = await supabase
              .from("shipments")
              .select(SHIPMENT_SELECT)
              .in("order_id", allOrderIds)
              .order("ship_date", { ascending: false });
            if (shipErr) throw shipErr;
            for (const row of (shipData ?? []) as ShipmentItem[]) {
              fetchedById.set(row.id, row);
            }
          }
        }

        for (const prefix of orderPrefixes) {
          const safePrefix = prefix.replace(/[%_,]/g, "");
          const { data: shipData, error: shipErr } = await supabase
            .from("shipments")
            .select(SHIPMENT_SELECT)
            .ilike("order_id", `${safePrefix}%`)
            .order("ship_date", { ascending: false });
          if (shipErr) throw shipErr;
          for (const row of (shipData ?? []) as ShipmentItem[]) {
            fetchedById.set(row.id, row);
          }
        }

        rows = Array.from(fetchedById.values());
      }

      const nextSummaries = buildOrderShipmentSheetSummaries(rows);
      setSummaries(nextSummaries);
      if (nextSummaries.length === 0) {
        setSelectedKey("");
        setErrorMsg("該当する出荷実績データが見つかりませんでした。");
      } else {
        setSelectedKey(nextSummaries[0].groupKey);
      }
    } catch (err) {
      console.error("Shipment sheet lookup error:", err);
      setSummaries([]);
      setSelectedKey("");
      setErrorMsg("出荷管理表の取得に失敗しました。ログイン状態と権限をご確認ください。");
    } finally {
      setLoading(false);
    }
  }, []);

  // 初回表示時に URL クエリ (?order= / ?orderId= / ?lot=) があれば自動照会する
  useEffect(() => {
    if (typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      setOrigin(window.location.origin);
      const target = parseShipmentQrTarget(window.location.href);
      if (target) {
        const label =
          target.kind === "order"
            ? target.customerOrderNo
            : target.kind === "orderId"
              ? target.orderId
              : target.lotCode;
        setQueryInput(label);
        void executeLookup(target, label);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [executeLookup]);

  const handleSubmit = (rawText?: string) => {
    const text = (rawText ?? queryInput).trim();
    if (!text) return;
    const target = parseShipmentQrTarget(text);
    if (!target) {
      setErrorMsg("QRコードまたは入力内容から受注番号・Lot番号を読み取れませんでした。");
      return;
    }
    const label =
      target.kind === "order"
        ? target.customerOrderNo
        : target.kind === "orderId"
          ? target.orderId
          : target.lotCode;
    setQueryInput(label);
    void executeLookup(target, label);
  };

  // カメラ QR スキャン
  useEffect(() => {
    if (!cameraOpen) return;

    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const startScanner = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraMessage(
          "このブラウザはカメラ起動に対応していません。注番またはLot番号を手入力してください。",
        );
        return;
      }
      const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
        .BarcodeDetector;
      if (!ctor) {
        setCameraMessage(
          "この端末ブラウザはQR自動読取（BarcodeDetector）非対応です。スマホ標準カメラで管理票のQRを読むか、手入力欄をご利用ください。",
        );
        return;
      }

      try {
        setCameraMessage("カメラを起動中... 出荷管理票または現品票のQRを映してください。");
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
        setCameraMessage("QRコードを枠内に合わせてください...");

        const detector = new ctor({ formats: ["qr_code", "code_128", "ean_13"] });
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const codes = await detector.detect(videoRef.current);
              const raw = codes[0]?.rawValue?.trim();
              if (raw) {
                const now = Date.now();
                if (raw !== lastScanRef.current.value || now - lastScanRef.current.at > 1500) {
                  lastScanRef.current = { value: raw, at: now };
                  setCameraOpen(false);
                  handleSubmit(raw);
                  return;
                }
              }
            }
          } catch {
            // フレーム単位の検出エラーは無視して継続
          }
          rafId = window.requestAnimationFrame(() => void tick());
        };
        rafId = window.requestAnimationFrame(() => void tick());
      } catch (err) {
        console.error("Camera start error:", err);
        setCameraMessage("カメラの利用が許可されていません。設定をご確認いただくか手入力してください。");
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOpen]);

  const activeSummary = useMemo(() => {
    if (!summaries.length) return null;
    return summaries.find((s) => s.groupKey === selectedKey) ?? summaries[0];
  }, [summaries, selectedKey]);

  const activeQrPayload = useMemo(() => {
    if (!activeSummary) return "";
    return buildShipmentSheetQrPayload({
      origin,
      basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
      customerOrderNo: activeSummary.customerOrderNo,
      shipDate: activeSummary.shipDate,
      orderId: activeSummary.orderIds[0],
    });
  }, [activeSummary, origin]);

  const totalHighlightedLots = useMemo(() => {
    if (!scannedLabel || !activeSummary) return new Set<string>();
    const set = new Set<string>();
    for (const p of activeSummary.products) {
      for (const l of p.lots) {
        if (l.lotCode === scannedLabel) set.add(l.lotCode);
      }
    }
    return set;
  }, [activeSummary, scannedLabel]);

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <Link href="/shipments">
            <Button variant="outline" size="sm" className="h-9 font-bold">
              <ArrowLeft className="w-4 h-4 mr-1.5" /> 出荷管理へ戻る
            </Button>
          </Link>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <ClipboardList className="h-6 w-6 text-blue-600 dark:text-blue-400" />
              QR出荷管理表（複数ロット内訳）
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              出荷管理票QRまたは現品票Lot QRを読み取ると、同一受注の全出荷ロットと数量内訳を即表示します。
            </p>
          </div>
        </div>
        {activeSummary && (
          <Button
            onClick={() => window.print()}
            variant="outline"
            className="h-10 font-bold border-slate-300 dark:border-slate-700"
          >
            <Printer className="w-4 h-4 mr-2" /> 印刷 / PDF保存
          </Button>
        )}
      </div>

      {/* スキャン・検索バー */}
      <Card className="border-slate-200 dark:border-slate-800 print:hidden">
        <CardContent className="p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSubmit();
              }}
              placeholder="注番・Lot番号（例: アA26C3）またはQRコード文字列を入力..."
              className="pl-9 h-11 font-bold"
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              onClick={() => handleSubmit()}
              disabled={loading || !queryInput.trim()}
              className="h-11 px-5 bg-blue-700 hover:bg-blue-800 text-white font-bold flex-1 sm:flex-none"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Search className="w-4 h-4 mr-2" />
              )}
              表示
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCameraMessage("");
                setCameraOpen(true);
              }}
              className="h-11 px-4 border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-300 font-bold flex-1 sm:flex-none"
            >
              <QrCode className="w-4 h-4 mr-2" />
              QRスキャン
            </Button>
          </div>
        </CardContent>
      </Card>

      {errorMsg && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/50 dark:border-amber-800 p-4 text-sm font-bold text-amber-900 dark:text-amber-200 flex items-start gap-2.5 print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 同一Lotが複数受注にまたがる場合の選択切替 */}
      {summaries.length > 1 && (
        <div className="space-y-2 print:hidden">
          <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
            該当する出荷管理表が {summaries.length} 件見つかりました（表示したい受注を選択）:
          </div>
          <div className="flex flex-wrap gap-2">
            {summaries.map((s) => {
              const isSelected = activeSummary?.groupKey === s.groupKey;
              return (
                <button
                  key={s.groupKey}
                  type="button"
                  onClick={() => setSelectedKey(s.groupKey)}
                  className={`px-3 py-2 rounded-lg border text-left text-xs transition-colors ${
                    isSelected
                      ? "border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200 font-bold"
                      : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200"
                  }`}
                >
                  <div>{s.customerName || "出荷先未設定"}</div>
                  <div className="text-[11px] opacity-80">
                    {s.customerOrderNo ? `注番: ${s.customerOrderNo}` : "注番なし"} /{" "}
                    {formatDateJa(s.shipDate.split("T")[0])}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* メイン出荷管理表 */}
      {activeSummary ? (
        <div className="space-y-5">
          {/* 受注ヘッダー */}
          <Card className="border-2 border-slate-800 dark:border-slate-600 bg-white dark:bg-slate-900 print:border-black">
            <CardContent className="p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-none text-xs">
                      出荷管理票 YO-29
                    </Badge>
                    {activeSummary.customerOrderNo && (
                      <Badge
                        variant="outline"
                        className="border-blue-300 text-blue-800 bg-blue-50 dark:bg-blue-950/50 dark:text-blue-200 font-mono text-xs font-bold"
                      >
                        注番: {activeSummary.customerOrderNo}
                      </Badge>
                    )}
                    <Badge
                      variant="outline"
                      className="border-emerald-300 text-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 dark:text-emerald-200 text-xs font-bold"
                    >
                      合計 {activeSummary.totalLotEntries} ロット
                    </Badge>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-slate-100 break-words">
                    {activeSummary.customerName || "出荷先未設定"}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <div>
                      <span className="font-bold text-slate-500 dark:text-slate-400">出荷日時: </span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatDateTimeJa(activeSummary.shipDate)}
                      </span>
                    </div>
                    <div>
                      <span className="font-bold text-slate-500 dark:text-slate-400">着予定日: </span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatDateJa(activeSummary.desiredShipDate)}
                      </span>
                    </div>
                  </div>
                </div>
                {activeQrPayload && (
                  <div className="self-start sm:self-center rounded-lg border border-slate-200 bg-white p-2 shrink-0">
                    <ShipmentTicketQr payload={activeQrPayload} size={84} label="この管理表のQR" />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* 製品別・複数ロット内訳 */}
          <div className="space-y-4">
            {activeSummary.products.map((product) => {
              const varianceDisp = pcsToDisplay(Math.abs(product.variancePcs), product.unitPerCs);
              const varianceText = formatCsAndP(varianceDisp.cs, varianceDisp.p);

              return (
                <Card
                  key={product.productId}
                  className="border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm print:border-black print:shadow-none"
                >
                  <CardHeader className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 p-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge className="bg-blue-700 text-white border-none font-mono text-sm px-2.5 py-0.5">
                            {product.productId}
                          </Badge>
                          <CardTitle className="text-lg font-black text-slate-900 dark:text-slate-100">
                            {product.productName}
                            {product.variantName && (
                              <span className="ml-1.5 text-sm font-bold text-slate-500 dark:text-slate-400">
                                ({product.variantName})
                              </span>
                            )}
                          </CardTitle>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                          出荷ロット数: <span className="text-slate-800 dark:text-slate-200">{product.lots.length} ロット</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right">
                          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            受注数
                          </div>
                          <div className="text-lg font-black text-slate-800 dark:text-slate-200 tabular-nums">
                            {product.formattedOrderedQty}
                          </div>
                        </div>
                        <div className="text-slate-300 dark:text-slate-600 text-xl font-light">/</div>
                        <div className="text-right">
                          <div className="text-[11px] font-bold text-blue-700 dark:text-blue-400">
                            出荷合計
                          </div>
                          <div className="text-2xl font-black text-blue-700 dark:text-blue-400 tabular-nums">
                            {product.formattedShippedQty}
                          </div>
                        </div>
                        {product.status === "matched" && (
                          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> 受注一致
                          </Badge>
                        )}
                        {product.status === "short" && (
                          <Badge className="bg-amber-100 text-amber-800 border-amber-300 font-bold">
                            不足 {varianceText}
                          </Badge>
                        )}
                        {product.status === "over" && (
                          <Badge className="bg-red-100 text-red-800 border-red-300 font-bold">
                            超過 +{varianceText}
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* 複数ロットの構成比スタックバー */}
                    {product.lots.length > 0 && (
                      <div className="mt-4 space-y-1.5">
                        <div className="flex h-4 w-full overflow-hidden rounded-md bg-slate-200 dark:bg-slate-700">
                          {product.lots.map((lot, idx) => (
                            <div
                              key={lot.lotCode}
                              className={`${LOT_BAR_COLORS[idx % LOT_BAR_COLORS.length]} h-full transition-all border-r border-white/60 last:border-r-0`}
                              style={{ width: `${Math.max(lot.sharePercent, 2)}%` }}
                              title={`${lot.lotCode}: ${lot.formattedQty} (${lot.sharePercent}%)`}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                          {product.lots.map((lot, idx) => (
                            <span key={lot.lotCode} className="inline-flex items-center gap-1.5 tabular-nums">
                              <span
                                className={`inline-block w-2.5 h-2.5 rounded-sm ${LOT_DOT_COLORS[idx % LOT_DOT_COLORS.length]}`}
                              />
                              <span className="font-mono text-slate-900 dark:text-slate-100">
                                {lot.lotCode}
                              </span>
                              <span>= {lot.formattedQty}</span>
                              <span className="text-slate-400">({lot.sharePercent}%)</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardHeader>

                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-100/80 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="py-2.5 px-4 text-left font-bold">No.</th>
                            <th className="py-2.5 px-4 text-left font-bold">出荷ロット番号</th>
                            <th className="py-2.5 px-4 text-right font-bold">出荷数量</th>
                            <th className="py-2.5 px-4 text-right font-bold">構成比</th>
                            <th className="py-2.5 px-4 text-center font-bold print:hidden">追跡</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {product.lots.map((lot, idx) => {
                            const isScanned = totalHighlightedLots.has(lot.lotCode);
                            return (
                              <tr
                                key={lot.lotCode}
                                className={
                                  isScanned
                                    ? "bg-blue-50/80 dark:bg-blue-950/40"
                                    : "bg-white dark:bg-slate-900"
                                }
                              >
                                <td className="py-3 px-4 font-bold text-slate-400 tabular-nums w-14">
                                  {idx + 1}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`inline-block w-2.5 h-2.5 rounded-sm shrink-0 ${LOT_DOT_COLORS[idx % LOT_DOT_COLORS.length]}`}
                                    />
                                    <span className="font-mono font-black text-base text-slate-900 dark:text-slate-100 tracking-wider">
                                      {lot.lotCode}
                                    </span>
                                    {isScanned && (
                                      <Badge className="bg-blue-600 text-white border-none text-[10px]">
                                        読取Lot
                                      </Badge>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right font-black text-lg text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                                  {lot.formattedQty}
                                </td>
                                <td className="py-3 px-4 text-right font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                  {lot.sharePercent.toFixed(1)}%
                                </td>
                                <td className="py-3 px-4 text-center print:hidden">
                                  <Link
                                    href={`/traceability?lot=${encodeURIComponent(lot.lotCode)}`}
                                    className="inline-flex items-center text-xs font-bold text-blue-700 hover:underline dark:text-blue-400"
                                  >
                                    トレース
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-slate-50 dark:bg-slate-800/60 border-t-2 border-slate-200 dark:border-slate-700 font-black">
                          <tr>
                            <td colSpan={2} className="py-2.5 px-4 text-right text-slate-600 dark:text-slate-300">
                              合計（{product.lots.length}ロット）
                            </td>
                            <td className="py-2.5 px-4 text-right text-lg text-blue-700 dark:text-blue-400 tabular-nums whitespace-nowrap">
                              {product.formattedShippedQty}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                              100.0%
                            </td>
                            <td className="print:hidden" />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ) : (
        !loading &&
        !errorMsg && (
          <Card className="border-dashed border-2 border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 print:hidden">
            <CardContent className="py-14 px-6 text-center space-y-3">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center">
                <Truck className="w-7 h-7" />
              </div>
              <div className="font-bold text-lg text-slate-800 dark:text-slate-100">
                QRコードを読み取ると出荷管理表が表示されます
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                出荷管理票（YO-29）に印字されたQRコード、または段ボール・パレット札のLot番号QRコードを読み取ると、同一受注に対して出荷された全ロットの内訳（例: C3 80c/s → アA26C3 25c/s・イA26C3 35c/s・ウA26C3 20c/s）がひと目で確認できます。
              </p>
              <div className="pt-2 flex flex-wrap justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1">
                  <Package className="w-3.5 h-3.5 text-blue-600" /> 現品票Lot QR対応
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1">
                  <QrCode className="w-3.5 h-3.5 text-emerald-600" /> 出荷管理票QR対応
                </span>
              </div>
            </CardContent>
          </Card>
        )
      )}

      {/* QRスキャンカメラモーダル */}
      <Dialog open={cameraOpen} onOpenChange={setCameraOpen}>
        <DialogContent className="w-[95vw] max-w-md bg-white dark:bg-slate-900 rounded-xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Camera className="w-5 h-5 text-blue-600" />
              QRコードを読み取る
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-lg bg-slate-950 aspect-[4/3] flex items-center justify-center">
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
              <div className="pointer-events-none absolute inset-8 border-2 border-white/70 rounded-lg" />
            </div>
            {cameraMessage && (
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 text-center">
                {cameraMessage}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCameraOpen(false)} className="w-full font-bold">
              閉じる
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

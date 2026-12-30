"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Printer, QrCode } from "lucide-react";
import { buildLotQrPayload } from "@/lib/erp-extensions";
import { parseLocalDate } from "@/lib/date-utils";
import type { ProductionPlan } from "@/components/production/types";

type TagLayout = "case" | "pallet";

function formatJpDate(dateStr?: string | null): string {
  if (!dateStr) return "-";
  const d = parseLocalDate(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function ProductTagPrintDialog({
  open,
  onOpenChange,
  plan,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: ProductionPlan | null;
}) {
  const [layout, setLayout] = useState<TagLayout>("case");
  const [copyCount, setCopyCount] = useState<number>(4);
  const [qrState, setQrState] = useState<{ key: string; url: string }>({ key: "", url: "" });

  const lotCode = plan?.lot_code?.trim() ?? "";
  const qrKey = open && lotCode ? lotCode : "";
  const qrDataUrl = qrKey && qrState.key === qrKey ? qrState.url : "";
  const qrLoading = Boolean(qrKey) && qrState.key !== qrKey;

  useEffect(() => {
    if (!qrKey) {
      return;
    }
    let cancelled = false;
    const origin = typeof window !== "undefined" ? window.location.origin : undefined;
    const payload = buildLotQrPayload(qrKey, origin);

    void QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setQrState({ key: qrKey, url });
      })
      .catch((err) => {
        console.error("QR generation failed:", err);
        if (!cancelled) setQrState({ key: qrKey, url: "" });
      });

    return () => {
      cancelled = true;
    };
  }, [qrKey]);

  const handlePrint = () => {
    if (!plan) return;
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) {
      window.print();
      return;
    }
    const unitPerCs = plan.products?.unit_per_cs || 24;
    const hasActual = plan.actual_cs !== null && plan.actual_cs !== undefined;
    const qtyLabel = hasActual
      ? `${plan.actual_cs} c/s${plan.actual_piece ? ` + ${plan.actual_piece} p` : ""}（実績）`
      : `${plan.planned_cs} c/s（予定）`;
    const productName = plan.products?.name || plan.product_id;
    const variantName = plan.products?.variant_name || "";
    const prodDateLabel = formatJpDate(plan.production_date);
    const expiryLabel = formatJpDate(plan.expiry_date);
    const safeCopies = Math.min(24, Math.max(1, Math.floor(copyCount) || 1));

    const cardsHtml = Array.from({ length: safeCopies })
      .map(
        (_, i) => `
      <div class="tag ${layout === "pallet" ? "tag-pallet" : "tag-case"}">
        <div class="tag-header">
          <div>
            <div class="tag-kicker">${layout === "pallet" ? "パレット札 / 現品票" : "ケース現品票"}</div>
            <div class="tag-product">${escapeHtml(productName)}</div>
            ${variantName ? `<div class="tag-variant">${escapeHtml(variantName)}</div>` : ""}
          </div>
          <div class="tag-index">${i + 1} / ${safeCopies}</div>
        </div>
        <div class="tag-body">
          <div class="tag-info">
            <div class="field">
              <div class="label">Lot番号</div>
              <div class="lot">${escapeHtml(lotCode || "-")}</div>
            </div>
            <div class="field-row">
              <div class="field">
                <div class="label">賞味期限</div>
                <div class="expiry">${escapeHtml(expiryLabel)}</div>
              </div>
              <div class="field">
                <div class="label">製造日</div>
                <div class="val">${escapeHtml(prodDateLabel)}</div>
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <div class="label">入数</div>
                <div class="val">${unitPerCs} 個 / c/s</div>
              </div>
              <div class="field">
                <div class="label">数量区分</div>
                <div class="val">${escapeHtml(qtyLabel)}</div>
              </div>
            </div>
          </div>
          <div class="tag-qr">
            ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR" />` : `<div class="qr-empty">QR</div>`}
            <div class="qr-caption">読取で履歴・出荷検品</div>
          </div>
        </div>
      </div>`,
      )
      .join("");

    win.document.write(`<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<title>現品票印刷 - ${escapeHtml(lotCode)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif; color: #0f172a; margin: 0; background: #fff; }
  .toolbar { padding: 10px 16px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; }
  .toolbar button { background: #1d4ed8; color: #fff; border: none; border-radius: 6px; padding: 8px 18px; font-weight: 700; cursor: pointer; }
  .grid { display: flex; flex-wrap: wrap; gap: 6mm; padding: 6mm; }
  .tag { border: 2px solid #0f172a; border-radius: 6px; padding: 5mm; display: flex; flex-direction: column; justify-content: space-between; page-break-inside: avoid; break-inside: avoid; }
  .tag-case { width: calc(50% - 3mm); min-height: 82mm; }
  .tag-pallet { width: 100%; min-height: 128mm; page-break-after: always; }
  .tag-pallet:last-child { page-break-after: auto; }
  .tag-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 3mm; margin-bottom: 3mm; }
  .tag-kicker { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: #475569; }
  .tag-product { font-size: 18px; font-weight: 900; line-height: 1.2; margin-top: 2px; }
  .tag-pallet .tag-product { font-size: 28px; }
  .tag-variant { font-size: 12px; font-weight: 700; color: #334155; margin-top: 2px; }
  .tag-pallet .tag-variant { font-size: 18px; }
  .tag-index { font-size: 10px; font-weight: 700; color: #64748b; }
  .tag-body { display: flex; gap: 4mm; align-items: center; flex: 1; }
  .tag-info { flex: 1; display: flex; flex-direction: column; gap: 3mm; }
  .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm; }
  .label { font-size: 9px; font-weight: 700; color: #64748b; }
  .lot { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 20px; font-weight: 900; letter-spacing: 0.06em; }
  .tag-pallet .lot { font-size: 38px; }
  .expiry { font-size: 13px; font-weight: 900; color: #b91c1c; }
  .tag-pallet .expiry { font-size: 22px; }
  .val { font-size: 12px; font-weight: 700; }
  .tag-pallet .val { font-size: 18px; }
  .tag-qr { text-align: center; shrink: 0; }
  .tag-qr img { width: 28mm; height: 28mm; display: block; border: 1px solid #cbd5e1; padding: 1mm; }
  .tag-pallet .tag-qr img { width: 52mm; height: 52mm; }
  .qr-caption { font-size: 8px; font-weight: 700; color: #475569; margin-top: 2px; }
  @media print { .toolbar { display: none; } .grid { padding: 0; } }
</style>
</head>
<body>
  <div class="toolbar">
    <span style="font-size:13px;font-weight:700;">現品票プレビュー（${safeCopies}枚 / ${layout === "pallet" ? "パレット大判" : "ケース札"}）</span>
    <button onclick="window.print()">印刷する</button>
  </div>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`);
    win.document.close();
  };

  if (!plan) return null;

  const unitPerCs = plan.products?.unit_per_cs || 24;
  const hasActual = plan.actual_cs !== null && plan.actual_cs !== undefined;
  const qtyText = hasActual
    ? `${plan.actual_cs} c/s${plan.actual_piece ? ` + ${plan.actual_piece} p` : ""}（実績）`
    : `${plan.planned_cs} c/s（予定）`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-lg bg-white p-5 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-800">
            <QrCode className="w-5 h-5 text-blue-600" />
            QRコード付き 現品票・パレット札
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 mt-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                ラベルサイズ
              </label>
              <select
                value={layout}
                onChange={(e) => setLayout(e.target.value as TagLayout)}
                className="w-full h-10 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-700"
              >
                <option value="case">ケース札（A4 4面）</option>
                <option value="pallet">パレット札（A4 1面大判）</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                印刷枚数（最大24枚）
              </label>
              <Input
                type="number"
                min={1}
                max={24}
                value={copyCount}
                onChange={(e) =>
                  setCopyCount(Math.min(24, Math.max(1, Number(e.target.value) || 1)))
                }
                className="h-10 font-bold text-right tabular-nums"
              />
            </div>
          </div>

          <div className="rounded-lg border-2 border-slate-800 bg-white p-4">
            <div className="flex items-start justify-between border-b-2 border-slate-800 pb-2 mb-3">
              <div>
                <div className="text-[10px] font-bold text-slate-500 tracking-wider">
                  {layout === "pallet" ? "パレット札 / 現品票" : "ケース現品票"}
                </div>
                <div className="text-lg font-black text-slate-900 leading-tight">
                  {plan.products?.name || plan.product_id}
                </div>
                {plan.products?.variant_name && (
                  <div className="text-xs font-bold text-slate-600">
                    {plan.products.variant_name}
                  </div>
                )}
              </div>
              <div className="text-[10px] font-bold text-slate-400">プレビュー</div>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex-1 space-y-2 text-xs">
                <div>
                  <div className="text-[10px] font-bold text-slate-500">Lot番号</div>
                  <div className="font-mono text-xl font-black text-blue-900 tracking-wider">
                    {lotCode || "-"}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">賞味期限</div>
                    <div className="font-black text-red-700">
                      {formatJpDate(plan.expiry_date)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">製造日</div>
                    <div className="font-bold text-slate-800">
                      {formatJpDate(plan.production_date)}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">入数</div>
                    <div className="font-bold text-slate-800">{unitPerCs} 個/c/s</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500">数量区分</div>
                    <div className="font-bold text-slate-800">{qtyText}</div>
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-center">
                {qrLoading ? (
                  <div className="w-24 h-24 border border-slate-200 rounded flex items-center justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                  </div>
                ) : qrDataUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={qrDataUrl}
                    alt={`Lot ${lotCode} QR`}
                    className="w-24 h-24 border border-slate-300 rounded p-1 bg-white"
                  />
                ) : (
                  <div className="w-24 h-24 border border-slate-200 rounded flex items-center justify-center text-xs text-slate-400">
                    QR生成不可
                  </div>
                )}
                <div className="text-[9px] font-bold text-slate-500 mt-1">
                  オフライン生成QR
                </div>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            ※印刷したQRコードは、トレース画面の履歴検索および出荷検品モード（誤出荷防止スキャン）の両方で読み取れます。
          </p>
        </div>

        <DialogFooter className="mt-4 border-t pt-4 flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
            閉じる
          </Button>
          <Button
            onClick={handlePrint}
            disabled={!lotCode || qrLoading}
            className="flex-1 bg-blue-700 hover:bg-blue-800 text-white font-bold"
          >
            <Printer className="w-4 h-4 mr-2" />
            印刷プレビューを開く
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

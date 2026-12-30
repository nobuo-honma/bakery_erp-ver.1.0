"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/**
 * 出荷管理票(YO-29)や画面内表示向けのオフラインQRコード描画コンポーネント。
 */
export function ShipmentTicketQr({
  payload,
  size = 56,
  label = "管理表QR",
  className = "",
}: {
  payload: string;
  size?: number;
  label?: string;
  className?: string;
}) {
  const [qrState, setQrState] = useState<{ key: string; url: string }>({ key: "", url: "" });
  const dataUrl = payload && qrState.key === payload ? qrState.url : "";

  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    void QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: Math.max(120, size * 3),
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setQrState({ key: payload, url });
      })
      .catch((err) => {
        console.error("Shipment ticket QR error:", err);
        if (!cancelled) setQrState({ key: payload, url: "" });
      });

    return () => {
      cancelled = true;
    };
  }, [payload, size]);

  if (!payload || !dataUrl) return null;

  return (
    <div className={`flex flex-col items-center shrink-0 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={dataUrl}
        alt={`${label}: ${payload}`}
        width={size}
        height={size}
        className="block border border-slate-300 bg-white print:border-black"
      />
      {label && (
        <span className="mt-0.5 text-[7px] font-bold leading-none text-slate-700 print:text-black">
          {label}
        </span>
      )}
    </div>
  );
}

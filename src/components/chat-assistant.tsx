"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useState, useRef, useEffect, useMemo } from "react";
import { MessageCircle, X, Send, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";

const suggestedQuestions = [
  "現在、製造に必要な材料が不足している製品は？",
  "今月の製造実績を計画と比較して分析して",
  "在庫不足が発生する可能性のある品目を教えて",
  "受注残と製造計画を比較して",
  "納期に間に合わない可能性がある注文は？",
];

export function ChatAssistant() {
  const { isLoggedIn, accessToken, role, isAuthConfigured } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        headers: (): Record<string, string> =>
          accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      }),
    [accessToken],
  );

  // useChatから利用可能な関数と状態を取得
  const { messages, status, error, sendMessage, clearError } = useChat({ transport });
  const isLoading = status === "streaming" || status === "submitted";
  const canUseChat = isLoggedIn && Boolean(accessToken);

  // 最下部への自動スクロール処理
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isLoading, isOpen]);

  // チャット送信ハンドラー
  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const textToSend = inputValue.trim();
    if (!textToSend || isLoading || !canUseChat) return;

    clearError();
    try {
      setInputValue("");
      await sendMessage({ text: textToSend });
    } catch (err: unknown) {
      console.error("AIメッセージの送信に失敗しました。", err);
      setInputValue(textToSend);
    }

    inputRef.current?.focus();
  };

  if (!isOpen) {
    return (
      <Button
        className="fixed bottom-6 right-6 rounded-full w-14 h-14 shadow-lg flex items-center justify-center z-50 transition-transform hover:scale-110 print:hidden"
        onClick={() => setIsOpen(true)}
        aria-label="AIアシスタントを開く"
      >
        <MessageCircle className="h-6 w-6" />
      </Button>
    );
  }

  return (
    <Card className="fixed bottom-6 right-6 w-87.5 h-125 flex flex-col shadow-2xl z-50 animate-in slide-in-from-bottom-5 print:hidden">
      <CardHeader className="flex flex-row items-center justify-between p-4 border-b bg-muted/50 rounded-t-xl">
        <div>
          <CardTitle className="text-lg font-medium flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-primary" />
            AIアシスタント
          </CardTitle>
          <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
            <ShieldCheck className="h-3 w-3" /> 読み取り専用・データ変更禁止
          </p>
        </div>
        <Button variant="ghost" size="icon" onClick={() => setIsOpen(false)} aria-label="閉じる">
          <X className="h-4 w-4" />
        </Button>
      </CardHeader>

      <CardContent className="flex-1 overflow-y-auto p-4 space-y-4">
        {!canUseChat ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3 px-2">
            <div className="rounded-full bg-muted p-3">
              <Lock className="h-6 w-6 text-muted-foreground" />
            </div>
            <div className="text-sm font-bold">ログインが必要です（Fail Closed）</div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {isAuthConfigured
                ? "AIアシスタントは認証済みユーザー（admin / viewer）の閲覧権限範囲内でのみ利用できます。"
                : "Supabase Authが未設定のため利用できません。固定パスワード認証は無効化済みです。"}
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              基本方針はローカルAIです。外部AIへの業務データ送信は明示承認なしに行われません。
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div className="text-muted-foreground text-sm mt-2 flex flex-col gap-3">
            <div className="text-center flex flex-col items-center gap-2">
              <MessageCircle className="h-7 w-7 text-muted-foreground/50" />
              <p className="text-xs leading-relaxed">
                現在の権限（{role === "admin" ? "管理者" : "閲覧者"}）の範囲で、製品・品目・BOM・受注・製造計画/実績・在庫・入出荷データを参照します。
              </p>
              <p className="text-[11px] bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 rounded-md p-2 text-left leading-relaxed">
                個人情報・健康情報は入力しないでください。回答は補助情報であり、正式記録ではありません。
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {suggestedQuestions.map((question) => (
                <Button
                  key={question}
                  type="button"
                  variant="outline"
                  className="h-auto justify-start whitespace-normal text-left text-xs"
                  disabled={isLoading}
                  onClick={() => {
                    clearError();
                    void sendMessage({ text: question });
                  }}
                >
                  {question}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            const textContent = m.parts
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join("");

            return (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl p-3 text-sm whitespace-pre-wrap ${
                    m.role === "user"
                      ? "bg-primary text-primary-foreground rounded-tr-none"
                      : "bg-muted rounded-tl-none"
                  }`}
                >
                  {textContent}
                </div>
              </div>
            );
          })
        )}

        {isLoading && (
          <div className="text-sm text-muted-foreground flex items-center gap-2 pl-2">
            <span className="animate-pulse">●</span>
            <span className="animate-pulse delay-150">●</span>
            <span className="animate-pulse delay-300">●</span>
          </div>
        )}

        {error && (
          <div className="text-xs text-red-600 bg-red-50 rounded-xl p-3 border border-red-200 leading-relaxed">
            AI応答エラー: {error.message || "通信エラーが発生しました。"}
          </div>
        )}

        {/* スクロール制御用のアンカー要素 */}
        <div ref={messagesEndRef} />
      </CardContent>

      <CardFooter className="p-4 border-t bg-background rounded-b-xl">
        <form onSubmit={handleFormSubmit} className="flex w-full gap-2">
          <Input
            ref={inputRef}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder={canUseChat ? "業務に関する質問を入力..." : "ログイン後に利用できます"}
            disabled={isLoading || !canUseChat}
            className="flex-1"
          />
          <Button
            type="submit"
            size="icon"
            disabled={isLoading || !canUseChat || !inputValue.trim()}
            aria-label="送信"
          >
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </CardFooter>
    </Card>
  );
}
"use client";

import { Button } from "@/components/ui/button";
import {
  Home,
  ShoppingCart,
  Factory,
  Package,
  ArrowDownToLine,
  Truck,
  Database,
  BookOpen,
  Sun,
  Moon,
  Beaker,
  Key,
  LogOut,
  LogIn,
  ShieldCheck,
  ShieldAlert,
  LineChart,
  Search,
  AlertTriangle,
  Loader2,
  BarChart3,
} from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "next-themes";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CommandPalette } from "@/components/command-palette";

const subscribeToMount = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;

const MENU_ITEMS = [
  { title: "ダッシュボード", href: "/", label: "ホーム", icon: Home },
  { title: "受注管理", href: "/orders", label: "受注", icon: ShoppingCart },
  { title: "製造管理", href: "/production", label: "製造", icon: Factory },
  { title: "月次レポート", href: "/reports", label: "レポート", icon: BarChart3 },
  { title: "在庫管理", href: "/inventory", label: "在庫", icon: Package },
  { title: "キープサンプル", href: "/keep-samples", label: "サンプル", icon: Beaker },
  { title: "入荷管理", href: "/arrivals", label: "入荷", icon: ArrowDownToLine },
  { title: "出荷管理", href: "/shipments", label: "出荷", icon: Truck },
  { title: "加熱記録(フジスチーミー)", href: "/fuji-steamy", label: "加熱記録", icon: LineChart },
  { title: "トレース (追跡)", href: "/traceability", label: "トレース", icon: Search },
  { title: "マスタ管理", href: "/master", label: "マスタ", icon: Database },
  { title: "HACCP・衛生管理", href: "/haccp", label: "衛生管理", icon: ShieldCheck },
  { title: "マニュアル", href: "/manual", label: "マニュアル", icon: BookOpen },
];

export default function Header() {
  const {
    role,
    isLoggedIn,
    isAuthConfigured,
    authStatus,
    authError,
    userEmail,
    displayName,
    signIn,
    signOut,
  } = useAuth();
  const { theme, setTheme } = useTheme();
  const pathname = usePathname();
  const mounted = useSyncExternalStore(subscribeToMount, getClientMounted, getServerMounted);

  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleLoginClick = () => {
    setLoginModalOpen(true);
    setEmailInput("");
    setPasswordInput("");
    setLoginError("");
  };

  const handleLoginSubmit = async () => {
    if (isSubmitting) return;
    setLoginError("");
    setIsSubmitting(true);
    try {
      const result = await signIn(emailInput, passwordInput);
      if (result.ok) {
        setLoginModalOpen(false);
        setPasswordInput("");
      } else {
        setLoginError(result.error || "ログインに失敗しました。");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <header className="app-header sticky top-0 z-50 print:static print:shadow-none">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
        >
          <span className="hidden sm:inline">災害備蓄用パン 製造・HACCP管理</span>
          <span className="sm:hidden">備蓄パン ERP</span>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0 print:hidden">
          <CommandPalette />

          {mounted && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="h-9 w-9 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              title="テーマを切り替える"
              aria-label="テーマを切り替える"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </Button>
          )}

          {isLoggedIn ? (
            <div className="flex items-center gap-2">
              <div
                className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                title={userEmail || undefined}
              >
                {role === "admin" ? (
                  <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                )}
                <span className="hidden md:inline max-w-36 truncate">
                  {displayName || userEmail}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  （{role === "admin" ? "管理者" : "閲覧者"}）
                </span>
              </div>
              <Button
                onClick={() => void signOut()}
                variant="outline"
                size="sm"
                className="h-9 px-3 border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5 mr-1.5" /> ログアウト
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {(authStatus === "inactive" || authStatus === "error") && (
                <span
                  className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300 whitespace-nowrap"
                  title={authError || undefined}
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> 権限制限中
                </span>
              )}
              {userEmail ? (
                <Button
                  onClick={() => void signOut()}
                  variant="outline"
                  size="sm"
                  className="h-9 px-3 border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5 mr-1.5" /> ログアウト
                </Button>
              ) : (
                <Button
                  onClick={handleLoginClick}
                  size="sm"
                  className="h-9 px-3.5 bg-blue-700 hover:bg-blue-800 text-white dark:bg-blue-600 dark:hover:bg-blue-500 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <LogIn className="h-3.5 w-3.5 mr-1.5" /> ログイン
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      <nav aria-label="メインメニュー" className="app-navigation print:hidden">
        <div className="app-navigation-scroll">
          <div className="app-navigation-list">
            {MENU_ITEMS.map((item) => {
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.title}
                  aria-label={item.title}
                  aria-current={isActive ? "page" : undefined}
                  className={`app-nav-link${isActive ? " is-active" : ""}`}
                >
                  <span className="app-nav-icon">
                    <item.icon aria-hidden="true" />
                  </span>
                  <span className="app-nav-label">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {authStatus === "unconfigured" && (
        <div
          role="status"
          className="print:hidden border-t border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/60 dark:text-amber-200"
        >
          Supabase未接続のため閲覧専用です（環境変数 <code className="font-mono text-[11px]">NEXT_PUBLIC_SUPABASE_URL</code> / <code className="font-mono text-[11px]">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> 未設定）。
        </div>
      )}

      <Dialog open={loginModalOpen} onOpenChange={setLoginModalOpen}>
        <DialogContent className="max-w-sm bg-white dark:bg-slate-900 p-6 rounded-xl text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Key className="w-5 h-5 text-blue-600 dark:text-blue-400" /> アカウントログイン
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            {!isAuthConfigured && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200 leading-relaxed">
                <div className="font-semibold flex items-center gap-1.5 mb-1">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> 認証設定未完了（Fail Closed）
                </div>
                固定パスワード認証とlocalStorageフラグは廃止されました。Supabase Auth環境変数およびDB側
                <code className="font-mono mx-0.5">user_profiles</code> の確認後に利用できます。
              </div>
            )}
            <p className="text-sm text-slate-600 dark:text-slate-300">
              登録済みの個人メールアドレスとパスワードでログインしてください。
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  メールアドレス
                </label>
                <Input
                  type="email"
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleLoginSubmit();
                  }}
                  autoFocus
                  placeholder="example@company.jp"
                  className="h-10 border-slate-300 dark:border-slate-700"
                  disabled={!isAuthConfigured || isSubmitting}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  パスワード
                </label>
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleLoginSubmit();
                  }}
                  placeholder="パスワード"
                  className="h-10 border-slate-300 dark:border-slate-700"
                  disabled={!isAuthConfigured || isSubmitting}
                />
              </div>
              {loginError && <p className="text-xs text-red-600 dark:text-red-400 font-semibold">{loginError}</p>}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              ログイン情報の共有は禁止です。権限はサーバー・DB側の最新状態（admin / viewer）で確認されます。
            </p>
          </div>
          <DialogFooter className="mt-6 border-t border-slate-200 dark:border-slate-800 pt-4 flex gap-2">
            <Button
              variant="outline"
              onClick={() => setLoginModalOpen(false)}
              className="flex-1"
              disabled={isSubmitting}
            >
              キャンセル
            </Button>
            <Button
              onClick={() => void handleLoginSubmit()}
              disabled={!isAuthConfigured || isSubmitting || !emailInput.trim() || !passwordInput}
              className="flex-1 bg-blue-700 hover:bg-blue-800 text-white dark:bg-blue-600 dark:hover:bg-blue-500 font-semibold"
            >
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
              ログイン
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}
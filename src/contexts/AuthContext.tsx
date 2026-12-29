"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

// ロール（権限）の定義
export type Role = "admin" | "viewer";

export type AuthStatus =
  | "loading"
  | "unconfigured"
  | "signed_out"
  | "authenticated"
  | "inactive"
  | "error";

interface ProfileRow {
  role?: string | null;
  is_active?: boolean | null;
  can_view_health_info?: boolean | null;
  display_name?: string | null;
}

interface AuthContextType {
  role: Role;
  isLoggedIn: boolean;
  isAuthConfigured: boolean;
  authStatus: AuthStatus;
  authError: string | null;
  userEmail: string | null;
  displayName: string | null;
  accountActive: boolean;
  accessToken: string | null;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  reauthenticate: (password: string) => Promise<{ ok: boolean; error?: string }>;
  refreshPermissions: () => Promise<void>;
  canEdit: boolean;
  canViewAdminOnly: boolean;
  // 健康関連情報は個人情報と分離し、明示許可された項目・利用者のみ許可（admin自動許可なし）
  canViewHealthInfo: boolean;
}

const AuthContext = createContext<AuthContextType>({
  role: "viewer",
  isLoggedIn: false,
  isAuthConfigured: false,
  authStatus: "signed_out",
  authError: null,
  userEmail: null,
  displayName: null,
  accountActive: false,
  accessToken: null,
  signIn: async () => ({ ok: false, error: "認証基盤が未設定です（Fail Closed）。" }),
  signOut: async () => {},
  reauthenticate: async () => ({ ok: false, error: "再認証基盤が未設定です（Fail Closed）。" }),
  refreshPermissions: async () => {},
  canEdit: false,
  canViewAdminOnly: false,
  canViewHealthInfo: false,
});

const FAIL_CLOSED_STATE = {
  role: "viewer" as Role,
  displayName: null as string | null,
  accountActive: false,
  canViewHealthInfo: false,
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role>("viewer");
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [accountActive, setAccountActive] = useState(false);
  const [canViewHealthInfo, setCanViewHealthInfo] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>(
    isSupabaseConfigured ? "loading" : "unconfigured",
  );
  const [authError, setAuthError] = useState<string | null>(
    isSupabaseConfigured
      ? null
      : "Supabase Authの接続設定が未完了のため、編集・管理者機能は無効化されています（Fail Closed）。",
  );

  // DB（user_profiles）を唯一の権限正本として最新の状態・権限を取得する
  // 確認できない場合は古いJWTやキャッシュを使わず必ずFail Closed（viewer / 更新不可）とする
  const loadProfileFromDb = useCallback(async (activeSession: Session | null) => {
    if (!isSupabaseConfigured) {
      setSession(null);
      setRole(FAIL_CLOSED_STATE.role);
      setDisplayName(null);
      setAccountActive(false);
      setCanViewHealthInfo(false);
      setAuthStatus("unconfigured");
      setAuthError(
        "Supabase Authの接続設定が未完了のため、編集・管理者機能は無効化されています（Fail Closed）。",
      );
      return;
    }

    if (!activeSession?.user) {
      setSession(null);
      setRole(FAIL_CLOSED_STATE.role);
      setDisplayName(null);
      setAccountActive(false);
      setCanViewHealthInfo(false);
      setAuthStatus("signed_out");
      setAuthError(null);
      return;
    }

    try {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("role, is_active, can_view_health_info, display_name")
        .eq("id", activeSession.user.id)
        .maybeSingle();

      if (error || !data) {
        // user_profiles未整備または取得障害時もFail Closed
        setSession(activeSession);
        setRole(FAIL_CLOSED_STATE.role);
        setDisplayName(null);
        setAccountActive(false);
        setCanViewHealthInfo(false);
        setAuthStatus("error");
        setAuthError(
          error
            ? `DBから権限・アカウント状態を確認できないため、閲覧のみに制限しています（Fail Closed）。`
            : "職員プロファイル（user_profiles）が未登録のため、権限を付与できません（Fail Closed）。",
        );
        return;
      }

      const profile = data as ProfileRow;
      if (profile.is_active !== true) {
        setSession(activeSession);
        setRole("viewer");
        setDisplayName(profile.display_name ?? null);
        setAccountActive(false);
        setCanViewHealthInfo(false);
        setAuthStatus("inactive");
        setAuthError("このアカウントは利用停止中です。管理者に連絡してください。");
        return;
      }

      const dbRole: Role = profile.role === "admin" ? "admin" : "viewer";
      setSession(activeSession);
      setRole(dbRole);
      setDisplayName(profile.display_name ?? null);
      setAccountActive(true);
      // adminであっても自動許可せず、明示フラグ(true)のみ許可
      setCanViewHealthInfo(profile.can_view_health_info === true);
      setAuthStatus("authenticated");
      setAuthError(null);
    } catch {
      setSession(activeSession);
      setRole("viewer");
      setDisplayName(null);
      setAccountActive(false);
      setCanViewHealthInfo(false);
      setAuthStatus("error");
      setAuthError("権限確認中に通信エラーが発生したため、安全のため制限しています（Fail Closed）。");
    }
  }, []);

  useEffect(() => {
    // 旧localStorage認証フラグが残っていても完全に無視・削除する
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem("app_logged_in");
      } catch {
        // ignore storage errors
      }
    }

    if (!isSupabaseConfigured) {
      return;
    }

    let isMounted = true;

    const init = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!isMounted) return;
        if (error) {
          setAuthStatus("error");
          setAuthError("セッション確認に失敗しました（Fail Closed）。");
          return;
        }
        await loadProfileFromDb(data.session ?? null);
      } catch {
        if (!isMounted) return;
        setAuthStatus("error");
        setAuthError("認証状態の取得に失敗しました（Fail Closed）。");
      }
    };

    void init();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted || event === "INITIAL_SESSION") return;
      void loadProfileFromDb(nextSession);
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [loadProfileFromDb]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      if (!isSupabaseConfigured) {
        return {
          ok: false,
          error:
            "Supabase Authが未設定のためログインできません（固定パスワード認証は無効化済みです）。",
        };
      }
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !password) {
        return { ok: false, error: "メールアドレスとパスワードを入力してください。" };
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (error || !data.session) {
        return {
          ok: false,
          error: error?.message
            ? `ログインに失敗しました: ${error.message}`
            : "ログインに失敗しました。メールアドレスとパスワードを確認してください。",
        };
      }

      await loadProfileFromDb(data.session);
      return { ok: true };
    },
    [loadProfileFromDb],
  );

  const signOut = useCallback(async () => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem("app_logged_in");
      } catch {
        // ignore storage errors
      }
    }
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setRole("viewer");
    setDisplayName(null);
    setAccountActive(false);
    setCanViewHealthInfo(false);
    setAuthStatus(isSupabaseConfigured ? "signed_out" : "unconfigured");
    setAuthError(
      isSupabaseConfigured
        ? null
        : "Supabase Authの接続設定が未完了のため、編集・管理者機能は無効化されています（Fail Closed）。",
    );
  }, []);

  const reauthenticate = useCallback(
    async (password: string): Promise<{ ok: boolean; error?: string }> => {
      if (!isSupabaseConfigured || !session?.user?.email) {
        return { ok: false, error: "再認証できない状態です（Fail Closed）。" };
      }
      if (!password) {
        return { ok: false, error: "パスワードを入力してください。" };
      }
      const { error } = await supabase.auth.signInWithPassword({
        email: session.user.email,
        password,
      });
      if (error) {
        return { ok: false, error: "再認証に失敗しました。パスワードを確認してください。" };
      }
      await loadProfileFromDb(session);
      return { ok: true };
    },
    [session, loadProfileFromDb],
  );

  const refreshPermissions = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const { data } = await supabase.auth.getSession();
    await loadProfileFromDb(data.session ?? null);
  }, [loadProfileFromDb]);

  const isLoggedIn = authStatus === "authenticated" && accountActive && Boolean(session?.user);
  const canEdit = isLoggedIn && role === "admin";
  const canViewAdminOnly = isLoggedIn && role === "admin";

  return (
    <AuthContext.Provider
      value={{
        role: isLoggedIn ? role : "viewer",
        isLoggedIn,
        isAuthConfigured: isSupabaseConfigured,
        authStatus,
        authError,
        userEmail: session?.user?.email ?? null,
        displayName,
        accountActive,
        accessToken: isLoggedIn ? (session?.access_token ?? null) : null,
        signIn,
        signOut,
        reauthenticate,
        refreshPermissions,
        canEdit,
        canViewAdminOnly,
        canViewHealthInfo: isLoggedIn && canViewHealthInfo,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
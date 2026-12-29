import { createClient } from '@supabase/supabase-js';

// .env.localに設定したURLとキーを読み込む
// ビルド時の静的解析・GitHub Pagesビルドを回避するためプレースホルダーを設定
const rawSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
const rawSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';

export const isSupabaseConfigured =
  Boolean(rawSupabaseUrl) &&
  Boolean(rawSupabaseKey) &&
  !rawSupabaseUrl.includes('placeholder-url.supabase.co') &&
  rawSupabaseKey !== 'placeholder-key';

const supabaseUrl = rawSupabaseUrl || 'https://placeholder-url.supabase.co';
const supabaseKey = rawSupabaseKey || 'placeholder-key';

export const SUPABASE_UNCONFIGURED_MESSAGE =
  'Supabaseの接続設定が未完了のためデータを取得できません（Fail Closed）。';

const SUPABASE_TIMEOUT_MS = 12_000;

function createErrorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message, error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createSafeSupabaseFetch(): typeof fetch {
  return async (input, init) => {
    if (!isSupabaseConfigured) {
      return createErrorResponse(503, 'SUPABASE_UNCONFIGURED', SUPABASE_UNCONFIGURED_MESSAGE);
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SUPABASE_TIMEOUT_MS);

    const externalSignal = init?.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timeoutId);
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      return await fetch(input, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) {
        return createErrorResponse(
          504,
          'SUPABASE_TIMEOUT',
          'データベース接続がタイムアウトしました。通信状況またはSupabase設定を確認してください。',
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

const safeSupabaseFetch = createSafeSupabaseFetch();

// Supabaseと通信するクライアント（窓口）を作成
export const supabase = createClient(supabaseUrl, supabaseKey, {
  global: {
    fetch: safeSupabaseFetch,
  },
});

/**
 * サーバー側API等で利用者自身のJWTを付与したSupabaseクライアントを生成する
 * （service_role keyは使わず、DB側のRLSとFail-Closed検証を前提とする）
 */
export function createAuthenticatedSupabaseClient(accessToken: string) {
  return createClient(supabaseUrl, supabaseKey, {
    global: {
      fetch: safeSupabaseFetch,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
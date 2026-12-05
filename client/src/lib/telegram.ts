/**
 * Thin wrapper around the Telegram WebApp SDK (@twa-dev/sdk).
 *
 * The SDK bundles telegram-web-apps.js as a side effect, so `WebApp` exists
 * even when the Mini App is opened in a plain desktop browser — `initData`
 * is just empty there and the methods become no-ops. Every call is still
 * guarded so a missing/older Telegram client can never crash the app.
 */
import WebApp from '@twa-dev/sdk';

export const tg = WebApp;

/** True only when opened inside Telegram with a signed initData payload. */
export function isTelegram(): boolean {
  return Boolean(WebApp.initData);
}

/** Raw initData string (empty outside Telegram). Sent as x-telegram-init-data. */
export function telegramInitData(): string {
  return WebApp.initData ?? '';
}

/** BCP-47 language code Telegram reports for this user (e.g. 'en', 'es-ES'). */
export function telegramLanguageCode(): string | undefined {
  return WebApp.initDataUnsafe?.user?.language_code;
}

/** Numeric Telegram id of the current user, when known. */
export function telegramUserId(): number | undefined {
  return WebApp.initDataUnsafe?.user?.id;
}

/**
 * The `startapp` deep-link param, when the Mini App was opened from a
 * t.me Mini App link (`https://t.me/<bot>/admintools?startapp=...`).
 * Telegram passes it as `initDataUnsafe.start_param` and also appends
 * `tgWebAppStartParam` to the Web App URL query — check both, in that
 * order. Returns undefined when the app was opened without a deep link.
 */
export function telegramStartParam(): string | undefined {
  try {
    const fromInit = WebApp.initDataUnsafe?.start_param;
    if (typeof fromInit === 'string' && fromInit) return fromInit;
  } catch {
    /* Not inside Telegram or an older client — fall through to the URL. */
  }
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('tgWebAppStartParam');
    if (fromUrl) return fromUrl;
  } catch {
    /* No usable URL — ignore. */
  }
  return undefined;
}

export function initTelegramApp(): void {
  try {
    WebApp.ready();
    WebApp.expand();
  } catch {
    /* Not inside Telegram — ignore. */
  }
}

export interface TelegramTheme {
  bgColor?: string;
  secondaryBgColor?: string;
  textColor?: string;
  hintColor?: string;
  linkColor?: string;
  buttonColor?: string;
  buttonTextColor?: string;
  sectionBgColor?: string;
  sectionSeparatorColor?: string;
  destructiveTextColor?: string;
}

/** Theme colors Telegram reports for this client (empty outside Telegram). */
export function telegramThemeParams(): TelegramTheme {
  try {
    const p = WebApp.themeParams;
    if (!p) return {};
    return {
      bgColor: p.bg_color,
      secondaryBgColor: p.secondary_bg_color,
      textColor: p.text_color,
      hintColor: p.hint_color,
      linkColor: p.link_color,
      buttonColor: p.button_color,
      buttonTextColor: p.button_text_color,
      sectionBgColor: p.section_bg_color,
      sectionSeparatorColor: p.section_separator_color,
      destructiveTextColor: p.destructive_text_color,
    };
  } catch {
    return {};
  }
}

export function applyTelegramThemeColors(background: string): void {
  // Theme colors are always #rrggbb hex; the SDK types require the `#…` form.
  const color = background as `#${string}`;
  try {
    WebApp.setHeaderColor(color);
    WebApp.setBackgroundColor(color);
  } catch {
    /* Older clients may not support this — ignore. */
  }
}

export function hapticImpact(
  style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft',
): void {
  try {
    WebApp.HapticFeedback.impactOccurred(style);
  } catch {
    /* Ignore — haptics are best-effort. */
  }
}

export function hapticNotification(type: 'error' | 'success' | 'warning'): void {
  try {
    WebApp.HapticFeedback.notificationOccurred(type);
  } catch {
    /* Ignore — haptics are best-effort. */
  }
}

/**
 * Open a Stars invoice and resolve with whether Telegram reported it paid.
 * Resolves false on timeout (a stuck invoice must never block the UI) or
 * when the call is unavailable outside Telegram.
 */
export function openInvoiceLink(
  invoiceLink: string,
  timeoutMs = 180_000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (!done) {
        done = true;
        resolve(false);
      }
    }, timeoutMs);
    try {
      WebApp.openInvoice(invoiceLink, (status: string) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve(status === 'paid');
      });
    } catch {
      if (!done) {
        done = true;
        window.clearTimeout(timer);
        resolve(false);
      }
    }
  });
}

/**
 * MainButton helpers. The button is Telegram chrome, not DOM: it only
 * exists inside Telegram, so every call is guarded and silently no-ops
 * outside it. Callers pair `showMainButton` with `hideMainButton` and
 * register their click handler with `onMainButtonClick`, removing it with
 * `offMainButtonClick` on cleanup so handlers never accumulate.
 */
export function showMainButton(text: string): void {
  try {
    WebApp.MainButton.setText(text);
    WebApp.MainButton.show();
  } catch {
    /* Not inside Telegram or an older client — ignore. */
  }
}

export function hideMainButton(): void {
  try {
    WebApp.MainButton.hide();
  } catch {
    /* Ignore. */
  }
}

export function onMainButtonClick(fn: () => void): void {
  try {
    WebApp.MainButton.onClick(fn);
  } catch {
    /* Ignore. */
  }
}

export function offMainButtonClick(fn: () => void): void {
  try {
    WebApp.MainButton.offClick(fn);
  } catch {
    /* Ignore. */
  }
}

export function setMainButtonLoading(loading: boolean): void {
  try {
    if (loading) WebApp.MainButton.showProgress(false);
    else WebApp.MainButton.hideProgress();
  } catch {
    /* Ignore. */
  }
}

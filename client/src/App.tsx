import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';
import { api } from './api';
import { Analytics } from './components/Analytics';
import { Dashboard } from './components/Dashboard';
import { EventDetail } from './components/EventDetail';
import { EventForm } from './components/EventForm';
import { FaqManager } from './components/FaqManager';
import { GiveawayDetail } from './components/GiveawayDetail';
import { GiveawayForm } from './components/GiveawayForm';
import { GroupPicker } from './components/GroupPicker';
import { Invites } from './components/Invites';
import { Membership } from './components/Membership';
import { ModLog } from './components/ModLog';
import { ModSettings } from './components/ModSettings';
import { PollDetail } from './components/PollDetail';
import { PollForm } from './components/PollForm';
import { PublicResult } from './components/PublicResult';
import { ScheduledPosts } from './components/ScheduledPosts';
import { Subscription } from './components/Subscription';
import { VerifyView } from './components/VerifyView';
import {
  hasStoredLanguage,
  hasTelegramLanguage,
  persistLanguage,
  resolveInitialLanguage,
  tr,
  useDocumentLanguage,
} from './i18n';
import {
  applyTelegramThemeColors,
  initTelegramApp,
  isTelegram,
  telegramThemeParams,
} from './lib/telegram';
import { languageDef, type LanguageCode } from '../../src/shared/languages.js';
import type { DashboardResponse } from '../../src/shared/types.js';
import {
  dashboardRoute,
  parseInitialRoute,
  type Route,
} from './routes';

export default function App(): ReactElement {
  const [lang, setLang] = useState<LanguageCode>(resolveInitialLanguage);
  const [route, setRoute] = useState<Route>(() => parseInitialRoute());
  const [groupTimezone, setGroupTimezone] = useState<string | undefined>(undefined);
  const [lastGroupId, setLastGroupId] = useState<number | null>(null);
  /** Group default language already applied for this dashboard load. */
  const groupLangAppliedFor = useRef<number | null>(null);

  useDocumentLanguage(lang);
  const langDef = languageDef(lang);

  // Telegram chrome + CSS variables from themeParams (fallbacks in CSS
  // cover preview mode outside Telegram).
  const themeVars = useMemo(() => {
    const p = telegramThemeParams();
    const vars: Record<string, string> = {};
    if (p.bgColor) vars['--tg-bg'] = p.bgColor;
    if (p.secondaryBgColor) vars['--tg-secondary-bg'] = p.secondaryBgColor;
    if (p.textColor) vars['--tg-text'] = p.textColor;
    if (p.hintColor) vars['--tg-hint'] = p.hintColor;
    if (p.linkColor) vars['--tg-link'] = p.linkColor;
    if (p.buttonColor) vars['--tg-button'] = p.buttonColor;
    if (p.buttonTextColor) vars['--tg-button-text'] = p.buttonTextColor;
    return vars;
  }, []);
  const themeBg = themeVars['--tg-bg'];

  useEffect(() => {
    initTelegramApp();
    if (themeBg) {
      applyTelegramThemeColors(themeBg);
    }
  }, [themeBg]);

  const changeLanguage = useCallback(
    (next: LanguageCode) => {
      if (next === lang) return;
      persistLanguage(next);
      setLang(next);
      // The user's own UI language, independent of the group language.
      // Best-effort: the UI already switched; a failed save is silent.
      if (isTelegram()) {
        void api.setMyLanguage(next).catch(() => undefined);
      }
    },
    [lang],
  );

  const navigate = useCallback((next: Route) => {
    setRoute(next);
    // Any group-scoped view remembers its group so Back lands on that
    // group's dashboard — including views opened from a deep link,
    // where no dashboard has loaded yet.
    if ('groupId' in next) setLastGroupId(next.groupId);
  }, []);

  const goBack = useCallback(() => {
    navigate(
      lastGroupId !== null
        ? dashboardRoute(lastGroupId)
        : { view: 'none' },
    );
  }, [lastGroupId, navigate]);

  /**
   * Apply the group's default language when the dashboard loads — but
   * only when the user has no stored choice and Telegram reported no
   * language: an explicit choice always wins.
   */
  const onDashboardLoaded = useCallback(
    (group: DashboardResponse['group']) => {
      setGroupTimezone(group.timezone);
      setLastGroupId(group.id);
      if (groupLangAppliedFor.current === group.id) return;
      groupLangAppliedFor.current = group.id;
      if (!hasStoredLanguage() && !hasTelegramLanguage()) {
        setLang(group.defaultLanguage);
      }
    },
    [],
  );

  const backRoute = lastGroupId !== null ? dashboardRoute(lastGroupId) : { view: 'none' as const };

  return (
    <div className="app" style={themeVars as CSSProperties} dir={langDef.dir} lang={langDef.bcp47}>
      {!isTelegram() && (
        <div className="preview-banner">
          {tr(lang, 'app.name')} — {tr(lang, 'app.tagline')}
        </div>
      )}

      <header className="app-header">
        <h1 className="app-title">{tr(lang, 'app.name')}</h1>
      </header>

      {route.view === 'public' && (
        <PublicResult token={route.token} lang={lang} />
      )}

      {route.view === 'dashboard' && (
        <Dashboard
          groupId={route.groupId}
          lang={lang}
          onLanguageChange={changeLanguage}
          onNavigate={navigate}
          onLoaded={onDashboardLoaded}
        />
      )}

      {route.view === 'tool' && route.publishWarning === true && (
        <div className="notice" role="alert">
          <p>{tr(lang, 'common.notPostedToGroup')}</p>
          <button
            type="button"
            className="btn-icon"
            aria-label={tr(lang, 'common.close')}
            onClick={() => setRoute({ ...route, publishWarning: false })}
          >
            ✕
          </button>
        </div>
      )}

      {route.view === 'tool' && route.kind === 'giveaway' && (
        <GiveawayDetail
          id={route.id}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
        />
      )}
      {route.view === 'tool' && route.kind === 'poll' && (
        <PollDetail
          id={route.id}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
        />
      )}
      {route.view === 'tool' && route.kind === 'event' && (
        <EventDetail
          id={route.id}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
        />
      )}

      {route.view === 'create-giveaway' && (
        <GiveawayForm
          groupId={route.groupId}
          lang={lang}
          onCreated={(row) =>
            navigate({
              view: 'tool',
              kind: 'giveaway',
              id: row.id,
              publishWarning: row.published === false,
            })
          }
          onCancel={() => navigate(backRoute)}
        />
      )}
      {route.view === 'create-poll' && (
        <PollForm
          groupId={route.groupId}
          lang={lang}
          onCreated={(row) =>
            navigate({
              view: 'tool',
              kind: 'poll',
              id: row.id,
              publishWarning: row.published === false,
            })
          }
          onCancel={() => navigate(backRoute)}
        />
      )}
      {route.view === 'create-event' && (
        <EventForm
          groupId={route.groupId}
          lang={lang}
          onCreated={(row) =>
            navigate({
              view: 'tool',
              kind: 'event',
              id: row.id,
              publishWarning: row.published === false,
            })
          }
          onCancel={() => navigate(backRoute)}
        />
      )}

      {route.view === 'subscription' && (
        <Subscription
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={() => navigate(backRoute)}
        />
      )}

      {route.view === 'mod-settings' && (
        <ModSettings groupId={route.groupId} lang={lang} onBack={goBack} />
      )}

      {route.view === 'faq' && (
        <FaqManager groupId={route.groupId} lang={lang} onBack={goBack} />
      )}

      {route.view === 'mod-log' && (
        <ModLog
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
        />
      )}

      {route.view === 'verify' && (
        <VerifyView groupId={route.groupId} lang={lang} onBack={goBack} />
      )}

      {route.view === 'analytics' && (
        <Analytics
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
          onUpgrade={() => navigate({ view: 'subscription', groupId: route.groupId })}
        />
      )}

      {route.view === 'scheduled' && (
        <ScheduledPosts
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
          onUpgrade={() => navigate({ view: 'subscription', groupId: route.groupId })}
        />
      )}

      {route.view === 'membership' && (
        <Membership
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
          onUpgrade={() => navigate({ view: 'subscription', groupId: route.groupId })}
        />
      )}

      {route.view === 'invites' && (
        <Invites
          groupId={route.groupId}
          lang={lang}
          timezone={groupTimezone}
          onBack={goBack}
          onUpgrade={() => navigate({ view: 'subscription', groupId: route.groupId })}
        />
      )}

      {route.view === 'none' && (
        <div className="welcome">
          <h2>{tr(lang, 'app.tagline')}</h2>
          <p>{tr(lang, 'bot.welcome')}</p>
          <GroupPicker
            lang={lang}
            onSelect={(groupId) => navigate(dashboardRoute(groupId))}
          />
        </div>
      )}
    </div>
  );
}

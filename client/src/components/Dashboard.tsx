import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, LanguagePicker, tr } from '../i18n';
import { daysUntil, formatDate, formatNumber } from '../lib/format';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { DashboardResponse, ToolSummary } from '../../../src/shared/types.js';
import type { Route } from '../routes';
import { CopyButton } from './CopyButton';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface DashboardProps {
  groupId: number;
  lang: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  onNavigate: (route: Route) => void;
  /** Called once the dashboard loads so the App can apply the group default language. */
  onLoaded: (group: DashboardResponse['group']) => void;
}

function statusLabel(status: string, lang: LanguageCode): string {
  switch (status) {
    case 'active':
      return tr(lang, 'common.active');
    case 'closed':
      return tr(lang, 'common.closed');
    case 'cancelled':
      return tr(lang, 'common.cancelled');
    case 'drawn':
      return tr(lang, 'common.drawn');
    case 'draft':
      return tr(lang, 'common.draft');
    default:
      return status;
  }
}

function kindLabel(kind: ToolSummary['kind'], lang: LanguageCode): string {
  if (kind === 'giveaway') return tr(lang, 'giveaway.title');
  if (kind === 'poll') return tr(lang, 'poll.title');
  return tr(lang, 'rsvp.title');
}

export function Dashboard({
  groupId,
  lang,
  onLanguageChange,
  onNavigate,
  onLoaded,
}: DashboardProps): ReactElement {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [groupLang, setGroupLang] = useState<LanguageCode | null>(null);
  const [groupLangError, setGroupLangError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.dashboard(groupId);
      setData(res);
      setGroupLang(res.group.defaultLanguage);
      onLoaded(res.group);
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang, onLoaded]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeGroupLanguage = useCallback(
    async (next: LanguageCode) => {
      setGroupLang(next);
      setGroupLangError(null);
      try {
        await api.setGroupLanguage(groupId, next);
        setData((prev) =>
          prev
            ? { ...prev, group: { ...prev.group, defaultLanguage: next } }
            : prev,
        );
      } catch (err) {
        setGroupLangError(errorText(err, lang));
        // Roll the picker back to the last known good value.
        setGroupLang(data?.group.defaultLanguage ?? null);
      }
    },
    [groupId, lang, data],
  );

  const deleteGroup = useCallback(async () => {
    setDeleteError(null);
    try {
      await api.deleteGroup(groupId);
      onNavigate({ view: 'none' });
    } catch (err) {
      setDeleteError(errorText(err, lang));
      setConfirmDelete(false);
    }
  }, [groupId, lang, onNavigate]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!data) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const { group, tools } = data;
  const isAdmin = group.isAdmin;
  const planLabel =
    group.plan === 'pro'
      ? tr(lang, 'common.pro')
      : group.onTrial
        ? tr(lang, 'common.trial')
        : tr(lang, 'common.free');
  const resultUrl = (token: string): string =>
    `${window.location.origin}/r/${token}`;

  return (
    <div className="dashboard">
      <header className="dash-header">
        <h1>{group.title}</h1>
        <LanguagePicker lang={lang} value={lang} onChange={onLanguageChange} />
      </header>

      <section className="plan-card" aria-label={tr(lang, 'dashboard.plan')}>
        <div className="plan-row">
          <span className="plan-label">{tr(lang, 'dashboard.plan')}</span>
          <span className="plan-badge">{planLabel}</span>
        </div>
        {group.plan === 'pro' && group.subscriptionEndsAt && (
          <p className="muted">
            {tr(lang, 'dashboard.subscriptionActiveUntil', {
              date: formatDate(group.subscriptionEndsAt, lang, group.timezone),
            })}
          </p>
        )}
        {group.onTrial && group.subscriptionEndsAt && (
          <p className="muted">
            {tr(lang, 'dashboard.trialEndsIn', {
              days: formatNumber(Math.max(0, daysUntil(group.subscriptionEndsAt)), lang),
            })}
          </p>
        )}
        {group.plan === 'free' && (
          <p className="muted">{tr(lang, 'dashboard.freePlanLimits')}</p>
        )}
        {isAdmin && group.plan !== 'pro' && (
          <button
            type="button"
            className="btn-primary"
            onClick={() => onNavigate({ view: 'subscription', groupId })}
          >
            {tr(lang, 'dashboard.upgradeToPro')}
          </button>
        )}
        {isAdmin && group.plan === 'pro' && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate({ view: 'subscription', groupId })}
          >
            {tr(lang, 'subscription.title')}
          </button>
        )}
      </section>

      <section aria-label={tr(lang, 'dashboard.myTools')}>
        <h2>{tr(lang, 'dashboard.myTools')}</h2>
        {tools.length === 0 ? (
          <p className="muted">{tr(lang, 'dashboard.noToolsYet')}</p>
        ) : (
          <ul className="tool-list">
            {tools.map((tool) => (
              <li key={`${tool.kind}:${tool.id}`} className="tool-card">
                <button
                  type="button"
                  className="tool-card-main"
                  onClick={() =>
                    onNavigate({ view: 'tool', kind: tool.kind, id: tool.id })
                  }
                >
                  <span className="tool-kind">{kindLabel(tool.kind, lang)}</span>
                  <span className="tool-title">{tool.title}</span>
                  <span className="tool-status muted">
                    {statusLabel(tool.status, lang)}
                    {tool.deadlineAt
                      ? ` · ${formatDate(tool.deadlineAt, lang, group.timezone)}`
                      : ''}
                  </span>
                </button>
                <CopyButton
                  lang={lang}
                  value={resultUrl(tool.publicToken)}
                  label={tr(lang, 'common.shareLink')}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {isAdmin && (
        <section aria-label={tr(lang, 'ui.dashboard.moreTools')}>
          <h2>{tr(lang, 'ui.dashboard.moreTools')}</h2>
          <ul className="tool-list">
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'mod-settings', groupId })}
              >
                <span className="tool-kind">{tr(lang, 'ui.mod.title')}</span>
                <span className="tool-title">{tr(lang, 'ui.dashboard.modDesc')}</span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'mod-settings', groupId })}
              >
                <span className="tool-kind">{tr(lang, 'ui.welcome.title')}</span>
                <span className="tool-title">
                  {tr(lang, 'ui.dashboard.welcomeDesc')}
                </span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'faq', groupId })}
              >
                <span className="tool-kind">{tr(lang, 'ui.faq.title')}</span>
                <span className="tool-title">{tr(lang, 'ui.dashboard.faqDesc')}</span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'mod-log', groupId })}
              >
                <span className="tool-kind">{tr(lang, 'ui.modlog.title')}</span>
                <span className="tool-title">
                  {tr(lang, 'ui.dashboard.modlogDesc')}
                </span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'analytics', groupId })}
              >
                <span className="tool-kind-row">
                  <span className="tool-kind">{tr(lang, 'ui.analytics.title')}</span>
                  <span className="pro-badge">{tr(lang, 'common.pro')}</span>
                </span>
                <span className="tool-status muted">{tr(lang, 'ui.analytics.description')}</span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'scheduled', groupId })}
              >
                <span className="tool-kind-row">
                  <span className="tool-kind">{tr(lang, 'ui.scheduled.title')}</span>
                  <span className="pro-badge">{tr(lang, 'common.pro')}</span>
                </span>
                <span className="tool-status muted">{tr(lang, 'ui.scheduled.description')}</span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'membership', groupId })}
              >
                <span className="tool-kind-row">
                  <span className="tool-kind">{tr(lang, 'ui.membership.title')}</span>
                  <span className="pro-badge">{tr(lang, 'common.pro')}</span>
                </span>
                <span className="tool-status muted">{tr(lang, 'ui.membership.description')}</span>
              </button>
            </li>
            <li className="tool-card">
              <button
                type="button"
                className="tool-card-main"
                onClick={() => onNavigate({ view: 'invites', groupId })}
              >
                <span className="tool-kind-row">
                  <span className="tool-kind">{tr(lang, 'ui.invites.title')}</span>
                  <span className="pro-badge">{tr(lang, 'common.pro')}</span>
                </span>
                <span className="tool-status muted">{tr(lang, 'ui.invites.description')}</span>
              </button>
            </li>
          </ul>
        </section>
      )}

      {isAdmin && (
        <section className="create-section">
          <h2>{tr(lang, 'dashboard.createFirst')}</h2>
          <div className="create-buttons">
            <button
              type="button"
              className="btn-primary"
              onClick={() => onNavigate({ view: 'create-giveaway', groupId })}
            >
              {tr(lang, 'giveaway.createTitle')}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onNavigate({ view: 'create-poll', groupId })}
            >
              {tr(lang, 'poll.createTitle')}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => onNavigate({ view: 'create-event', groupId })}
            >
              {tr(lang, 'rsvp.createTitle')}
            </button>
          </div>

          {groupLang !== null && (
            <div className="group-lang">
              <LanguagePicker
                lang={lang}
                value={groupLang}
                onChange={(next) => void changeGroupLanguage(next)}
                persist={false}
              />
              {groupLangError && <p className="field-error">{groupLangError}</p>}
            </div>
          )}

          <div className="danger-zone">
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (confirmDelete) void deleteGroup();
                else setConfirmDelete(true);
              }}
            >
              {confirmDelete ? tr(lang, 'common.confirm') : tr(lang, 'common.delete')}
            </button>
            {confirmDelete && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmDelete(false)}
              >
                {tr(lang, 'common.cancel')}
              </button>
            )}
            {deleteError && <p className="field-error">{deleteError}</p>}
          </div>
        </section>
      )}

      {!isAdmin && (
        <p className="muted">{tr(lang, 'errors.notAdmin')}</p>
      )}
    </div>
  );
}

/**
 * FAQ auto-replies (tool 7): list the group's FAQ rules, create a new
 * one, delete one.
 *
 * Free plan: at most 10 rules per group (PLAN_CAPS.free.faqRulesLimit);
 * the server enforces it with 403 `pro_required`, which renders through
 * i18n. Keywords are entered comma-separated and split client-side.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatNumber } from '../lib/format';
import { FAQ_LIMITS, validateFaq } from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { PLAN_CAPS } from '../../../src/shared/pricing.js';
import type { FaqRuleRow } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface FaqManagerProps {
  groupId: number;
  lang: LanguageCode;
  onBack: () => void;
}

export function FaqManager({ groupId, lang, onBack }: FaqManagerProps): ReactElement {
  const [rules, setRules] = useState<FaqRuleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [keywordsRaw, setKeywordsRaw] = useState('');
  const [reply, setReply] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFaq(groupId);
      setRules(res.rules);
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = useCallback(async () => {
    const keywords = keywordsRaw
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    if (validateFaq({ keywords, reply })) {
      setFormError(tr(lang, 'errors.invalidInput'));
      setNotice(null);
      return;
    }
    setFormError(null);
    setNotice(null);
    setBusy(true);
    try {
      const rule = await api.createFaq(groupId, {
        keywords,
        reply: reply.trim(),
      });
      setRules((prev) => (prev ? [...prev, rule] : [rule]));
      setKeywordsRaw('');
      setReply('');
      setNotice(tr(lang, 'ui.faq.ruleAdded'));
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [groupId, keywordsRaw, lang, reply]);

  const remove = useCallback(
    async (ruleId: number) => {
      setFormError(null);
      setNotice(null);
      try {
        await api.deleteFaq(groupId, ruleId);
        setRules((prev) => (prev ? prev.filter((r) => r.id !== ruleId) : prev));
        setNotice(tr(lang, 'ui.faq.ruleDeleted'));
      } catch (err) {
        setFormError(errorText(err, lang));
      }
    },
    [groupId, lang],
  );

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void create();
  };

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!rules) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.faq.title')}</h1>
      <p className="muted">{tr(lang, 'ui.faq.description')}</p>
      <p className="muted">
        {tr(lang, 'ui.faq.limitNote', {
          limit: formatNumber(PLAN_CAPS.free.faqRulesLimit, lang),
        })}
      </p>

      <section>
        {rules.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.faq.noRules')}</p>
        ) : (
          <ul className="tool-list">
            {rules.map((rule) => (
              <li key={rule.id} className="tool-card">
                <div className="tool-card-main">
                  <span className="tool-kind">{rule.keywords.join(', ')}</span>
                  <span className="tool-title">{rule.reply}</span>
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => void remove(rule.id)}
                  aria-label={tr(lang, 'common.delete')}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form className="tool-form" onSubmit={onSubmit}>
        <label className="field">
          <span>{tr(lang, 'ui.faq.keywords')}</span>
          <input
            type="text"
            value={keywordsRaw}
            maxLength={FAQ_LIMITS.keywordsMax * (FAQ_LIMITS.keywordMax + 1)}
            placeholder={tr(lang, 'ui.faq.keywordsPlaceholder')}
            onChange={(e) => setKeywordsRaw(e.target.value)}
            required
          />
        </label>
        <p className="field-hint">{tr(lang, 'ui.faq.keywordsHint')}</p>

        <label className="field">
          <span>{tr(lang, 'ui.faq.reply')}</span>
          <textarea
            value={reply}
            maxLength={FAQ_LIMITS.replyMax}
            placeholder={tr(lang, 'ui.faq.replyPlaceholder')}
            onChange={(e) => setReply(e.target.value)}
            rows={3}
            required
          />
        </label>

        {formError && (
          <p className="field-error" role="alert">
            {formError}
          </p>
        )}
        {notice && (
          <p className="success-line" role="status">
            {notice}
          </p>
        )}

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            {tr(lang, 'ui.faq.addRule')}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Anti-spam + welcome & rules settings (tools 1 + 2).
 *
 * One form over the group's mod settings: anti-spam toggles and numeric
 * limits, the banned-words editor, the lockdown switch, and the welcome /
 * rules text editors. One Save PUTs the whole settings row; lockdown is
 * applied immediately via its own endpoint because it is an emergency
 * switch, not a draft setting.
 *
 * Limits mirror the server (SEVEN_TOOLS_PLAN.md §5) via
 * `validateModSettings`; server error codes render through i18n.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { MOD_LIMITS, validateModSettings } from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { ModSettingsRow } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface ModSettingsProps {
  groupId: number;
  lang: LanguageCode;
  onBack: () => void;
}

export function ModSettings({ groupId, lang, onBack }: ModSettingsProps): ReactElement {
  const [settings, setSettings] = useState<ModSettingsRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lockdownBusy, setLockdownBusy] = useState(false);
  const [newWord, setNewWord] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSettings(await api.getModSettings(groupId));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const setNum = (key: keyof ModSettingsRow, raw: string): void => {
    const n = Number(raw);
    setSettings((prev) =>
      prev ? { ...prev, [key]: Number.isFinite(n) ? Math.trunc(n) : 0 } : prev,
    );
  };

  const addWord = (): void => {
    const word = newWord.trim();
    if (!word || !settings) return;
    if (settings.bannedWords.length >= MOD_LIMITS.bannedWordsMax) return;
    if (settings.bannedWords.some((w) => w.toLowerCase() === word.toLowerCase())) {
      setNewWord('');
      return;
    }
    setSettings({ ...settings, bannedWords: [...settings.bannedWords, word] });
    setNewWord('');
  };

  const removeWord = (index: number): void => {
    setSettings((prev) =>
      prev ? { ...prev, bannedWords: prev.bannedWords.filter((_, i) => i !== index) } : prev,
    );
  };

  const toggleLockdown = useCallback(async () => {
    if (!settings) return;
    setFormError(null);
    setLockdownBusy(true);
    try {
      const updated = await api.setLockdown(groupId, !settings.lockdown);
      setSettings(updated);
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setLockdownBusy(false);
    }
  }, [groupId, lang, settings]);

  const save = useCallback(async () => {
    if (!settings) return;
    if (validateModSettings(settings)) {
      setFormError(tr(lang, 'errors.invalidInput'));
      setSaved(false);
      return;
    }
    setFormError(null);
    setSaved(false);
    setBusy(true);
    try {
      const updated = await api.updateModSettings(groupId, {
        antiSpamEnabled: settings.antiSpamEnabled,
        verifyNewMembers: settings.verifyNewMembers,
        newMemberGraceHours: settings.newMemberGraceHours,
        restrictLinksNewMembers: settings.restrictLinksNewMembers,
        floodMaxMessages: settings.floodMaxMessages,
        floodWindowSeconds: settings.floodWindowSeconds,
        warnThreshold: settings.warnThreshold,
        warnAction: settings.warnAction,
        muteMinutes: settings.muteMinutes,
        bannedWords: settings.bannedWords,
        welcomeEnabled: settings.welcomeEnabled,
        welcomeText: settings.welcomeText,
        rulesText: settings.rulesText,
        faqEnabled: settings.faqEnabled,
      });
      setSettings(updated);
      setSaved(true);
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [groupId, lang, settings]);

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void save();
  };

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!settings) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  return (
    <form className="tool-form" onSubmit={onSubmit}>
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.mod.title')}</h1>
      <p className="muted">{tr(lang, 'ui.mod.description')}</p>

      <fieldset className="field">
        <legend>{tr(lang, 'ui.mod.antiSpamSection')}</legend>

        <label className="field-check">
          <input
            type="checkbox"
            checked={settings.antiSpamEnabled}
            onChange={(e) =>
              setSettings({ ...settings, antiSpamEnabled: e.target.checked })
            }
          />
          <span>{tr(lang, 'ui.mod.enableAntiSpam')}</span>
        </label>

        <label className="field-check">
          <input
            type="checkbox"
            checked={settings.verifyNewMembers}
            onChange={(e) =>
              setSettings({ ...settings, verifyNewMembers: e.target.checked })
            }
          />
          <span>{tr(lang, 'ui.mod.verifyNewMembers')}</span>
        </label>
        <p className="field-hint">{tr(lang, 'ui.mod.verifyNewMembersHint')}</p>

        <label className="field">
          <span>{tr(lang, 'ui.mod.graceHours')}</span>
          <input
            type="number"
            min={MOD_LIMITS.graceHoursMin}
            max={MOD_LIMITS.graceHoursMax}
            value={settings.newMemberGraceHours}
            onChange={(e) => setNum('newMemberGraceHours', e.target.value)}
          />
        </label>
        <p className="field-hint">{tr(lang, 'ui.mod.graceHoursHint')}</p>

        <label className="field-check">
          <input
            type="checkbox"
            checked={settings.restrictLinksNewMembers}
            onChange={(e) =>
              setSettings({ ...settings, restrictLinksNewMembers: e.target.checked })
            }
          />
          <span>{tr(lang, 'ui.mod.restrictLinks')}</span>
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.mod.floodMax')}</span>
          <input
            type="number"
            min={MOD_LIMITS.floodMaxMin}
            max={MOD_LIMITS.floodMaxMax}
            value={settings.floodMaxMessages}
            onChange={(e) => setNum('floodMaxMessages', e.target.value)}
          />
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.mod.floodWindow')}</span>
          <input
            type="number"
            min={MOD_LIMITS.floodWindowMin}
            max={MOD_LIMITS.floodWindowMax}
            value={settings.floodWindowSeconds}
            onChange={(e) => setNum('floodWindowSeconds', e.target.value)}
          />
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.mod.warnThreshold')}</span>
          <input
            type="number"
            min={MOD_LIMITS.warnThresholdMin}
            max={MOD_LIMITS.warnThresholdMax}
            value={settings.warnThreshold}
            onChange={(e) => setNum('warnThreshold', e.target.value)}
          />
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.mod.warnAction')}</span>
          <select
            value={settings.warnAction}
            onChange={(e) => {
              const next = e.target.value;
              if (next === 'mute' || next === 'ban' || next === 'kick') {
                setSettings({ ...settings, warnAction: next });
              }
            }}
          >
            <option value="mute">{tr(lang, 'ui.mod.warnMute')}</option>
            <option value="ban">{tr(lang, 'ui.mod.warnBan')}</option>
            <option value="kick">{tr(lang, 'ui.mod.warnKick')}</option>
          </select>
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.mod.muteMinutes')}</span>
          <input
            type="number"
            min={MOD_LIMITS.muteMinutesMin}
            max={MOD_LIMITS.muteMinutesMax}
            value={settings.muteMinutes}
            onChange={(e) => setNum('muteMinutes', e.target.value)}
          />
        </label>
      </fieldset>

      <fieldset className="field">
        <legend>{tr(lang, 'ui.mod.bannedWords')}</legend>
        <p className="field-hint">{tr(lang, 'ui.mod.bannedWordsHint')}</p>
        {settings.bannedWords.length > 0 && (
          <ul className="name-list">
            {settings.bannedWords.map((word, i) => (
              <li key={`${word}-${i}`}>
                {word}
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => removeWord(i)}
                  aria-label={tr(lang, 'common.delete')}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {settings.bannedWords.length < MOD_LIMITS.bannedWordsMax && (
          <div className="option-row">
            <input
              type="text"
              value={newWord}
              maxLength={MOD_LIMITS.bannedWordMax}
              placeholder={tr(lang, 'ui.mod.wordPlaceholder')}
              onChange={(e) => setNewWord(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addWord();
                }
              }}
            />
            <button type="button" className="btn-secondary" onClick={addWord}>
              {tr(lang, 'ui.mod.addWord')}
            </button>
          </div>
        )}
      </fieldset>

      <fieldset className="field">
        <legend>{tr(lang, 'ui.mod.lockdown')}</legend>
        <p className="field-hint">{tr(lang, 'ui.mod.lockdownHint')}</p>
        {settings.lockdown && (
          <p className="notice" role="status">
            {tr(lang, 'ui.mod.lockdownOn')}
          </p>
        )}
        <button
          type="button"
          className={settings.lockdown ? 'btn-secondary' : 'btn-danger'}
          disabled={lockdownBusy}
          onClick={() => void toggleLockdown()}
        >
          {settings.lockdown
            ? tr(lang, 'ui.mod.lockdownDisable')
            : tr(lang, 'ui.mod.lockdownEnable')}
        </button>
      </fieldset>

      <fieldset className="field">
        <legend>{tr(lang, 'ui.welcome.title')}</legend>
        <label className="field-check">
          <input
            type="checkbox"
            checked={settings.welcomeEnabled}
            onChange={(e) =>
              setSettings({ ...settings, welcomeEnabled: e.target.checked })
            }
          />
          <span>{tr(lang, 'ui.welcome.enable')}</span>
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.welcome.text')}</span>
          <textarea
            value={settings.welcomeText}
            maxLength={MOD_LIMITS.welcomeTextMax}
            placeholder={tr(lang, 'ui.welcome.textPlaceholder')}
            onChange={(e) =>
              setSettings({ ...settings, welcomeText: e.target.value })
            }
            rows={3}
          />
        </label>

        <label className="field">
          <span>{tr(lang, 'ui.welcome.rules')}</span>
          <textarea
            value={settings.rulesText}
            maxLength={MOD_LIMITS.rulesTextMax}
            placeholder={tr(lang, 'ui.welcome.rulesPlaceholder')}
            onChange={(e) =>
              setSettings({ ...settings, rulesText: e.target.value })
            }
            rows={4}
          />
        </label>
        <p className="field-hint">{tr(lang, 'ui.welcome.rulesHint')}</p>

        <label className="field-check">
          <input
            type="checkbox"
            checked={settings.faqEnabled}
            onChange={(e) =>
              setSettings({ ...settings, faqEnabled: e.target.checked })
            }
          />
          <span>{tr(lang, 'ui.faq.title')}</span>
        </label>
      </fieldset>

      {formError && (
        <p className="field-error" role="alert">
          {formError}
        </p>
      )}
      {saved && (
        <p className="success-line" role="status">
          {tr(lang, 'ui.mod.saved')}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {tr(lang, 'common.save')}
        </button>
        <button type="button" className="btn-secondary" onClick={onBack}>
          {tr(lang, 'common.cancel')}
        </button>
      </div>
    </form>
  );
}

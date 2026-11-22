'use client';

import React, { useState } from 'react';
import { Category, Settings } from '@/lib/types';
import { CATEGORY_TYPES } from '@/lib/categories';
import { api, ApiError } from '@/lib/api';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { useModal } from '@/components/providers/ModalProvider';
import { Icon } from '@/components/Icon';
import { CategoryModal } from '@/components/modals/CategoryModal';
import { RemindersSettings } from '@/components/settings/RemindersSettings';

interface DaySettingsFormProps {
  settings: Settings;
  isLoaded: boolean;
  onSave: (vals: {
    wake: string;
    bedtime: string;
    closeDayTime: string;
    autoApplyTemplates: boolean;
  }) => Promise<void>;
}

function DaySettingsForm({ settings, isLoaded, onSave }: DaySettingsFormProps) {
  const [wake, setWake] = useState(() => (isLoaded ? settings.target_wake || '06:30' : ''));
  const [bedtime, setBedtime] = useState(() => (isLoaded ? settings.target_bedtime || '23:30' : ''));
  const [closeDayTime, setCloseDayTime] = useState(() => (isLoaded ? settings.close_day_time || '22:00' : ''));
  const [autoApplyTemplates, setAutoApplyTemplates] = useState(() =>
    isLoaded ? settings.auto_apply_templates !== 'false' : true
  );
  const [dayError, setDayError] = useState<string | null>(null);
  const [daySaving, setDaySaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDaySaving(true);
    setDayError(null);

    try {
      await onSave({ wake, bedtime, closeDayTime, autoApplyTemplates });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setDayError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setDaySaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      {dayError ? <div className="error-box">{dayError}</div> : null}
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor="setting-wake">
            Wake time
          </label>
          <input
            type="time"
            id="setting-wake"
            className="form-input"
            value={wake}
            disabled={!isLoaded}
            required
            onChange={(e) => setWake(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="setting-bedtime">
            Bedtime
          </label>
          <input
            type="time"
            id="setting-bedtime"
            className="form-input"
            value={bedtime}
            disabled={!isLoaded}
            required
            onChange={(e) => setBedtime(e.target.value)}
          />
        </div>
      </div>
      <div className="form-group" style={{ maxWidth: '280px' }}>
        <label className="form-label" htmlFor="setting-close-day">
          Close-day time
        </label>
        <input
          type="time"
          id="setting-close-day"
          className="form-input"
          value={closeDayTime}
          disabled={!isLoaded}
          required
          onChange={(e) => setCloseDayTime(e.target.value)}
        />
      </div>
      <div className="form-group" style={{ marginBottom: '18px' }}>
        <label
          htmlFor="setting-auto-apply"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            cursor: isLoaded ? 'pointer' : 'default',
            fontSize: '14px',
            fontWeight: 500,
          }}
        >
          <input
            type="checkbox"
            id="setting-auto-apply"
            checked={autoApplyTemplates}
            disabled={!isLoaded}
            onChange={(e) => setAutoApplyTemplates(e.target.checked)}
          />
          <span>Add template blocks automatically</span>
        </label>
        <div className="form-hint" style={{ marginLeft: '24px' }}>
          Recurring blocks are added for this week and next every day.
        </div>
      </div>
      <button type="submit" className="btn-primary" disabled={!isLoaded || daySaving}>
        Save
      </button>
    </form>
  );
}

export default function SettingsPage() {
  const {
    settings,
    settingsLoaded,
    refreshSettings,
    categories,
    refreshCategories,
  } = useAppData();
  const { showToast } = useToast();
  const { openModal, closeModal } = useModal();

  const isLoaded = settingsLoaded || Object.keys(settings).length > 0;

  const handleSaveDay = async (vals: {
    wake: string;
    bedtime: string;
    closeDayTime: string;
    autoApplyTemplates: boolean;
  }) => {
    const changed: Record<string, string> = {};
    if (vals.wake !== settings.target_wake) changed.target_wake = vals.wake;
    if (vals.bedtime !== settings.target_bedtime) changed.target_bedtime = vals.bedtime;
    if (vals.closeDayTime !== settings.close_day_time) changed.close_day_time = vals.closeDayTime;
    const autoApplyStr = vals.autoApplyTemplates ? 'true' : 'false';
    if (autoApplyStr !== (settings.auto_apply_templates ?? 'true')) {
      changed.auto_apply_templates = autoApplyStr;
    }
    if (Object.keys(changed).length > 0) {
      await api.updateSettings(changed);
    }
    showToast('Settings saved', 'success');
    await refreshSettings();
  };

  const handleOpenAddCategory = () => {
    openModal(
      <CategoryModal
        onClose={closeModal}
        onSaved={refreshCategories}
      />
    );
  };

  const handleOpenEditCategory = (cat: Category) => {
    openModal(
      <CategoryModal
        category={cat}
        onClose={closeModal}
        onSaved={refreshCategories}
      />
    );
  };

  const handleToggleArchive = async (cat: Category) => {
    try {
      const willArchive = !cat.archived;
      await api.updateCategory(cat.id, {
        name: cat.name,
        color: cat.color,
        type: cat.type,
        private: cat.private,
        archived: willArchive,
        sort_order: cat.sort_order,
      });
      showToast(willArchive ? 'Category archived' : 'Category unarchived', 'success');
      await refreshCategories();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      showToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);

  return (
    <div className="sub-view settings-view">
      <div className="view-header">
        <h1 className="view-heading">Settings</h1>
      </div>

      <section className="settings-section" aria-labelledby="settings-day-title">
        <h2 id="settings-day-title" className="settings-section-title">
          Day
        </h2>
        <DaySettingsForm
          key={isLoaded ? 'loaded' : 'loading'}
          settings={settings}
          isLoaded={isLoaded}
          onSave={handleSaveDay}
        />
      </section>

      <RemindersSettings
        key={isLoaded ? 'reminders-loaded' : 'reminders-loading'}
        settings={settings}
        isLoaded={isLoaded}
        onRefreshSettings={refreshSettings}
      />

      <section className="settings-section" aria-labelledby="settings-categories-title">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <h2 id="settings-categories-title" className="settings-section-title" style={{ marginBottom: 0 }}>
            Categories
          </h2>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={handleOpenAddCategory}
          >
            <Icon name="plus" size={14} /> Add category
          </button>
        </div>

        <div className="settings-categories-list">
          {CATEGORY_TYPES.map((t) => {
            const items = active.filter((c) => c.type === t.type);
            if (items.length === 0) return null;
            return (
              <div key={t.type} style={{ marginBottom: '16px' }}>
                <div className="cat-group-label" style={{ marginBottom: '6px' }}>
                  {t.label}
                </div>
                {items.map((cat) => (
                  <div key={cat.id} className="list-row">
                    <span
                      className="cat-dot"
                      style={{ backgroundColor: cat.color, width: '10px', height: '10px' }}
                    />
                    <div className="list-row-main">
                      <span className="list-row-title">
                        {cat.name}
                        {cat.private ? (
                          <Icon name="lock" size={14} title="Private" className="cat-lock-icon" />
                        ) : null}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleOpenEditCategory(cat)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="action-btn btn-sm"
                        onClick={() => handleToggleArchive(cat)}
                      >
                        Archive
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}

          {archived.length > 0 ? (
            <div style={{ marginTop: '20px' }}>
              <div className="cat-group-label" style={{ marginBottom: '6px' }}>
                Archived
              </div>
              {archived.map((cat) => (
                <div key={cat.id} className="list-row is-inactive">
                  <span
                    className="cat-dot"
                    style={{ backgroundColor: cat.color, width: '10px', height: '10px', opacity: 0.6 }}
                  />
                  <div className="list-row-main">
                    <span className="list-row-title">
                      {cat.name}
                      {cat.private ? (
                        <Icon name="lock" size={14} title="Private" className="cat-lock-icon" />
                      ) : null}
                      <span style={{ fontSize: '11px', color: 'var(--text-3)', fontWeight: 400 }}>
                        (Archived)
                      </span>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      onClick={() => handleOpenEditCategory(cat)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="action-btn btn-sm"
                      onClick={() => handleToggleArchive(cat)}
                    >
                      Unarchive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

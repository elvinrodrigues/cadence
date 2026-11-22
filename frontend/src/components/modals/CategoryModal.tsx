'use client';

import React, { useState } from 'react';
import { Category, CategoryType } from '@/lib/types';
import { CATEGORY_TYPES } from '@/lib/categories';
import { api, ApiError } from '@/lib/api';
import { useAppData } from '@/components/providers/AppDataProvider';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader } from './parts';

const PRESETS = [
  '#3a63d8', '#2563eb', '#0284c7', '#0d9488',
  '#16a34a', '#65a30d', '#d97706', '#ea580c',
  '#dc2626', '#db2777', '#9333ea', '#4f46e5',
];
const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

interface CategoryModalProps {
  category?: Category | null;
  onClose: () => void;
  onSaved?: () => void;
}

export function CategoryModal({
  category,
  onClose,
  onSaved,
}: CategoryModalProps) {
  const isEditing = Boolean(category);
  const { refreshCategories } = useAppData();
  const { showToast } = useToast();

  const [name, setName] = useState(category?.name || '');
  const [color, setColor] = useState(category?.color || PRESETS[0]);
  const [hexInput, setHexInput] = useState(category?.color || PRESETS[0]);
  const [type, setType] = useState<CategoryType>(category?.type || 'focus');
  const [isPrivate, setIsPrivate] = useState(category?.private || false);
  const [error, setError] = useState<string | null>(null);
  const [inUseError, setInUseError] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleColorPreset = (c: string) => {
    setColor(c);
    setHexInput(c);
  };

  const handleHexChange = (val: string) => {
    setHexInput(val);
    if (HEX_RE.test(val)) setColor(val);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Category name cannot be empty');
      return;
    }
    if (!HEX_RE.test(hexInput)) {
      setError('Category color must be a hex colour like #3b82f6');
      return;
    }

    setLoading(true);
    setError(null);
    setInUseError(false);

    try {
      if (isEditing && category) {
        await api.updateCategory(category.id, {
          name: cleanName,
          color: hexInput,
          type,
          private: isPrivate,
          archived: category.archived,
          sort_order: category.sort_order,
        });
        showToast('Category updated', 'success');
      } else {
        await api.createCategory({
          name: cleanName,
          color: hexInput,
          type,
          private: isPrivate,
          archived: false,
          sort_order: 0,
        });
        showToast('Category created', 'success');
      }
      await refreshCategories();
      onSaved?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_NAME') {
        setError('A category with this name already exists');
      } else {
        setError(err instanceof Error ? err.message : 'Operation failed');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!category) return;
    setLoading(true);
    setError(null);
    setInUseError(false);

    try {
      await api.deleteCategory(category.id);
      showToast('Category deleted', 'success');
      await refreshCategories();
      onSaved?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CATEGORY_IN_USE') {
        setInUseError(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to delete');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleArchiveInstead = async () => {
    if (!category) return;
    setLoading(true);
    try {
      await api.updateCategory(category.id, {
        name: category.name,
        color: category.color,
        type: category.type,
        private: category.private,
        archived: true,
        sort_order: category.sort_order,
      });
      showToast('Category archived', 'success');
      await refreshCategories();
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <ModalHeader
        title={isEditing ? 'Edit category' : 'Add category'}
        onClose={onClose}
      />
      <form onSubmit={handleSubmit}>
        {error ? <div className="error-box">{error}</div> : null}
        {inUseError ? (
          <div className="warning-box" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span>This category has history. Archive it instead?</span>
            <button type="button" className="action-btn btn-sm" onClick={handleArchiveInstead} disabled={loading}>
              Archive
            </button>
          </div>
        ) : null}

        <div className="form-group">
          <label className="form-label" htmlFor="cat-name">Name</label>
          <input
            type="text"
            id="cat-name"
            className="form-input"
            maxLength={100}
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Colour</span>
          <div className="color-swatches" role="radiogroup" aria-label="Preset colours">
            {PRESETS.map((c) => (
              <button
                key={c}
                type="button"
                className={`color-swatch ${color.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
                style={{ backgroundColor: c }}
                onClick={() => handleColorPreset(c)}
                aria-label={`Select colour ${c}`}
              />
            ))}
          </div>
          <input
            type="text"
            id="cat-color-hex"
            className="form-input"
            style={{ width: '120px', marginTop: '6px' }}
            placeholder="#3b82f6"
            value={hexInput}
            onChange={(e) => handleHexChange(e.target.value)}
          />
        </div>

        <div className="form-group">
          <span className="form-label">Type</span>
          <div className="segmented-group" role="radiogroup" aria-label="Category type">
            {CATEGORY_TYPES.map((t) => (
              <button
                key={t.type}
                type="button"
                className={`segmented-btn ${type === t.type ? 'active' : ''}`}
                role="radio"
                aria-checked={type === t.type}
                onClick={() => setType(t.type)}
              >
                <span className="segmented-label">{t.label}</span>
                <span className="segmented-hint">{t.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="cat-private-toggle" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              id="cat-private-toggle"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
            />
            <span className="form-label" style={{ marginBottom: 0 }}>Private</span>
          </label>
          <div className="form-hint">Shows only the category name on timelines</div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          {isEditing ? (
            <button type="button" className="action-btn is-danger" onClick={handleDelete} disabled={loading}>
              Delete
            </button>
          ) : <span />}
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="action-btn" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {isEditing ? 'Save changes' : 'Add category'}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

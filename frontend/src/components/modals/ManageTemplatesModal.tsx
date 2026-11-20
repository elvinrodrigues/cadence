'use client';

import React from 'react';
import { Template } from '@/lib/types';
import { Icon } from '@/components/Icon';
import { ModalHeader, ModalFooter } from './parts';

interface ManageTemplatesModalProps {
  templates: Template[];
  onClose: () => void;
  onAdd: () => void;
  onToggle: (tmpl: Template) => void;
  onDelete: (tmpl: Template) => void;
  onApply: () => void;
}

const WEEKDAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ManageTemplatesModal({
  templates,
  onClose,
  onAdd,
  onToggle,
  onDelete,
  onApply,
}: ManageTemplatesModalProps) {
  return (
    <>
      <ModalHeader
        title="Templates"
        sub="Recurring blocks you can apply to a week in one go."
        onClose={onClose}
      />
      <button
        type="button"
        className="action-btn btn-block-sm"
        id="btn-add-template-modal"
        onClick={() => {
          onClose();
          onAdd();
        }}
      >
        <Icon name="plus" size={14} /> New template
      </button>

      <div className="modal-scroll">
        {templates.length === 0 ? (
          <div className="empty-desc">
            No templates yet. Add the blocks you repeat every week.
          </div>
        ) : (
          templates.map((t) => {
            const days = (t.weekdays || [])
              .map((d) => WEEKDAY_NAMES[d] || d)
              .join(', ');
            return (
              <div
                key={t.id}
                className={`list-row ${!t.active ? 'is-inactive' : ''}`}
              >
                <div className="list-row-main">
                  <div className="list-row-title">
                    <span
                      className="cat-dot"
                      style={{
                        backgroundColor: t.category_color || '#3a63d8',
                      }}
                    ></span>
                    {t.title}
                  </div>
                  <div className="list-row-sub">
                    {days} · {t.start_time.slice(0, 5)}–{t.end_time.slice(0, 5)}
                  </div>
                </div>
                <button
                  type="button"
                  className="action-btn btn-sm"
                  data-action="toggle"
                  data-id={t.id}
                  onClick={() => onToggle(t)}
                >
                  {t.active ? 'Pause' : 'Resume'}
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  data-action="delete"
                  data-id={t.id}
                  title="Delete template"
                  aria-label="Delete template"
                  onClick={() => {
                    if (
                      confirm(
                        `Delete template "${t.title}"? Future planned blocks from it are removed; past and done blocks stay.`
                      )
                    ) {
                      onDelete(t);
                    }
                  }}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            );
          })
        )}
      </div>

      <ModalFooter
        primaryLabel={
          <>
            <Icon name="bolt" size={14} /> Apply to this week
          </>
        }
        cancelLabel="Close"
        type="button"
        id="btn-apply-templates-now"
        onCancel={onClose}
        onClickPrimary={() => {
          onClose();
          onApply();
        }}
      />
    </>
  );
}

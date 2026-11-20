'use client';

import React, { useState } from 'react';
import { Habit } from '@/lib/types';
import { Icon } from '@/components/Icon';
import { ModalHeader, ModalFooter } from './parts';

interface ManageHabitsModalProps {
  habits: Habit[];
  onClose: () => void;
  onAdd: (name: string) => void;
  onToggleActive: (habit: Habit) => void;
}

export function ManageHabitsModal({
  habits,
  onClose,
  onAdd,
  onToggleActive,
}: ManageHabitsModalProps) {
  const [newHabitName, setNewHabitName] = useState('');
  const activeCount = habits.filter((h) => h.active).length;

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newHabitName.trim();
    if (clean) {
      onClose();
      onAdd(clean);
    }
  };

  return (
    <>
      <ModalHeader
        title="Habits"
        sub={`${activeCount} of 5 active`}
        onClose={onClose}
      />
      {activeCount < 5 ? (
        <form
          id="add-habit-form"
          className="inline-form"
          onSubmit={handleAddSubmit}
        >
          <input
            type="text"
            id="habit-name-input"
            className="form-input"
            placeholder="Read 10 pages"
            required
            autoFocus
            maxLength={100}
            aria-label="New habit"
            value={newHabitName}
            onChange={(e) => setNewHabitName(e.target.value)}
          />
          <button type="submit" className="btn-primary">
            <Icon name="plus" size={14} /> Add
          </button>
        </form>
      ) : (
        <div className="info-box">
          You have 5 active habits, the maximum. Pause one to add another.
        </div>
      )}

      <div className="modal-scroll">
        {habits.length === 0 ? (
          <div className="empty-desc">
            No habits yet. Pick a few small things to do every day.
          </div>
        ) : (
          habits.map((h) => (
            <div
              key={h.id}
              className={`list-row ${!h.active ? 'is-inactive' : ''}`}
            >
              <div className="list-row-main">
                <div className="list-row-title">{h.name}</div>
                <div className="list-row-sub">
                  {h.active ? 'Active' : 'Paused · history kept'}
                </div>
              </div>
              <button
                type="button"
                className="action-btn btn-sm"
                data-action="toggle"
                data-id={h.id}
                onClick={() => {
                  onClose();
                  onToggleActive(h);
                }}
              >
                {h.active ? 'Pause' : 'Resume'}
              </button>
            </div>
          ))
        )}
      </div>

      <ModalFooter
        primaryLabel="Done"
        cancelLabel=""
        type="button"
        variant="action-btn"
        id="btn-habits-done"
        onClickPrimary={onClose}
      />
    </>
  );
}

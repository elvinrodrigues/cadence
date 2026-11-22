'use client';

import React, { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/providers/ToastProvider';
import { ModalHeader } from './parts';

interface TaskDonePromptModalProps {
  taskId: number;
  taskTitle: string;
  onClose: () => void;
  onSuccess?: () => void;
}

export function TaskDonePromptModal({
  taskId,
  taskTitle,
  onClose,
  onSuccess,
}: TaskDonePromptModalProps) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);

  const handleConfirm = async () => {
    setLoading(true);
    try {
      await api.setTaskStatus(taskId, 'done');
      showToast('Task marked done', 'success');
      onSuccess?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const msg = err instanceof Error ? err.message : 'Failed to update task';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <ModalHeader
        title={`Finished “${taskTitle}”?`}
        sub="The planned block is complete. Do you want to mark the task as done too?"
        onClose={onClose}
      />
      <div className="modal-footer" style={{ marginTop: '20px' }}>
        <button
          type="button"
          className="action-btn"
          onClick={onClose}
          disabled={loading}
        >
          Not yet
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={handleConfirm}
          disabled={loading}
        >
          Yes, mark task done
        </button>
      </div>
    </>
  );
}

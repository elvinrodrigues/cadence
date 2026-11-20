'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';

interface ModalContextValue {
  openModal: (node: React.ReactNode) => void;
  closeModal: () => void;
}

const ModalContext = createContext<ModalContextValue | null>(null);

export function ModalProvider({ children }: { children: React.ReactNode }) {
  const [modalNode, setModalNode] = useState<React.ReactNode | null>(null);
  const [isActive, setIsActive] = useState(false);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<NodeJS.Timeout | null>(null);

  const closeModal = useCallback(() => {
    setIsActive(false);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setModalNode(null);
      if (lastFocusedRef.current && document.contains(lastFocusedRef.current)) {
        lastFocusedRef.current.focus();
      }
    }, 220);
  }, []);

  const openModal = useCallback((node: React.ReactNode) => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    lastFocusedRef.current = document.activeElement as HTMLElement | null;
    setModalNode(node);
    requestAnimationFrame(() => {
      setIsActive(true);
    });
  }, []);

  // Escape to close
  useEffect(() => {
    if (!modalNode) return;
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [modalNode, closeModal]);

  // Autofocus the first [autofocus] or interactive input/button on open
  useEffect(() => {
    if (!isActive || !contentRef.current) return;
    const focusTarget =
      (contentRef.current.querySelector('[autofocus]') as HTMLElement | null) ||
      (contentRef.current.querySelector(
        'input:not([type="hidden"]), textarea, button.btn-primary'
      ) as HTMLElement | null);
    if (focusTarget) {
      const timer = setTimeout(() => focusTarget.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [isActive, modalNode]);

  return (
    <ModalContext.Provider value={{ openModal, closeModal }}>
      {children}
      {modalNode && (
        <div
          className={`modal-backdrop ${isActive ? 'active' : ''}`}
          onClick={closeModal}
        >
          <div
            ref={contentRef}
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            {modalNode}
          </div>
        </div>
      )}
    </ModalContext.Provider>
  );
}

export function useModal(): ModalContextValue {
  const ctx = useContext(ModalContext);
  if (!ctx) throw new Error('useModal must be used within ModalProvider');
  return ctx;
}

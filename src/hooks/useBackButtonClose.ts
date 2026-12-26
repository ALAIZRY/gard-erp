import { useEffect, useRef } from 'react';

// Global stack tracking open modals in hierarchical order
const activeModalStack: string[] = [];
let isProgrammaticHistoryBack = false;

/**
 * Custom hook to intercept phone/browser back button presses when a modal, popup, or camera scanner is open.
 * Closes the topmost active modal instead of navigating back to previous tab/page or closing parent modals.
 */
export function useBackButtonClose(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const modalId = 'modal_' + Math.random().toString(36).substring(2, 9);
    activeModalStack.push(modalId);

    // 1. Push a temporary history entry for this modal
    try {
      window.history.pushState(
        { isModal: true, modalId, tab: window.location.hash.replace('#', '') || 'catalog' },
        '',
        window.location.href
      );
    } catch (e) {
      // ignore
    }

    let closedByPopstate = false;

    // 2. Handle popstate (mobile/browser back button pressed)
    const handlePopState = () => {
      // If this popstate was dispatched because a child modal called window.history.back() programmatically, ignore it!
      if (isProgrammaticHistoryBack) {
        return;
      }

      (window as any).__modalHandledPopState = true;

      // Only close if this modal is currently at the top of the modal stack
      if (activeModalStack.length > 0 && activeModalStack[activeModalStack.length - 1] === modalId) {
        closedByPopstate = true;
        activeModalStack.pop();
        if (onCloseRef.current) {
          onCloseRef.current();
        }
      }
    };

    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);

      // Remove from stack if still present
      const stackIndex = activeModalStack.indexOf(modalId);
      if (stackIndex !== -1) {
        activeModalStack.splice(stackIndex, 1);
      }

      // 3. If modal was closed via UI (X button, save, camera detect, backdrop click) rather than back button,
      // revert the history entry we pushed so history stack stays clean.
      if (!closedByPopstate) {
        try {
          if (window.history.state && window.history.state.modalId === modalId) {
            (window as any).__modalHandledPopState = true;
            isProgrammaticHistoryBack = true;
            window.history.back();
            setTimeout(() => {
              isProgrammaticHistoryBack = false;
            }, 100);
          }
        } catch (e) {
          // ignore
        }
      }
    };
  }, [isOpen]);
}

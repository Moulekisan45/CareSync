import { useAuth } from '../context/AuthContext';
import { useEffect, useId, useRef } from 'react';

export default function ConfirmDialog({ title, onClose, children }) {
  const { t } = useAuth();
  const dialog = useRef(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className="care-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="care-dialog-heading">
      <h2 id={heading}>{title}</h2>
      <button type="button" className="btn-secondary" onClick={onClose} aria-label={t("Close dialog")}>{t("Close")}</button>
    </div>
    {children}
  </dialog>;
}

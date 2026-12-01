import { useEffect } from 'react';
import { CircleCheck, CircleAlert } from 'lucide-react';

const TOAST_MS = 2500;

// toast: { id, message, error } | null。読み上げのため、空でも枠は置いておく
export default function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(onClose, TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  const Icon = toast?.error ? CircleAlert : CircleCheck;

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4 pointer-events-none"
    >
      {toast && (
        <div
          key={toast.id}
          className={`flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-sm font-semibold text-white ${
            toast.error ? 'bg-ng' : 'bg-ink'
          }`}
        >
          <Icon size={18} className="shrink-0" />
          {toast.message}
        </div>
      )}
    </div>
  );
}

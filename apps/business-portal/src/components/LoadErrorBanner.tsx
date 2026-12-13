import { AlertTriangle } from 'lucide-react';

/**
 * Says that data failed to load, so a failure never passes for "you have
 * nothing" (audit BIZ-09). A dashboard of zeros after a network error reads to
 * an owner as "nobody came", which is worse than an error they can retry.
 */
export function LoadErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="bp2-card"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 16px',
        marginBottom: 20,
        background: '#FEF2F2',
        borderColor: '#FECACA',
        color: '#991B1B',
        fontSize: 13,
      }}
    >
      <AlertTriangle className="h-4 w-4" style={{ flexShrink: 0 }} />
      <span style={{ flex: 1 }}>{message}</span>
      {onRetry && (
        <button type="button" className="bp2-btn bp2-btn-secondary" style={{ height: 30 }} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

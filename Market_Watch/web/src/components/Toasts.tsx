import { describeEvent } from "../lib/notify";
import type { AlertEvent } from "../lib/types";

export function Toasts({ events, onDismiss }: { events: AlertEvent[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toasts" role="region" aria-label="Alerts" aria-live="assertive">
      {events.map((e) => {
        const { title, body } = describeEvent(e);
        return (
          <div key={e.id} className={`toast toast-${e.kind}`} role="alert">
            <strong>{e.kind === "stop" ? "⛔ " : "🎯 "}{title}</strong>
            <div>{body}</div>
            <button type="button" onClick={() => onDismiss(e.id)} aria-label={`Dismiss ${title}`}>Dismiss</button>
          </div>
        );
      })}
    </div>
  );
}

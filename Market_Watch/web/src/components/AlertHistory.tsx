import { formatPrice, formatTime } from "../lib/format";
import { HISTORY_LIMIT } from "../lib/storage";
import type { AlertEvent } from "../lib/types";

export function AlertHistory({ events, onClear }: { events: AlertEvent[]; onClear: () => void }) {
  return (
    <section className="history" aria-labelledby="history-h">
      <div className="section-head">
        <h2 id="history-h">Alert history <span className="muted">(last {HISTORY_LIMIT})</span></h2>
        {events.length > 0 && <button type="button" className="secondary" onClick={onClear}>Clear</button>}
      </div>
      {events.length === 0 ? (
        <p className="muted">No alerts yet.</p>
      ) : (
        <table>
          <thead>
            <tr><th scope="col">Time</th><th scope="col">Symbol</th><th scope="col">Level</th><th scope="col" className="num">Level value</th><th scope="col" className="num">Price at trigger</th></tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td><time dateTime={e.at}>{formatTime(e.at)}</time></td>
                <td>{e.symbol}</td>
                <td>{e.side.toUpperCase()} {e.kind.toUpperCase()}</td>
                <td className="num">{formatPrice(e.level)}</td>
                <td className="num">{formatPrice(e.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

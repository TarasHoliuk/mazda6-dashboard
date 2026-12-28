import { useRef, useLayoutEffect } from "react";
import { Fuel, Gauge, ReceiptText, Package, Wrench } from "lucide-react";
import type { Expense } from "./types";
import { Tooltip } from "@mui/material";
export function SymbolTile({ kind }: { kind: Expense["kind"] }) {
  const Icon =
    {
      fuel: Fuel,
      mileage: Gauge,
      expense: ReceiptText,
      parts: Package,
      visit: Wrench,
    }[kind] || ReceiptText;
  return (
    <span className={"symbol " + kind}>
      <Icon size={18} />
    </span>
  );
}
export function Monthly({
  months,
  monthly,
}: {
  months: string[];
  monthly: Map<string, Map<string, number>>;
}) {
  const data = months.map(
    (m) =>
      [...(monthly.get(m)?.values() ?? [])].reduce((s, v) => s + v, 0) / 100,
  );
  const scroll = useRef<HTMLDivElement>(null);
  const last = months.at(-1);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
  }, [last, months.length]);
  const max = Math.max(...data, 1);
  const years = new Set(months.map((m) => m.slice(0, 4)));
  return months.length ? (
    <div className="month-chart" ref={scroll}>
      <div>
        {months.map((m, i) => {
          const name = /^\d{4}-\d\d$/.test(m)
            ? new Date(m + "-01T00:00:00Z")
                .toLocaleDateString("uk-UA", {
                  timeZone: "UTC",
                  month: "short",
                  year: years.size > 1 ? "2-digit" : undefined,
                })
                .replace(".", "")
            : "Без дати";
          const label =
            m +
            " · " +
            data[i].toLocaleString("uk-UA", { minimumFractionDigits: 2 }) +
            " ₴";
          return (
            <Tooltip
              key={m}
              title={
                <>
                  <strong>{label}</strong>
                  {[...(monthly.get(m) ?? [])].map(([key, amount]) => (
                    <div key={key}>
                      {key} ·{" "}
                      {(amount / 100).toLocaleString("uk-UA", {
                        minimumFractionDigits: 2,
                      })}{" "}
                      ₴
                    </div>
                  ))}
                </>
              }
              enterTouchDelay={0}
            >
              <div className="column" tabIndex={0} aria-label={label}>
                <i
                  style={{ height: Math.max(1, (data[i] / max) * 96) + "%" }}
                />
                <small>{name}</small>
              </div>
            </Tooltip>
          );
        })}
      </div>
    </div>
  ) : (
    <p className="empty">Немає даних за період</p>
  );
}

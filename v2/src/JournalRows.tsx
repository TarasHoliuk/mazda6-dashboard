import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@mui/material";
import { PAGE, type Journal } from "./journal";
import type { Expense } from "./types";

type Row = { r: Expense; cells: (string | number | null)[] };
interface Props {
  journal: Journal | null;
  vehicle: string;
  rows: Row[];
  titleSort: number;
  tab: number;
  columns: number;
  refresh: () => void;
  children: (r: Expense, cells: Row["cells"]) => ReactNode;
}
export function JournalRows({
  journal,
  vehicle,
  rows,
  titleSort,
  tab,
  columns,
  refresh,
  children,
}: Props) {
  const [loaded, setLoaded] = useState<{ r: Expense; cells: Row["cells"] }[]>(
    [],
  );
  const [target, setTarget] = useState(PAGE);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLButtonElement>(null);
  // The parent remounts this body when the query, vehicle or row versions change.
  const source = useRef(rows);
  const pending = loaded.length < Math.min(target, rows.length);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    async function read() {
      const list = source.current;
      if (titleSort && journal && !loaded.length) {
        const names = new Map<string, Map<string, string>>();
        for (const id of new Set(list.map((x) => x.r.vehicleId ?? vehicle))) {
          names.set(
            id,
            await journal.titles(
              id,
              list
                .filter((x) => (x.r.vehicleId ?? vehicle) === id)
                .map((x) => x.r.id),
            ),
          );
        }
        const title = (x: Row) =>
          (tab === 2 && x.r.visit?.service) ||
          names.get(x.r.vehicleId ?? vehicle)?.get(x.r.id) ||
          "";
        list.sort(
          (a, b) =>
            titleSort *
            title(a).localeCompare(title(b), "uk", { numeric: true }),
        );
      }
      if (!active) return;
      const slice = list.slice(loaded.length, target);
      const records = slice.map((x) => x.r);
      if (journal) {
        await Promise.all(
          [...new Set(records.map((r) => r.vehicleId ?? vehicle))].map(
            async (id) => {
              const indices = slice.flatMap(({ r }, i) =>
                (r.vehicleId ?? vehicle) === id ? [i] : [],
              );
              const page = await journal.page(
                id,
                indices.map((i) => slice[i].r),
              );
              indices.forEach(
                (index, i) => (records[index] = { ...page[i], vehicleId: id }),
              );
            },
          ),
        );
      }
      if (!active) return;
      setLoaded((old) =>
        old.concat(
          records.map((r, i) => {
            const cells = slice[i].cells.slice();
            if (journal && tab !== 1)
              cells[1] = (tab === 2 && r.visit?.service) || r.title;
            return { r, cells };
          }),
        ),
      );
    }
    read().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, [target, retry, pending, journal, vehicle, tab, titleSort, loaded.length]);
  useEffect(() => {
    const button = sentinel.current;
    if (!button || pending || error || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setTarget(loaded.length + PAGE);
      },
      { root: button.closest(".scroll"), rootMargin: "0px 0px 250px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [loaded.length, pending, error]);
  return (
    <>
      <tbody>{loaded.map(({ r, cells }) => children(r, cells))}</tbody>
      {loaded.length < rows.length && (
        <tfoot>
          <tr>
            <td colSpan={columns}>
              {error ? (
                <div role="alert">
                  Не вдалося завантажити записи.
                  <Button
                    onClick={() => {
                      setError(false);
                      setRetry((n) => n + 1);
                    }}
                  >
                    Повторити
                  </Button>
                  <Button onClick={refresh}>Оновити журнал</Button>
                </div>
              ) : pending ? (
                <span role="status">Завантаження…</span>
              ) : (
                <Button
                  ref={sentinel}
                  onClick={() => setTarget(loaded.length + PAGE)}
                >
                  Показати ще · {loaded.length} з {rows.length}
                </Button>
              )}
            </td>
          </tr>
        </tfoot>
      )}
    </>
  );
}

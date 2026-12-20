import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@mui/material";
import { PAGE, type Journal } from "./journal";
import type { Expense } from "./types";

type Row = { r: Expense; cells: (string | number | null)[] };
interface Props {
  revision: number;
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
  revision,
  journal,
  vehicle,
  rows,
  titleSort,
  tab,
  columns,
  refresh,
  children,
}: Props) {
  const [snapshot, setSnapshot] = useState<{ revision: number; loaded: Row[] }>(
    { revision: -1, loaded: [] },
  );
  const { loaded } = snapshot;
  const body = useRef<HTMLTableSectionElement>(null);
  const anchor = useRef<{
    row: HTMLElement;
    container: HTMLElement;
    offset: number;
  } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (a?.row.isConnected)
      a.container.scrollTop +=
        a.row.getBoundingClientRect().top -
        a.container.getBoundingClientRect().top -
        a.offset;
  }, [snapshot]);
  const [target, setTarget] = useState(PAGE);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const sentinel = useRef<HTMLButtonElement>(null);
  // Filter/sort changes remount the parent. Data refreshes keep the current page depth.
  const pending =
    snapshot.revision !== revision ||
    loaded.length < Math.min(target, rows.length);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    async function read() {
      const list = rows.slice();
      if (titleSort && journal) {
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
      const slice = list.slice(0, target);
      const records = slice.map((x) => x.r);
      const key = (r: Expense) =>
        JSON.stringify([r.vehicleId ?? vehicle, r.id, r.version, r.photoCount]);
      if (journal) {
        const previous = new Map(loaded.map(({ r }) => [key(r), r]));
        await Promise.all(
          [...new Set(records.map((r) => r.vehicleId ?? vehicle))].map(
            async (id) => {
              const indices: number[] = [];
              slice.forEach(({ r }, i) => {
                if ((r.vehicleId ?? vehicle) !== id) return;
                const cached = previous.get(key(r));
                if (cached) records[i] = cached;
                else indices.push(i);
              });
              for (
                let start = 0;
                active && start < indices.length;
                start += PAGE
              ) {
                const group = indices.slice(start, start + PAGE);
                const page = await journal.page(
                  id,
                  group.map((i) => slice[i].r),
                );
                group.forEach(
                  (index, i) =>
                    (records[index] = { ...page[i], vehicleId: id }),
                );
              }
            },
          ),
        );
      }
      if (!active) return;
      const container = body.current?.closest<HTMLElement>(".scroll");
      if (container && container.scrollTop > 0 && body.current) {
        const top = container.getBoundingClientRect().top;
        const unchanged = new Set(records.map(key));
        const row = Array.from(body.current.rows).find(
          (el, i) =>
            unchanged.has(key(loaded[i].r)) &&
            el.getBoundingClientRect().top >= top,
        );
        if (row)
          anchor.current = {
            row,
            container,
            offset: row.getBoundingClientRect().top - top,
          };
      }
      setError(false);
      setSnapshot({
        revision,
        loaded: records.map((r, i) => {
          const cells = slice[i].cells.slice();
          if (journal && tab !== 1)
            cells[1] = (tab === 2 && r.visit?.service) || r.title;
          return { r, cells };
        }),
      });
    }
    read().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, [
    revision,
    target,
    retry,
    pending,
    journal,
    vehicle,
    tab,
    titleSort,
    loaded.length,
  ]);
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
      <tbody ref={body} aria-busy={pending}>
        {loaded.map(({ r, cells }) => children(r, cells))}
      </tbody>
      {(error || loaded.length < rows.length) && (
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

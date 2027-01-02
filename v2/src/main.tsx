import { useCare } from "./ServicePlan";
import { Navigation, routes } from "./Navigation";
import CarPhoto from "./CarPhoto";
import { CarForm, lastReading } from "./Cars";
import {
  Gauge,
  SquarePen,
  IdCard,
  ArrowRight,
  FileUp,
  FileDown,
} from "lucide-react";
import Assistant from "./Assistant";

import Integrations from "./Integrations";
import { finishIntegration } from "./drive";
import { Journal } from "./journal";
import { persistEvent } from "./expenses";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type Session } from "@supabase/supabase-js";
import {
  Alert,
  Button,
  Container,
  CssBaseline,
  ThemeProvider,
  createTheme,
} from "@mui/material";
import Dashboard from "./Dashboard";
import Documents from "./Documents";
import {
  Login,
  Profile,
  providers,
  type Provider,
  type AuthSettings,
} from "./Account";
import type { Expense, Vehicle } from "./types";
import Cars from "./Cars";
import { removeCover } from "./CarPhoto";
import ImportDialog from "./ImportDialog";
import { Snackbar } from "@mui/material";
import ExportDialog from "./ExportDialog";
import "./style.css";

function currentTab() {
  if (location.hash === "#profile") return -1;
  const i = routes.indexOf(location.hash);
  return i < 0 ? 4 : i;
}
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const page = new URL(window.location.href);
const code = page.searchParams.get("code");
const denied =
  page.searchParams.has("error") ||
  new URLSearchParams(page.hash.slice(1)).has("error");
const demo =
  import.meta.env.DEV &&
  page.searchParams.get("demo") === "1" &&
  !code &&
  !denied;
const client =
  !demo && url && /^sb_publishable_/.test(key || "")
    ? createClient(url, key, {
        auth: {
          flowType: "pkce",
          persistSession: true,
          storage: window.sessionStorage,
          detectSessionInUrl: false,
        },
      })
    : null;
const linkOwner = "log-link-owner";
const linkProvider = "log-link-provider";
function clearLink() {
  sessionStorage.removeItem(linkOwner);
  sessionStorage.removeItem(linkProvider);
}
function dbError(code: string) {
  if (code === "PT409" || code === "40001" || code === "23505")
    return "Запис уже змінився. Оновіть сторінку й перевірте дані.";
  if (code === "42501" || code === "PGRST301")
    return "Немає доступу. Увійдіть у профіль повторно.";
  if (code.startsWith("22") || code === "23514")
    return "Перевірте поля, дату й суми запису.";
  return "Не вдалося зберегти зміни. Перевірте з’єднання й оновіть сторінку.";
}
function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(!!client);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [settings, setSettings] = useState<AuthSettings | null>(null);
  const [tab, setTab] = useState(currentTab);
  useEffect(() => {
    const navigate = () => {
      setTab(currentTab());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  useEffect(() => {
    if (!client) return;
    const auth = client.auth;
    const sub = auth.onAuthStateChange((_event, next) => setSession(next));
    const abort = new AbortController();
    fetch(new URL("/auth/v1/settings", url), {
      headers: { apikey: key },
      signal: abort.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(setSettings)
      .catch(() => setSettings(null));
    async function init() {
      const expected = sessionStorage.getItem(linkOwner);
      const provider = sessionStorage.getItem(linkProvider);
      clearLink();
      if (code || denied) history.replaceState(null, "", page.pathname);
      if (
        (code || denied) &&
        /^drive-/.test(page.searchParams.get("state") || "")
      ) {
        location.hash = "profile";
        setTab(-1);
        const { data } = await auth.getSession();
        setSession(data.session);
        try {
          if (!data.session || !client) throw new Error();
          await finishIntegration(
            client,
            data.session.user.id,
            page.searchParams,
          );
        } catch {
          setMessage(
            denied
              ? "Google не надав доступу до диска. Спробуйте ще раз у профілі."
              : "Не вдалося підтвердити підключення Google Drive. Перевірте стан у профілі.",
          );
        }
        return;
      }
      if (expected && (code || denied)) {
        location.hash = "profile";
        setTab(-1);
      }
      if (denied) throw new Error();
      if (code) {
        const { data, error } = await auth.exchangeCodeForSession(code);
        if (error || !data.session) throw new Error();
        if (expected && expected !== data.session.user.id) {
          await auth.signOut({ scope: "local" });
          throw new Error();
        }
        setSession(data.session);
        if (
          expected &&
          !data.session.user.identities?.some((i) => i.provider === provider)
        )
          throw new Error();
      } else {
        const { data, error } = await auth.getSession();
        if (error) throw error;
        setSession(data.session);
      }
    }
    init()
      .catch(() =>
        setMessage(
          "Не вдалося підтвердити акаунт. Перевірте спосіб входу й повторіть спробу в цій вкладці.",
        ),
      )
      .finally(() => setChecking(false));
    return () => {
      sub.data.subscription.unsubscribe();
      abort.abort();
    };
  }, []);
  async function authorize(provider: Provider) {
    if (!client || busy) return;
    setBusy(true);
    setMessage("");
    clearLink();
    try {
      const credentials = {
        provider,
        options: { redirectTo: new URL("./", location.href).href },
      };
      if (session) {
        sessionStorage.setItem(linkOwner, session.user.id);
        sessionStorage.setItem(linkProvider, provider);
      }
      const { error } = session
        ? await client.auth.linkIdentity(credentials)
        : await client.auth.signInWithOAuth(credentials);
      if (error) {
        clearLink();
        setMessage(
          error.code === "manual_linking_disabled"
            ? "Прив’язка способів входу вимкнена в налаштуваннях сервера."
            : error.code === "identity_already_exists"
              ? "Цей акаунт уже належить іншому профілю."
              : `Не вдалося під’єднати ${providers[provider]}.`,
        );
      }
    } catch {
      clearLink();
      setMessage("Помилка підключення. Перевірте з’єднання.");
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (demo) {
      location.replace(page.pathname);
      return;
    }
    if (!client || busy) return;
    setBusy(true);
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      setSession(null);
      setMessage("");
      clearLink();
      history.replaceState(null, "", page.pathname);
      setTab(0);
    } catch {
      setMessage(
        "Не вдалося завершити сеанс. Перевірте з’єднання й спробуйте ще раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  const account = demo ? "local-demo" : session?.user.id;
  const authProps = { settings, busy, authorize };
  if (checking)
    return (
      <p role="status">
        {code && page.searchParams.get("state")?.startsWith("drive-")
          ? "Перевіряємо доступ до Google Drive і створюємо першу копію…"
          : "Перевіряємо сеанс…"}
      </p>
    );
  const alert = message && (
    <Alert severity="error" onClose={() => setMessage("")}>
      {message}
    </Alert>
  );
  return account ? (
    <Garage
      key={account}
      owner={account}
      name={String(
        session?.user.user_metadata?.full_name ||
          session?.user.user_metadata?.name ||
          session?.user.email?.split("@")[0] ||
          "Профіль",
      )}
      tab={tab}
      panel={
        <Profile
          sync={<Integrations client={client} owner={account} />}
          user={session?.user ?? null}
          demo={demo}
          {...authProps}
          logout={logout}
        />
      }
      alert={alert}
    />
  ) : (
    <Container maxWidth="lg" className="welcome">
      {alert}
      <Login {...authProps} configured={!!client} />
    </Container>
  );
}

function Garage({
  name,
  owner,
  tab,
  panel,
  alert,
}: {
  owner: string;
  name: string;
  tab: number;
  panel: React.ReactNode;
  alert: React.ReactNode;
}) {
  const profile = tab === -1;
  const [passport, editCar] = useState(false);
  const [quick, preset] = useState<Expense["kind"]>("expense");
  const [compact, setCompact] = useState(() => {
    try {
      return localStorage.getItem("probih.compact") === "1";
    } catch {
      return false;
    }
  });
  function toggleNav() {
    setCompact(!compact);
    try {
      localStorage.setItem("probih.compact", compact ? "0" : "1");
    } catch {
      /* Storage may be disabled. */
    }
  }

  const [cars, setCars] = useState<Vehicle[] | null>(null);
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const [add, setAdd] = useState(0);
  const [saving, setSaving] = useState(false);
  const request = useRef(0);
  const [journal] = useState(() => (client ? new Journal(client) : null));
  const [revision, bump] = useState(0);
  const lastLoad = useRef(0);
  const [importing, setImport] = useState<{
    id: string;
    locked: boolean;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [orphan, setOrphan] = useState("");
  const [exportId, setExport] = useState("");
  const exporting = cars?.find((c) => c.vehicle_id === exportId);
  const active = cars?.filter((v) => v.active !== false) ?? [];
  const chosen = active.find((v) => v.vehicle_id === selected);
  const fleet = chosen ? [chosen] : active;
  const car = fleet[0];
  async function load(afterWrite = false) {
    const seq = ++request.current;
    setError("");
    try {
      if (import.meta.env.DEV && demo) {
        const { default: sample } = await import("./demo");
        if (seq === request.current) setCars([sample]);
        return;
      }
      if (!journal) throw new Error();
      const data = await journal.cars();
      if (seq === request.current) {
        journal.clear();
        setCars(data);
        select((id) =>
          data.some((v) => v.active && v.vehicle_id === id) ? id : "",
        );
        lastLoad.current = Date.now();
        bump((n) => n + 1);
      }
    } catch {
      if (seq === request.current)
        setError(
          afterWrite
            ? "Зміни збережено, але не вдалося оновити журнал."
            : "Не вдалося завантажити журнал.",
        );
    }
  }
  useEffect(() => {
    void load();
    return () => {
      request.current++;
      journal?.clear();
    };
  }, []);
  useEffect(() => {
    if (!journal) return;
    function revalidate() {
      if (!document.hidden && !saving && Date.now() - lastLoad.current > 300000)
        void load(false);
    }
    window.addEventListener("focus", revalidate);
    return () => window.removeEventListener("focus", revalidate);
  }, [journal, selected, saving]);
  async function cleanup(id: string) {
    if (!client) return;
    try {
      await removeCover(client, owner, id);
      setOrphan("");
    } catch {
      setOrphan(id);
    }
  }
  async function importRecords(car: Vehicle, rows: Expense[]) {
    if (saving) throw new Error("Зачекайте на завершення збереження.");
    setSaving(true);
    try {
      if (import.meta.env.DEV && demo) {
        const records = rows.map((r) => ({ ...r, version: 1 }));
        setCars(
          (prev) =>
            prev?.map((v) =>
              v.vehicle_id !== car.vehicle_id
                ? v
                : {
                    ...v,
                    ledger: {
                      ...v.ledger,
                      items: [...v.ledger.items, ...records],
                      services: [
                        ...v.ledger.services,
                        ...records.flatMap((r) => (r.visit ? [r.visit] : [])),
                      ],
                    },
                  },
            ) ?? null,
        );
        bump((n) => n + 1);
      } else {
        if (!client) throw new Error("Сеанс завершено.");
        const { error } = await client.rpc("import_events", {
          p_vehicle: car.vehicle_id,
          p_count: car.ledger.items.length,
          p_rows: rows.map((r) =>
            r.kind === "mileage"
              ? {
                  id: r.id,
                  kind: r.kind,
                  date: r.date,
                  odometer_km: r.odometer_km,
                }
              : r,
          ),
        });
        if (error)
          throw new Error(
            error.code === "PT409"
              ? "Журнал змінився. Оновіть сторінку перед повторним імпортом."
              : "Не вдалося підтвердити імпорт. Оновіть журнал перед повторною спробою.",
          );
        await load(true);
      }
      setMessage(
        "Імпортовано записів — " + rows.length + " · " + car.vehicle_name,
      );
    } finally {
      setSaving(false);
    }
  }
  async function removeVehicle(vehicle: Vehicle) {
    if (saving) throw new Error("Дочекайтеся збереження змін.");
    setSaving(true);
    try {
      if (!(import.meta.env.DEV && demo)) {
        if (!client) throw new Error("Сеанс завершено.");
        const { error } = await client.rpc("delete_vehicle", {
          p_id: vehicle.vehicle_id,
          p_revision: vehicle.revision,
          p_count: vehicle.ledger.items.length,
        });
        if (error) throw error;
      }
      request.current++;
      journal?.clear();
      setCars(
        (prev) =>
          prev?.filter((c) => c.vehicle_id !== vehicle.vehicle_id) ?? null,
      );
      select((id) => (id === vehicle.vehicle_id ? "" : id));
      bump((n) => n + 1);
      if (journal) {
        await cleanup(vehicle.vehicle_id);
        await load(true);
      }
    } finally {
      setSaving(false);
    }
  }
  async function saveVehicle(
    next: Vehicle,
    initial?: { date: string; km: number },
  ) {
    if (saving) throw new Error("Дочекайтеся збереження");
    setSaving(true);
    try {
      if (import.meta.env.DEV && demo) {
        const id = next.vehicle_id || crypto.randomUUID();
        const items: Expense[] = initial
          ? [
              {
                id: crypto.randomUUID(),
                date: initial.date,
                kind: "mileage",
                odometer_km: initial.km,
                paid: null,
                status: "Підтверджено",
                version: 1,
                title: "Пробіг",
                category: "",
                source: "",
                note: "",
                comments: [],
                parts: [],
                tags: [],
                liters: null,
                station: "",
              },
            ]
          : next.ledger.items;
        setCars((prev) => [
          ...(prev ?? []).filter((v) => v.vehicle_id !== id),
          { ...next, vehicle_id: id, ledger: { ...next.ledger, items } },
        ]);
        bump((n) => n + 1);
      } else {
        if (!client) throw new Error("Сеанс завершено.");
        const { make, model, year, vin, plate, tank_l, active, vehicle_name } =
          next;
        const { error } = await client.rpc("save_vehicle", {
          p_id: next.vehicle_id || null,
          p_revision: next.revision ?? 0,
          p_car: {
            engine: next.engine,
            transmission: next.transmission,
            variant: next.variant,
            make,
            model,
            year,
            vin,
            plate,
            tank_l,
            active: active !== false,
            vehicle_name,
          },
          p_initial: initial ?? null,
        });
        if (error) throw error;
        await load(true);
      }
      select("");
    } finally {
      setSaving(false);
    }
  }
  async function mutate(event: Expense, remove = false) {
    const car = active.find((v) => v.vehicle_id === event.vehicleId);
    const { vehicleId, ...entry } = event;
    if (!car || saving)
      throw new Error("Зачекайте на завершення попередньої дії.");
    setSaving(true);
    try {
      if (import.meta.env.DEV && demo) {
        const items = car.ledger.items.filter((x) => x.id !== event.id);
        const services = car.ledger.services.filter(
          (x) => x.expense_id !== event.id,
        );
        if (!remove) {
          const { visit, ...item } = entry;
          items.push({ ...item, version: event.version + 1 });
          if (visit) services.push({ ...visit, comments: event.comments });
        }
        setCars(
          (prev) =>
            prev?.map((v) =>
              v.vehicle_id === vehicleId
                ? { ...v, ledger: { ...v.ledger, items, services } }
                : v,
            ) ?? null,
        );
        bump((n) => n + 1);
        return;
      }
      if (!client) throw new Error("Сеанс завершено.");
      const { error } = await persistEvent(
        client,
        car.vehicle_id,
        entry,
        remove,
      );
      if (error) throw new Error(dbError(error.code || ""));
      await load(true);
    } finally {
      setSaving(false);
    }
  }
  const care = useCare(
    cars,
    demo ? null : journal,
    async (vehicle, data, ref, create) => {
      if (saving) throw Error("Дочекайтеся попереднього збереження.");
      if (import.meta.env.DEV && demo) {
        if (create && ref)
          await mutate({ ...ref, vehicleId: vehicle.vehicle_id });
        setCars(
          (old) =>
            old?.map((c) =>
              c.vehicle_id === vehicle.vehicle_id
                ? {
                    ...c,
                    care: data,
                    care_revision: (c.care_revision ?? 0) + 1,
                  }
                : c,
            ) ?? null,
        );
        return;
      }
      if (!client) throw Error("Сеанс завершено.");
      setSaving(true);
      try {
        const { error } = await client.rpc("save_care", {
          p_vehicle: vehicle.vehicle_id,
          p_revision: vehicle.care_revision ?? 0,
          p_data: data,
          p_ref: ref?.id ?? null,
          p_version: create ? 1 : (ref?.version ?? null),
          p_event: create ? ref : null,
        });
        if (error) {
          if (error.code === "PT409") await load();
          throw Error(
            error.code === "PT409"
              ? "План або візит змінився. Відкрийте його повторно."
              : "Не вдалося зберегти план. Перевірте дані та зв’язок.",
          );
        }
        await load(true);
      } finally {
        setSaving(false);
      }
    },
    mutate,
  );
  const one = fleet.length === 1;
  const canChat = !!client && !!journal && !demo;
  const last = one ? lastReading(car) : undefined;
  const start = (kind: Expense["kind"] = "expense") => {
    preset(kind);
    setAdd((n) => n + 1);
  };
  const cover = (mini = false) =>
    one ? (
      <CarPhoto
        mini={mini}
        client={demo ? null : client}
        owner={owner}
        car={car}
      />
    ) : null;
  return (
    <div className={"workspace" + (compact ? " compressed" : "")}>
      {care.dialog}
      <Navigation
        bell={active.length ? care.bell : null}
        name={name}
        tab={tab}
        active={active}
        selected={one ? car : undefined}
        choose={(id) => {
          select(id);
          if (profile || tab === 3) location.hash = "#overview";
        }}
        compact={compact}
        toggle={toggleNav}
        chat={canChat}
        thumbnail={cover(true)}
        add={car && !error && !saving ? () => start() : undefined}
      />
      <div className="content">
        {alert}
        {profile && panel}
        {orphan && (
          <Alert
            severity="warning"
            action={<Button onClick={() => cleanup(orphan)}>Повторити</Button>}
          >
            Авто видалено. Не вдалося видалити його фото.
          </Alert>
        )}
        <Snackbar
          message={message}
          open={!!message}
          autoHideDuration={4500}
          onClose={() => setMessage("")}
        />
        {importing && cars && (
          <ImportDialog
            cars={cars}
            selected={importing.id}
            locked={importing.locked}
            journal={journal}
            save={importRecords}
            close={() => setImport(null)}
          />
        )}
        {profile && (!car || error) ? null : error ? (
          <Alert
            severity="error"
            action={<Button onClick={() => load()}>Повторити</Button>}
          >
            {error}
          </Alert>
        ) : !cars ? (
          <p role="status">Завантаження журналу…</p>
        ) : (
          <>
            {(tab === 3 || (!profile && !car)) && (
              <Cars
                summary={(v) => care.card(v)}
                cars={cars}
                save={saveVehicle}
                client={client}
                owner={owner}
                onImport={(v) => setImport({ id: v.vehicle_id, locked: true })}
                remove={removeVehicle}
                onExport={(c) => setExport(c.vehicle_id)}
              />
            )}
            {exporting && (
              <ExportDialog
                car={exporting}
                journal={journal}
                close={() => setExport("")}
              />
            )}
            {tab === 4 && one && (
              <section className="hero surface">
                {cover()}
                <div className="identity">
                  <div className="inline">
                    <h2>{car.vehicle_name}</h2>
                    {car.plate && <b className="plate">{car.plate}</b>}
                  </div>
                  <p>
                    {[
                      car.year,
                      car.engine,
                      car.transmission,
                      car.variant,
                      car.tank_l && "Бак " + car.tank_l + " л",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <button
                    className="outline"
                    aria-label="Паспорт авто"
                    onClick={() => editCar(true)}
                  >
                    <IdCard />
                    <span>Паспорт авто</span>
                  </button>
                </div>
                <div className="odometer">
                  <small>
                    <Gauge /> Поточний пробіг
                  </small>
                  <strong>
                    {last ? (
                      <>
                        {last.km.toLocaleString("uk-UA")} <em>км</em>
                      </>
                    ) : (
                      "—"
                    )}
                  </strong>
                  <small>
                    {last
                      ? "Оновлено " + last.date.split("-").reverse().join(".")
                      : "Немає показників"}
                  </small>
                  <button className="plain" onClick={() => start("mileage")}>
                    <SquarePen />
                    Оновити пробіг
                  </button>
                </div>
              </section>
            )}
            {one && (tab === 4 || tab === 2) && care.card(car, true)}
            {passport && one && (
              <CarForm
                car={car}
                save={saveVehicle}
                close={() => editCar(false)}
              />
            )}
            {canChat && one && client && journal && (
              <Assistant
                owner={owner}
                active={tab === 5}
                key={owner + ":" + car.vehicle_id}
                reload={() => load(true)}
                client={client}
                journal={journal}
                car={car}
                save={(e) => mutate(e)}
                saveBatch={(rows) => importRecords(car, rows)}
              />
            )}
            {tab === 5 && car && !canChat && (
              <section className="surface">Чат доступний після входу.</section>
            )}
            {tab === 8 && one && (
              <Documents
                key={car.vehicle_id}
                car={car}
                client={client}
                journal={journal}
                revision={revision}
                refresh={() => void load()}
                save={(entry) =>
                  mutate({ ...entry, vehicleId: car.vehicle_id })
                }
                saved={() => setMessage("Зміни збережено")}
              />
            )}
            {((tab === 5 && canChat) || tab === 8) && car && !one && (
              <section className="surface">
                <h2>
                  {tab === 8
                    ? "Виберіть авто для перегляду документів"
                    : "Виберіть авто для чату"}
                </h2>
                {active.map((c) => (
                  <Button
                    key={c.vehicle_id}
                    onClick={() => select(c.vehicle_id)}
                  >
                    {c.vehicle_name} {c.plate}
                  </Button>
                ))}
              </section>
            )}
            {tab === 6 && car && (
              <section className="surface exchange">
                <h2>Дані журналу</h2>
                <p>
                  Переносьте записи у CSV або JSON. Для звірки виписки з чеками
                  скористайтеся чатом із журналом.
                </p>
                <button
                  className="vlink"
                  onClick={() =>
                    setImport({ id: car.vehicle_id, locked: false })
                  }
                >
                  <FileUp />
                  Імпортувати записи <ArrowRight />
                </button>
                {fleet.map((c) => (
                  <button
                    key={c.vehicle_id}
                    className="vlink"
                    onClick={() => setExport(c.vehicle_id)}
                  >
                    <FileDown />
                    Експортувати · {c.vehicle_name} {c.plate}
                    <ArrowRight />
                  </button>
                ))}
              </section>
            )}
            {car && (
              <div hidden={tab === 3 || tab > 4 || profile}>
                <Dashboard
                  key={JSON.stringify(fleet.map((c) => c.vehicle_id))}
                  fleet={fleet}
                  tab={tab === 4 ? 0 : tab >= 0 && tab <= 2 ? tab : -1}
                  overview={tab === 4}
                  quick={quick}
                  start={start}
                  journal={journal}
                  revision={revision}
                  refresh={() => void load()}
                  addRequest={add}
                  onWrite={(event) => mutate(event)}
                  onDelete={(event) => mutate(event, true)}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const theme = createTheme({
  components: {
    MuiTooltip: {
      defaultProps: {
        arrow: true,
        disableInteractive: true,
        enterDelay: 90,
        enterNextDelay: 25,
        leaveDelay: 30,
      },
      styleOverrides: {
        tooltip: {
          backgroundColor: "#172745",
          padding: "7px 11px",
          borderRadius: 9,
          fontSize: 13,
          fontWeight: 600,
          boxShadow: "0 5px 16px #10214030",
        },
        arrow: { color: "#172745" },
      },
    },
  },
  palette: {
    text: { primary: "#131d32", secondary: "#606d83" },
    primary: { main: "#304ffe" },
    secondary: { main: "#3854ac" },
    background: { default: "#f5f7fb", paper: "#ffffff" },
  },
  shape: { borderRadius: 9 },
  typography: {
    fontFamily: '"Inter Variable", system-ui, sans-serif',
    button: { textTransform: "none", fontWeight: 700 },
  },
});
createRoot(document.getElementById("root")!).render(
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <App />
  </ThemeProvider>,
);

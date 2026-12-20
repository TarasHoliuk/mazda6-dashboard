import Assistant from "./Assistant";
import AIInbox from "./AIInbox";
import Integrations, { finishIntegration } from "./Integrations";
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
  IconButton,
  Tab,
  type TabProps,
  Tooltip,
  Tabs,
  useMediaQuery,
  ThemeProvider,
  createTheme,
} from "@mui/material";
import Dashboard from "./Dashboard";
import {
  Login,
  Profile,
  providers,
  type Provider,
  type AuthSettings,
} from "./Account";
import type { Expense, Vehicle } from "./types";
import Cars, { ImportButton } from "./Cars";
import { removeCover } from "./CarPhoto";
import ImportDialog from "./ImportDialog";
import { Snackbar } from "@mui/material";
import ExportDialog from "./ExportDialog";
import "./style.css";

const sections = ["Витрати", "Пальне", "ТО", "Мої авто"];
const routes = ["#expenses", "#fuel", "#service", "#cars"];
function currentTab() {
  return location.hash === "#profile"
    ? -1
    : Math.max(0, routes.indexOf(location.hash));
}
function openTab(index: number) {
  location.hash = routes[index];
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
            "Сервіс не під’єднано. Перевірте дозвіл і повторіть спробу у профілі.",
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
  if (checking) return <p role="status">Перевіряємо сеанс…</p>;
  const alert = message && (
    <Alert severity="error" onClose={() => setMessage("")}>
      {message}
    </Alert>
  );
  return account ? (
    <Garage
      key={account}
      owner={account}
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
      <header>
        <Brand />
      </header>
      {alert}
      <Login {...authProps} configured={!!client} />
    </Container>
  );
}

function NavigationTab({ showTip, ...props }: TabProps & { showTip: boolean }) {
  return (
    <Tooltip title={showTip ? props["aria-label"] : ""} placement="right">
      <Tab {...props} />
    </Tooltip>
  );
}
function Brand() {
  return (
    <a className="brand" href="#expenses" aria-label="Відмітка — Витрати">
      <span className="mark" aria-hidden="true" />
      <h1>Відмітка</h1>
    </a>
  );
}
function Garage({
  owner,
  tab,
  panel,
  alert,
}: {
  owner: string;
  tab: number;
  panel: React.ReactNode;
  alert: React.ReactNode;
}) {
  const profile = tab === -1;
  const desktop = useMediaQuery("(min-width:1120px)");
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
  const toggleLabel = compact ? "Розгорнути панель" : "Згорнути панель";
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
  return (
    <Container
      maxWidth="lg"
      className={compact && desktop ? "garage compact" : "garage"}
    >
      <header>
        <Brand />

        {desktop && (
          <Tooltip title={toggleLabel} placement="right">
            <IconButton
              className="toggle-nav"
              aria-label={toggleLabel}
              aria-expanded={!compact}
              aria-controls="journal-nav"
              onClick={toggleNav}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  d="M3 6h18M3 12h18M3 18h18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </IconButton>
          </Tooltip>
        )}
        <nav id="journal-nav" className="journal-nav" aria-label="Навігація">
          <Tabs
            value={profile ? false : tab}
            onChange={(_, index) => openTab(index)}
            orientation={desktop ? "vertical" : "horizontal"}
            aria-label="Розділи журналу"
          >
            {sections.map((label) => (
              <NavigationTab
                showTip={desktop && compact}
                key={label}
                label={<span>{label}</span>}
                aria-label={label}
              />
            ))}
          </Tabs>
        </nav>
        <div className="actions">
          {client &&
            journal &&
            !demo &&
            !profile &&
            !error &&
            fleet.length === 1 && (
              <Assistant
                key={"chat-" + car.vehicle_id}
                client={client}
                journal={journal}
                car={car}
                save={(e) => mutate(e)}
              />
            )}
          {client && !demo && !profile && !error && fleet.length === 1 && (
            <AIInbox
              key={fleet[0].vehicle_id}
              car={fleet[0]}
              client={client}
              reload={() => load(true)}
            />
          )}
          {!!cars?.length && !error && (
            <ImportButton
              onClick={() =>
                setImport({
                  id: car?.vehicle_id ?? cars[0].vehicle_id,
                  locked: false,
                })
              }
            />
          )}
          {car && !error && (
            <Tooltip title="Додати запис">
              <IconButton
                aria-label="Додати запис"
                className="add-event"
                onClick={() => {
                  if (profile || tab === 3) openTab(0);
                  setAdd((n) => n + 1);
                }}
                disabled={saving}
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 4v16M4 12h16" />
                </svg>
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Профіль" placement={desktop ? "right" : "bottom"}>
            <Button
              className="profile"
              href="#profile"
              aria-label="Профіль"
              aria-current={profile ? "page" : undefined}
              disabled={saving}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21v-1a8 6 0 0 1 16 0v1" />
              </svg>
              <span>Профіль</span>
            </Button>
          </Tooltip>
        </div>
        <div className="fleet-links" aria-label="Активні авто">
          {active.length > 1 && (
            <button aria-pressed={!chosen} onClick={() => select("")}>
              Усі авто
            </button>
          )}
          {active.map((v) => (
            <button
              key={v.vehicle_id}
              aria-label={v.vehicle_name + (v.plate ? " " + v.plate : "")}
              aria-pressed={fleet.length === 1 && fleet[0] === v}
              onClick={() => {
                select(v.vehicle_id);
                if (profile || tab === 3) openTab(0);
              }}
            >
              {v.vehicle_name}
              {active.filter((o) => o.vehicle_name === v.vehicle_name).length >
              1
                ? " · " + (v.plate || v.vehicle_id.slice(0, 6))
                : ""}
            </button>
          ))}
          {cars && !active.length && <a href="#cars">Немає активних авто</a>}
        </div>
      </header>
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
          {car && (
            <div hidden={tab === 3 || profile}>
              <Dashboard
                key={JSON.stringify(fleet.map((c) => c.vehicle_id))}
                fleet={fleet}
                tab={tab === 3 ? -1 : tab}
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
    </Container>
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
    primary: { main: "#264dcc" },
    secondary: { main: "#3854ac" },
    background: { default: "#f5f7fb", paper: "#ffffff" },
  },
  shape: { borderRadius: 9 },
  typography: {
    fontFamily: '"Manrope Variable", system-ui, sans-serif',
    button: { textTransform: "none", fontWeight: 700 },
  },
});
createRoot(document.getElementById("root")!).render(
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <App />
  </ThemeProvider>,
);

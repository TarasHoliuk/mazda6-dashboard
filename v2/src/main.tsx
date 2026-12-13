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
  Onboarding,
  providers,
  type Provider,
  type AuthSettings,
  type VehicleInput,
} from "./Account";
import type { Expense, Vehicle } from "./types";
import "./style.css";

const sections = ["Витрати", "Пальне", "ТО"];
const routes = ["#expenses", "#fuel", "#service"];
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
      tab={tab}
      panel={
        <Profile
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
    <Tooltip title="Витрати" placement="right">
      <a className="brand" href="#expenses" aria-label="Пробіг — Витрати">
        <span className="mark" aria-hidden="true" />
        <h1>Пробіг</h1>
      </a>
    </Tooltip>
  );
}
function Garage({
  tab,
  panel,
  alert,
}: {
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
  const car = cars?.find((v) => v.vehicle_id === selected) ?? cars?.[0];
  useEffect(() => {
    setAdd(0);
  }, [car?.vehicle_id]);
  async function load(afterWrite = false, vehicle = selected) {
    const seq = ++request.current;
    setError("");
    try {
      if (import.meta.env.DEV && demo) {
        const { default: sample } = await import("./demo");
        if (seq === request.current) setCars([sample]);
        return;
      }
      if (!journal) throw new Error();
      const data = await journal.cars(vehicle);
      if (seq === request.current) {
        journal.clear();
        setCars(data);
        select(vehicle);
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
        void load(false, selected);
    }
    window.addEventListener("focus", revalidate);
    return () => window.removeEventListener("focus", revalidate);
  }, [journal, selected, saving]);
  async function create(args: VehicleInput) {
    if (!client) throw new Error();
    const { data, error } = await client.rpc("create_vehicle", args);
    if (error) throw error;
    await load(true, data);
  }
  async function mutate(event: Expense, remove = false) {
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
          const { visit, ...item } = event;
          items.push({ ...item, version: event.version + 1 });
          if (visit) services.push({ ...visit, comments: event.comments });
        }
        setCars([{ ...car, ledger: { ...car.ledger, items, services } }]);
        return;
      }
      if (!client) throw new Error("Сеанс завершено.");
      const { error } = await persistEvent(
        client,
        car.vehicle_id,
        event,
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
                width="16"
                height="16"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path
                  d={compact ? "M6 3l5 5-5 5" : "M10 3L5 8l5 5"}
                  stroke="currentColor"
                  strokeWidth="2"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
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
          {!profile && car && !error && (
            <Button
              variant="contained"
              className="add-event"
              onClick={() => setAdd((n) => n + 1)}
              disabled={saving}
            >
              Додати запис
            </Button>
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
      </header>
      {alert}
      {profile && panel}
      {profile && (!car || error) ? null : error ? (
        <Alert
          severity="error"
          action={<Button onClick={() => load()}>Повторити</Button>}
        >
          {error}
        </Alert>
      ) : !cars ? (
        <p role="status">Завантаження журналу…</p>
      ) : !car ? (
        <Onboarding create={create} />
      ) : (
        <>
          {!profile && cars.length > 1 && (
            <label>
              Автомобіль{" "}
              <select
                disabled={saving}
                value={car.vehicle_id}
                onChange={(e) => void load(false, e.target.value)}
              >
                {cars.map((c) => (
                  <option key={c.vehicle_id} value={c.vehicle_id}>
                    {c.vehicle_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Dashboard
            key={car.vehicle_id}
            car={car}
            tab={tab}
            setTab={openTab}
            journal={journal}
            revision={revision}
            refresh={() => void load()}
            addRequest={add}
            onWrite={(event) => mutate(event)}
            onDelete={(event) => mutate(event, true)}
          />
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

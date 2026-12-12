import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient, type Session } from "@supabase/supabase-js";
import {
  Alert,
  Button,
  Container,
  CssBaseline,
  Paper,
  Stack,
  ThemeProvider,
  Typography,
  createTheme,
} from "@mui/material";
import Dashboard from "./Dashboard";
import type { Vehicle } from "./types";
import "./style.css";

const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const client =
  url && /^sb_publishable_/.test(key || "")
    ? createClient(url, key, {
        auth: {
          flowType: "pkce",
          persistSession: true,
          storage: window.sessionStorage,
          detectSessionInUrl: false,
        },
      })
    : null;
function App() {
  const [session, setSession] = useState<Session | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [cars, setCars] = useState<Vehicle[] | null>(null),
    [selected, setSelected] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const sub = client?.auth.onAuthStateChange((_event, next) =>
      setSession(next),
    );
    return () => sub?.data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    const callback = new URL(window.location.href);
    const code = callback.searchParams.get("code");
    const denied = callback.searchParams.has("error") || new URLSearchParams(callback.hash.slice(1)).has("error");
    if (!code && !denied) return;
    window.history.replaceState(null, "", callback.pathname);
    if (!client || denied || !code) {
      setError("GitHub не підтвердив вхід. Спробуйте ще раз.");
      return;
    }
    setBusy(true);
    client.auth.exchangeCodeForSession(code).then(({ error }) => {
      if (error) setError("Не вдалося завершити вхід. Почніть вхід знову в цій вкладці.");
    }).catch(() => setError("Не вдалося зв’язатися із сервером входу."))
      .finally(() => setBusy(false));
  }, []);
  const user = session?.user.id;
  useEffect(() => {
    let active = true;
    setCars(null);
    if (user) setError("");
    setSelected("");
    if (user && client)
      client
        .from("auto_ledgers")
        .select("vehicle_id,vehicle_name,ledger")
        .order("vehicle_name")
        .then(({ data, error }) => {
          if (!active) return;
          if (error) {
            setError("Не вдалося завантажити автомобілі.");
            return;
          }
          const rows = (data || []) as Vehicle[];
          setCars(rows);
          setSelected(rows[0]?.vehicle_id || "");
        });
    return () => {
      active = false;
    };
  }, [user, retry]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!client || busy) return;
    setBusy(true);
    setError("");
    try {
      const {error} = await client.auth.signInWithOAuth({
        provider: "github",
        options: {redirectTo: new URL("./", window.location.href).href},
      });
      if (error) throw error;
    } catch {
      setError("Не вдалося розпочати вхід через GitHub.");
    } finally {
      setBusy(false);
    }
  }
  const car = cars?.find((c) => c.vehicle_id === selected);
  return (
    <Container maxWidth="lg" className={user ? "garage" : "welcome"}>
      <header>
        <div>
          <span className="mark" aria-hidden="true" />
          <h1>Автостатистика</h1>
        </div>
        {user && (
          <Button
            onClick={async () => {
              await client?.auth.signOut({ scope: "local" });
              setSession(null);
              setCars(null);
              setError("");
            }}
          >
            Вийти
          </Button>
        )}
      </header>
      {!user ? (
        <Paper component="form" onSubmit={submit} className="login">
          <div className="dial" aria-hidden="true"><i/></div><Stack spacing={3}>
            <Typography component="h2" variant="h3">Бортовий журнал</Typography><p>Витрати, заправки й обслуговування вашого авто.</p>
            {!client ? (
              <Alert severity="info">Очікуємо підключення бази даних.</Alert>
            ) : (
              <Button variant="contained" disabled={busy} type="submit">
                Увійти через GitHub
              </Button>
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </Paper>
      ) : error ? (
        <Alert
          severity="error"
          action={
            <Button onClick={() => setRetry(retry + 1)}>Повторити</Button>
          }
        >
          {error}
        </Alert>
      ) : car ? (
        <>
          {cars && cars.length > 1 && (
            <label>
              Автомобіль{" "}
              <select
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {cars.map((c) => (
                  <option key={c.vehicle_id} value={c.vehicle_id}>
                    {c.vehicle_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Dashboard key={car.vehicle_id} car={car} />
        </>
      ) : (
        <p>{cars ? "Журнал поки порожній." : "Завантаження журналу…"}</p>
      )}
    </Container>
  );
}
const theme = createTheme({
  palette: {
    primary: { main: "#bd381f" },
    secondary: { main: "#16675e" },
    background: { default: "#f3f5f7", paper: "#ffffff" },
  },
  shape: { borderRadius: 16 },
  typography: { fontFamily: "Inter, system-ui, sans-serif" },
});
createRoot(document.getElementById("root")!).render(
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <App />
  </ThemeProvider>,
);

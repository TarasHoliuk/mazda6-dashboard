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
  TextField,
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
        auth: { persistSession: false, detectSessionInUrl: false },
      })
    : null;
function App() {
  const [session, setSession] = useState<Session | null>(null),
    [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [sent, setSent] = useState(false),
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
  const user = session?.user.id;
  useEffect(() => {
    let active = true;
    setCars(null);
    setError("");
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
      const result = sent
        ? await client.auth.verifyOtp({
            email: email.trim(),
            token: code.trim(),
            type: "email",
          })
        : await client.auth.signInWithOtp({
            email: email.trim(),
            options: { shouldCreateUser: false },
          });
      if (result.error) throw result.error;
      setSent(true);
      setCode("");
    } catch {
      setError(
        sent
          ? "Код недійсний або прострочений."
          : "Не вдалося надіслати код. Перевірте адресу та спробуйте ще раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  const car = cars?.find((c) => c.vehicle_id === selected);
  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <header>
        <div>
          <small>БОРТОВИЙ ЖУРНАЛ</small>
          <h1>Автостатистика</h1>
        </div>
        {user && (
          <Button
            onClick={async () => {
              await client?.auth.signOut({ scope: "local" });
              setSession(null);
              setCars(null);
              setSent(false);
              setCode("");
            }}
          >
            Вийти
          </Button>
        )}
      </header>
      {!user ? (
        <Paper component="form" onSubmit={submit} className="login">
          <Stack spacing={2}>
            <Typography variant="h5">Вхід до журналу</Typography>
            {!client ? (
              <Alert severity="info">Очікуємо підключення бази даних.</Alert>
            ) : (
              <>
                <TextField
                  required
                  type="email"
                  label="Електронна пошта"
                  value={email}
                  disabled={sent}
                  onChange={(e) => setEmail(e.target.value)}
                />
                {sent && (
                  <TextField
                    required
                    label="Код із листа"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                )}
                <Button variant="contained" disabled={busy} type="submit">
                  {sent ? "Увійти" : "Отримати код"}
                </Button>
                {sent && (
                  <Button
                    onClick={() => {
                      setSent(false);
                      setCode("");
                    }}
                  >
                    Запросити новий код
                  </Button>
                )}
              </>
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
    primary: { main: "#9c422e" },
    secondary: { main: "#44686b" },
    background: { default: "#f3f2ed", paper: "#fffefa" },
  },
  shape: { borderRadius: 12 },
  typography: { fontFamily: "Inter, system-ui, sans-serif" },
});
createRoot(document.getElementById("root")!).render(
  <ThemeProvider theme={theme}>
    <CssBaseline />
    <App />
  </ThemeProvider>,
);

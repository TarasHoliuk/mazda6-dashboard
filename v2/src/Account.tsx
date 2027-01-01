import { CodeXml, UserRound } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Button,
  Chip,
  Divider,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { User } from "@supabase/supabase-js";

export const providers = { github: "GitHub", google: "Google" } as const;
export type Provider = keyof typeof providers;
export type AuthSettings = {
  external?: Partial<Record<Provider, boolean>>;
  disable_signup?: boolean;
  manual_linking_enabled?: boolean;
};

type AuthProps = {
  busy: boolean;
  settings: AuthSettings | null;
  authorize: (provider: Provider) => void;
};

function available(settings: AuthSettings | null) {
  return (Object.keys(providers) as Provider[]).filter(
    (p) => settings?.external?.[p] ?? p === "github",
  );
}

export function Login({
  busy,
  settings,
  authorize,
  configured,
}: AuthProps & { configured: boolean }) {
  const enabled = available(settings);
  return (
    <Paper className="login">
      <img className="login-logo" src="./brand/logo.svg" alt="Відмітка" />
      <Stack spacing={2.5}>
        <Typography component="h2" variant="h3">
          Увійдіть у бортовий журнал
        </Typography>
        <p>Витрати, заправки й обслуговування вашого авто.</p>
        {!configured || !enabled.length ? (
          <Alert severity="info">Вхід тимчасово недоступний.</Alert>
        ) : (
          <>
            {enabled.map((provider, i) => (
              <Button
                key={provider}
                startIcon={provider === "github" ? <CodeXml /> : <UserRound />}
                variant={i ? "outlined" : "contained"}
                disabled={busy}
                onClick={() => authorize(provider)}
              >
                Увійти через {providers[provider]}
              </Button>
            ))}
            {settings?.disable_signup === false && (
              <small>
                Під час першого входу буде створено ваш особистий профіль.
                {" "}<a href="./privacy.html">Політика конфіденційності</a>
              </small>
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}

export function Profile({
  sync,
  user,
  settings,
  authorize,
  busy,
  logout,
  demo,
}: AuthProps & {
  sync: React.ReactNode;
  user: User | null;
  logout: () => void;
  demo: boolean;
}) {
  const linked = new Set(
    user?.identities?.map((i) => i.provider) ??
      user?.app_metadata?.providers ??
      [],
  );
  const enabled = available(settings);
  return (
    <Paper className="card account-page" component="main">
      <Stack spacing={3}>
        <Typography component="h2" variant="h4" fontWeight={700}>
          Профіль
        </Typography>
        {demo ? (
          <Alert severity="info">
            Демонстраційний журнал. Дані зберігаються лише до перезавантаження
            сторінки.
          </Alert>
        ) : (
          <>
            <Typography sx={{ overflowWrap: "anywhere" }}>
              {user?.email || "Особистий профіль"}
            </Typography>
            <Divider />
            <Stack spacing={1}>
              <Typography component="h3" variant="h6">
                Способи входу
              </Typography>
              <Typography color="text.secondary">
                Під’єднайте інший акаунт, щоб відкривати той самий журнал обома
                способами.
              </Typography>
            </Stack>
            {(Object.keys(providers) as Provider[]).map((p) => (
              <Stack
                direction="row"
                key={p}
                alignItems="center"
                justifyContent="space-between"
                spacing={1}
              >
                <strong>{providers[p]}</strong>
                {linked.has(p) ? (
                  <Chip color="success" variant="outlined" label="Під’єднано" />
                ) : enabled.includes(p) &&
                  settings?.manual_linking_enabled !== false ? (
                  <Button
                    onClick={() => authorize(p)}
                    disabled={busy}
                    variant="outlined"
                  >
                    Під’єднати {providers[p]}
                  </Button>
                ) : (
                  <Typography color="text.secondary" variant="body2">
                    {!settings ? "Немає зв’язку" : "Поки недоступно"}
                  </Typography>
                )}
              </Stack>
            ))}
            <Divider />
          </>
        )}
        {sync}
        <Divider />
        <Button onClick={logout} variant="outlined" disabled={busy}>
          {demo ? "Вийти з деморежиму" : "Вийти"}
        </Button>
      </Stack>
    </Paper>
  );
}

export type VehicleInput = {
  p_name: string;
  p_km: number | null;
  p_tank: number | null;
};

export function Onboarding({
  create,
}: {
  create: (fields: VehicleInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [km, setKm] = useState("");
  const [tank, setTank] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const number = (s: string) =>
    s.trim() ? Number(s.trim().replace(",", ".")) : null;
  const valid = (s: string, limit: number, zero: boolean) => {
    if (!s.trim()) return true;
    const n = number(s);
    return (
      /^\d+([.,]\d{1,3})?$/.test(s.trim()) &&
      n !== null &&
      n <= limit &&
      (zero || n > 0)
    );
  };
  const errors = {
    name: !name.trim() || name.trim().length > 100,
    km: !valid(km, 999999999, true),
    tank: !valid(tank, 10000, false),
  };
  const props = (f: keyof typeof errors) => ({
    error: touched[f] && errors[f],
    onBlur: () => setTouched((prev) => ({ ...prev, [f]: true })),
    disabled: saving,
  });
  return (
    <Paper className="card account-page" component="main">
      <Stack
        spacing={2.5}
        component="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched({ name: true, km: true, tank: true });
          if (saving || Object.values(errors).some(Boolean)) return;
          setSaving(true);
          setError("");
          try {
            await create({
              p_name: name.trim(),
              p_km: number(km),
              p_tank: number(tank),
            });
          } catch {
            setError(
              "Не вдалося створити журнал. Перевірте з’єднання й оновіть сторінку.",
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <Typography component="h2" variant="h4" fontWeight={700}>
          Ваше перше авто
        </Typography>
        <Typography color="text.secondary">
          Вкажіть назву автомобіля, щоб почати власний журнал. Решта полів
          необов’язкові.
        </Typography>
        <TextField
          {...props("name")}
          label="Назва автомобіля"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          helperText={
            touched.name && errors.name
              ? "Вкажіть назву до 100 символів."
              : undefined
          }
        />
        <TextField
          {...props("km")}
          label="Відстань за період володіння, км"
          value={km}
          onChange={(e) => setKm(e.target.value)}
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          helperText={
            touched.km && errors.km
              ? "Вкажіть число від 0 до 999 999 999 з точністю до трьох знаків."
              : "Для розрахунку середньої витрати пального."
          }
        />
        <TextField
          {...props("tank")}
          label="Об’єм бака, л"
          value={tank}
          onChange={(e) => setTank(e.target.value)}
          slotProps={{ htmlInput: { inputMode: "decimal" } }}
          helperText={
            touched.tank && errors.tank
              ? "Вкажіть додатне число до 10 000 з точністю до трьох знаків."
              : undefined
          }
        />
        {error && <Alert severity="error">{error}</Alert>}
        <Button variant="contained" disabled={saving} type="submit">
          {saving ? "Створення…" : "Створити журнал"}
        </Button>
      </Stack>
    </Paper>
  );
}

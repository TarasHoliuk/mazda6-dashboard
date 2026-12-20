import { useEffect, useState } from "react";
import { Thumbnails } from "./DocumentPhotos";
import { Alert, Button, Stack, Typography } from "@mui/material";
export default function Photos({
  load,
  auto = false,
}: {
  load: () => Promise<string[]>;
  auto?: boolean;
}) {
  const [attempt, retry] = useState(0);
  const [read] = useState(() => load);
  const [open, toggle] = useState(auto),
    [files, set] = useState<string[]>(),
    [error, fail] = useState(false);
  useEffect(() => {
    if (!open || files) return;
    let live = true;
    fail(false);
    read()
      .then((data) => {
        if (live) set(data);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [open, files, read, attempt]);
  if (!open)
    return (
      <Button type="button" onClick={() => toggle(true)}>
        Фото документа
      </Button>
    );
  return (
    <Stack spacing={1} sx={{ mb: 1 }}>
      {error ? (
        <Alert
          severity="warning"
          action={
            <Button onClick={() => retry((x) => x + 1)}>Повторити</Button>
          }
        >
          Фото недоступні
        </Alert>
      ) : !files ? (
        <Typography>Завантаження…</Typography>
      ) : !files.length ? (
        <Typography>Фото відсутні</Typography>
      ) : (
        <Thumbnails images={files} />
      )}
    </Stack>
  );
}

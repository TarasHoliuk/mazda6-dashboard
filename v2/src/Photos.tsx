import { useEffect, useState } from "react";
import { Button, Stack, Typography } from "@mui/material";
export default function Photos({
  load,
  auto = false,
}: {
  load: () => Promise<string[]>;
  auto?: boolean;
}) {
  const [zoom, enlarge] = useState<number>();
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
  }, [open, files, read]);
  return (
    <Stack spacing={1} sx={{ mb: 1 }}>
      <Button type="button" onClick={() => toggle(!open)}>
        {open ? "Згорнути фото" : "Фото документа"}
      </Button>
      {open &&
        (error ? (
          <Typography>Фото недоступні</Typography>
        ) : !files ? (
          <Typography>Завантаження…</Typography>
        ) : !files.length ? (
          <Typography>Фото відсутні</Typography>
        ) : (
          files.map((photo, i) => (
            <div key={i}>
              <Button
                type="button"
                onClick={() => enlarge(zoom === i ? undefined : i)}
              >
                Фото {i + 1} · {zoom === i ? "Вмістити" : "Збільшити"}
              </Button>
              <div style={{ overflow: "auto", maxHeight: "65vh" }}>
                <img
                  style={{
                    display: "block",
                    width: zoom === i ? "auto" : "100%",
                    maxWidth: "none",
                    cursor: zoom === i ? "zoom-out" : "zoom-in",
                  }}
                  onClick={() => enlarge(zoom === i ? undefined : i)}
                  src={"data:image/jpeg;base64," + photo}
                  alt={"Документ " + (i + 1)}
                />
              </div>
            </div>
          ))
        ))}
    </Stack>
  );
}

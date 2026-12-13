import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Menu,
  MenuItem,
} from "@mui/material";
import type { Expense } from "./types";

export type Action = "comment" | "edit" | "delete";
export function RowActions({
  item,
  onAction,
}: {
  item: Expense;
  onAction: (action: Action) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const choose = (action: Action) => {
    setAnchor(null);
    onAction(action);
  };
  return (
    <div className="row-actions">
      <Button
        size="small"
        disabled={!item.comments?.length}
        onClick={() => choose("comment")}
      >
        Коментар
      </Button>
      <IconButton
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-label={"Дії для " + item.title}
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        ⋯
      </IconButton>
      {anchor && (
        <Menu open anchorEl={anchor} onClose={() => setAnchor(null)}>
          <MenuItem onClick={() => choose("edit")}>Редагувати</MenuItem>
          <MenuItem
            sx={{ color: "error.main" }}
            onClick={() => choose("delete")}
          >
            Видалити
          </MenuItem>
        </Menu>
      )}
    </div>
  );
}

export function RecordDialog({
  item,
  remove,
  onDelete,
  close,
}: {
  item: Expense;
  remove: boolean;
  onDelete: (event: Expense) => Promise<void>;
  close: () => void;
}) {
  const list = item.comments ?? item.visit?.comments ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (busy) return;
    setBusy(true);
    try {
      await onDelete(item);
      close();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не вдалося зберегти зміни. Оновіть сторінку та спробуйте ще раз.",
      );
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      maxWidth="sm"
      fullWidth
      aria-labelledby="record-title"
      onClose={busy ? undefined : close}
    >
      <DialogTitle id="record-title">
        {remove ? "Видалити запис?" : "Коментар"}
      </DialogTitle>
      <DialogContent>
        <p style={{ overflowWrap: "anywhere" }}>
          {item.title} · {item.paid?.toLocaleString("uk-UA")} ₴
        </p>
        {remove ? (
          <p>
            Запис зникне з усіх вкладок разом із коментарями
            {item.visit ? ", роботами та запчастинами" : ""}. Відновити його в
            застосунку буде неможливо.
          </p>
        ) : (
          <ul style={{ overflowWrap: "anywhere" }}>
            {list.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={close}>
          {remove ? "Скасувати" : "Закрити"}
        </Button>
        {remove && (
          <Button
            variant="contained"
            color="error"
            disabled={busy}
            onClick={submit}
          >
            Видалити
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

import { Menu, MenuItem } from "@mui/material";
import {
  ChevronRight,
  Paperclip,
  MessageSquare,
  Pencil,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Tabs,
  Tab,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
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
  const [anchor, open] = useState<HTMLElement | null>(null);
  const count = item.photoCount ?? 0;
  const hasComment = !!item.comments?.length;
  const hasDetails = hasComment || item.photoCount !== 0;
  const caption = count
    ? (hasComment ? "Коментар і фото" : "Фото") + " (" + count + ")"
    : "Коментар";
  return (
    <td className="actions-cell">
      <div>
        {hasDetails && (
          <IconButton
            size="small"
            aria-label={caption + " — " + item.title}
            onClick={() => onAction("comment")}
          >
            {count ? (
              <>
                <Paperclip />
                {count}
              </>
            ) : (
              <MessageSquare />
            )}
          </IconButton>
        )}
        <IconButton
          aria-label={"Дії — " + item.title}
          aria-expanded={!!anchor}
          onClick={(e) => open(e.currentTarget)}
        >
          <ChevronRight />
        </IconButton>
      </div>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => open(null)}>
        <MenuItem
          onClick={() => {
            open(null);
            onAction("edit");
          }}
        >
          <Pencil />
          Редагувати
        </MenuItem>
        {hasDetails && (
          <MenuItem
            onClick={() => {
              open(null);
              onAction("comment");
            }}
          >
            <Paperclip />
            {caption}
          </MenuItem>
        )}
        <MenuItem
          sx={{ color: "error.main" }}
          onClick={() => {
            open(null);
            onAction("delete");
          }}
        >
          <Trash2 />
          Видалити
        </MenuItem>
      </Menu>
    </td>
  );
}
export function RecordDialog({
  photos,
  item,
  remove,
  onDelete,
  close,
}: {
  item: Expense;
  photos?: React.ReactNode;
  remove: boolean;
  onDelete: (event: Expense) => Promise<void>;
  close: () => void;
}) {
  const list = item.comments ?? item.visit?.comments ?? [];
  const [section, select] = useState(0);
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
        {remove
          ? "Видалити запис?"
          : photos
            ? list.length
              ? "Коментар і фото"
              : "Фото документа"
            : "Коментар"}
      </DialogTitle>
      <DialogContent>
        <p style={{ overflowWrap: "anywhere" }}>
          {item.title} · {item.paid?.toLocaleString("uk-UA")} ₴
        </p>
        {!remove && photos && list.length > 0 && (
          <Tabs
            value={section}
            onChange={(_, v) => select(v)}
            aria-label="Деталі запису"
            sx={{ mb: 2, borderBottom: "1px solid var(--edge)" }}
          >
            <Tab label={"Коментарі · " + list.length} />
            <Tab label={"Фото · " + (item.photoCount ?? "")} />
          </Tabs>
        )}
        {remove ? (
          <p>
            Запис зникне з усіх вкладок разом із фото та коментарями
            {item.visit ? ", роботами та запчастинами" : ""}. Відновити його в
            застосунку буде неможливо.
          </p>
        ) : list.length && section === 0 ? (
          <ul
            style={{
              overflowWrap: "anywhere",
              whiteSpace: "pre-wrap",
              paddingLeft: 20,
            }}
          >
            {list.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        ) : (
          photos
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

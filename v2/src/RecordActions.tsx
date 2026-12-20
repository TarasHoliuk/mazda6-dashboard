import { useState } from "react";
import {
  Alert,
  Tabs,
  Tab,
  Badge,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Tooltip,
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
  const actions: [Action, string, string][] = [
    [
      "comment",
      "Коментар",
      "M20 14a3 3 0 0 1-3 3H9l-5 4V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z M8 9h8 M8 12.5h5",
    ],
    ["edit", "Редагувати", "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4"],
    [
      "delete",
      "Видалити",
      "M3 6h18 M9 6V3h6v3 M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14 M10 10v7 M14 10v7",
    ],
  ];
  return (
    <>
      {actions.map(([action, label, path]) => {
        const count = action === "comment" ? item.photoCount : 0;
        const disabled =
          action === "comment" && !item.comments.length && count === 0;
        const caption = count
          ? (item.comments.length ? "Коментар і фото" : "Фото") +
            " (" +
            count +
            ")"
          : label;
        return (
          <td key={action} className="action-cell">
            <Tooltip title={disabled ? "Немає коментаря чи фото" : caption}>
              <span style={{ display: "inline-flex" }}>
                <IconButton
                  aria-label={caption + " — " + item.title}
                  disabled={disabled}
                  className={"row-" + action}
                  size="small"
                  onClick={() => onAction(action)}
                >
                  <Badge
                    badgeContent={count}
                    color="primary"
                    sx={{
                      "& .MuiBadge-badge": {
                        minWidth: 15,
                        height: 15,
                        fontSize: 10,
                        p: 0,
                      },
                    }}
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path
                        d={
                          count
                            ? "M3 5h18v14H3z M3 16l6-6 5 5 3-3 4 4 M16 9h.01"
                            : path
                        }
                      />
                    </svg>
                  </Badge>
                </IconButton>
              </span>
            </Tooltip>
          </td>
        );
      })}
    </>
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

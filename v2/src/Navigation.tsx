import { useState } from "react";
import {
  Menu,
  MenuItem,
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Tooltip,
} from "@mui/material";
import {
  Car,
  Warehouse,
  BookOpen,
  Files,
  Fuel,
  Wrench,
  Sparkles,
  ArrowLeftRight,
  UserRound,
  ChevronsUpDown,
  ChevronRight,
  ChevronDown,
  Plus,
  Menu as More,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Check,
  X,
} from "lucide-react";
import type { Vehicle } from "./types";

const links = [
  ["Журнал витрат", "#expenses", BookOpen],
  ["Пальне й пробіг", "#fuel", Fuel],
  ["Обслуговування", "#service", Wrench],
  ["Мої авто", "#cars", Warehouse],
  ["Про моє авто", "#overview", Car],
  ["Чат із журналом", "#chat", Sparkles],
  ["Імпорт і експорт", "#data", ArrowLeftRight],
  ["Мій профіль", "#profile", UserRound],
  ["Документи", "#documents", Files],
] as const;
export const routes = links.map((x) => x[1] as string);
export function Navigation({
  tab,
  active,
  selected,
  choose,
  name,
  add,
  compact,
  toggle,
  chat,
  thumbnail,
  bell,
}: {
  tab: number;
  active: Vehicle[];
  selected?: Vehicle;
  choose: (value: string) => void;
  name: string;
  add?: () => void;
  compact: boolean;
  toggle: () => void;
  chat: boolean;
  thumbnail: React.ReactNode;
  bell: React.ReactNode;
}) {
  const [anchor, menu] = useState<HTMLElement | null>(null);
  const [more, show] = useState(false);
  const index = tab === -1 ? 7 : tab;
  const title = index === 4 && !selected ? "Огляд авто" : links[index][0];
  const label =
    selected?.vehicle_name ?? (active.length ? "Усі авто" : "Мої авто");
  const picker = (mobile = false) => (
    <button
      type="button"
      className="vehicle-choice"
      aria-expanded={!!anchor}
      aria-haspopup="menu"
      onClick={(e) => menu(e.currentTarget)}
    >
      {!mobile && (selected ? thumbnail : <Layers />)}
      <span>
        {label}
        {!mobile && (
          <small>
            {selected?.plate || (!selected && active.length ? "Зведення" : "")}
          </small>
        )}
      </span>
      {mobile ? <ChevronDown size={16} /> : <ChevronsUpDown size={16} />}
    </button>
  );
  function link(i: number, short?: string) {
    const [caption, url, Icon] = links[i];
    if (i === 5 && !chat) return null;
    return (
      <a
        key={i}
        href={url}
        className="vlink"
        aria-label={caption}
        aria-current={i === index ? "page" : undefined}
        onClick={() => show(false)}
      >
        <Icon />
        <span>{short || caption}</span>
      </a>
    );
  }
  const toggleLabel = compact ? "Розгорнути панель" : "Згорнути панель";
  const sidebarHint = (title: string) => ({
    title: compact ? title : "",
    "aria-label": title,
    placement: "right" as const,
    arrow: true,
    disableHoverListener: !compact,
    disableFocusListener: !compact,
    disableTouchListener: !compact,
  });
  function sideLink(i: number) {
    const item = link(i);
    return (
      item && (
        <Tooltip key={i} {...sidebarHint(links[i][0])}>
          {item}
        </Tooltip>
      )
    );
  }
  const plus = (
    <button
      type="button"
      className="vadd"
      aria-label="Додати запис"
      disabled={!add}
      onClick={add}
    >
      <Plus />
      <span>Додати запис</span>
    </button>
  );
  return (
    <>
      <aside className="side">
        <Tooltip {...sidebarHint("Відмітка · Огляд авто")}>
          <a className="vlogo" href="#overview">
            <img src="./brand/logo.svg" alt="Відмітка" />
            <img src="./brand/mark.svg" alt="Відмітка" />
          </a>
        </Tooltip>
        <Tooltip
          {...sidebarHint(
            `Вибрати авто · ${label}${selected?.plate ? " " + selected.plate : ""}`,
          )}
        >
          {picker()}
        </Tooltip>
        <nav aria-label="Навігація">
          {[4, 0, 1, 2, 8, 5].map(sideLink)}
          <hr />
          {sideLink(3)}
          {sideLink(6)}
        </nav>
        <div className="base-nav">
          <Tooltip {...sidebarHint(toggleLabel)}>
            <button
              type="button"
              className="vlink"
              aria-label={toggleLabel}
              aria-expanded={!compact}
              onClick={toggle}
            >
              {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
              <span>{toggleLabel}</span>
            </button>
          </Tooltip>
          <hr />
          <Tooltip {...sidebarHint("Мій профіль")}>
            <a className="personal" href="#profile" aria-label="Мій профіль">
              <b>
                {name
                  .split(/\s+/)
                  .map((s) => s[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </b>
              <span>
                {name}
                <small>Мій профіль</small>
              </span>
              <ChevronRight />
            </a>
          </Tooltip>
        </div>
      </aside>
      <div className="vtop">
        <div className="vmob">
          <img src="./brand/mark.svg" alt="Відмітка" />
          {picker(true)}
          {bell}
          <a href="#profile" aria-label="Мій профіль">
            <UserRound size={21} />
          </a>
        </div>
        <h1>{title}</h1>
        <div className="wide-bell">{bell}</div>
        {plus}
      </div>
      <nav className="dock" aria-label="Розділи">
        {link(4, "Авто")}
        {link(0, "Журнал")}
        {plus}
        {chat ? link(5, "Чат") : link(1, "Пальне")}
        <button
          className="vlink"
          aria-current={
            ![4, 0, chat ? 5 : 1].includes(index) ? "page" : undefined
          }
          onClick={() => show(true)}
        >
          <More />
          <span>Ще</span>
        </button>
      </nav>
      <Dialog open={more} onClose={() => show(false)} fullWidth>
        <DialogTitle>
          Розділи
          <IconButton
            aria-label="Закрити"
            sx={{ float: "right" }}
            onClick={() => show(false)}
          >
            <X />
          </IconButton>
        </DialogTitle>
        <DialogContent>{[1, 2, 8, 3, 6, 7].map((i) => link(i))}</DialogContent>
      </Dialog>
      <Menu open={!!anchor} anchorEl={anchor} onClose={() => menu(null)}>
        {[
          ...(active.length > 1
            ? [{ vehicle_id: "", vehicle_name: "Усі авто", plate: "" }]
            : []),
          ...active,
        ].map((v) => (
          <MenuItem
            key={v.vehicle_id}
            onClick={() => {
              choose(v.vehicle_id);
              menu(null);
            }}
          >
            {v.vehicle_name}{" "}
            {v.plate ||
              (active.filter((o) => o.vehicle_name === v.vehicle_name).length >
              1
                ? v.vehicle_id.slice(0, 6)
                : "")}{" "}
            {(selected?.vehicle_id ?? "") === v.vehicle_id && (
              <Check size={16} />
            )}
          </MenuItem>
        ))}
        <MenuItem component="a" href="#cars" onClick={() => menu(null)}>
          Мої авто
        </MenuItem>
      </Menu>
    </>
  );
}

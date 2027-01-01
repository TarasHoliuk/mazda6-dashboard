import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Alert, Button, Stack, Typography, Box } from "@mui/material";
import { ArrowUpRight, Images, ScanLine } from "lucide-react";
import type { Vehicle, Expense } from "./types";
import type { Journal } from "./journal";
import { JournalRows } from "./JournalRows";
import { documentIndex } from "./documentIndex";
import Photos, { EntryPhotos } from "./Photos";
import EventEditor from "./EventEditor";
import DocRevision from "./DocRevision";

type Props = {
  car: Vehicle;
  client: SupabaseClient | null;
  journal: Journal | null;
  revision: number;
  refresh: () => void;
  save: (entry: Expense) => Promise<void>;
  saved: () => void;
};

export default function Documents({
  car,
  client,
  journal,
  revision,
  refresh,
  save,
  saved,
}: Props) {
  const [preview, show] = useState<string>();
  const [dialog, open] = useState<{
    item: Expense;
    action: "edit" | "review";
  }>();
  const { rows, total, missing } = documentIndex(car);
  const vehicle = car.vehicle_id;
  function close() {
    open(undefined);
  }
  return (
    <section className="surface">
      <Stack spacing={1}>
        <h2>Документи журналу</h2>
        <Typography color="text.secondary" variant="body2">
          {car.vehicle_name} {car.plate}{" "}
          {rows.length > 0 && (
            <>
              · Записів — {rows.length} · Фото — {total}
            </>
          )}
        </Typography>
        {journal && missing ? (
          <Alert
            severity="warning"
            action={<Button onClick={refresh}>Повторити</Button>}
          >
            Не вдалося отримати повний перелік вкладень.
          </Alert>
        ) : (
          !rows.length && (
            <Typography>
              Тут з’являться фото чеків, актів та інших документів, прикріплені
              до записів цього авто.
            </Typography>
          )
        )}
      </Stack>
      {journal && client && rows.length > 0 && (
        <table
          aria-label="Записи з документами"
          style={{
            width: "100%",
            tableLayout: "fixed",
            borderCollapse: "collapse",
            marginTop: 16,
          }}
        >
          <JournalRows
            key={revision}
            revision={revision}
            journal={journal}
            vehicle={vehicle}
            rows={rows}
            titleSort={0}
            tab={0}
            columns={1}
            refresh={refresh}
          >
            {(item) => {
              const expanded = preview === item.id;
              const title =
                item.title ||
                item.visit?.service ||
                item.category ||
                "Запис журналу";
              return (
                <tr key={item.id}>
                  <td
                    style={{
                      padding: "16px 0",
                      borderTop: "1px solid var(--edge)",
                    }}
                  >
                    <Stack spacing={1.5}>
                      <Stack
                        direction={{ xs: "column", md: "row" }}
                        alignItems={{ xs: "start", md: "center" }}
                        justifyContent="space-between"
                        gap={1}
                      >
                        <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                          <Typography color="text.secondary" variant="body2">
                            {item.date
                              ? item.date.split("-").reverse().join(".")
                              : "Дата невідома"}
                            {item.paid != null &&
                              " · " + item.paid.toLocaleString("uk-UA") + " ₴"}
                          </Typography>
                          <h3>{title}</h3>
                        </Box>
                        <Stack
                          direction="row"
                          flexWrap="wrap"
                          gap={0.75}
                          sx={{ flexShrink: 0, maxWidth: "100%" }}
                        >
                          <Button
                            variant={expanded ? "contained" : "outlined"}
                            aria-expanded={expanded}
                            aria-label={
                              (expanded
                                ? "Згорнути фото"
                                : "Фото · " + item.photoCount) +
                              " · " +
                              title
                            }
                            startIcon={<Images size={17} />}
                            onClick={() => show(expanded ? undefined : item.id)}
                          >
                            {expanded
                              ? "Згорнути"
                              : "Фото · " + item.photoCount}
                          </Button>
                          <Button
                            aria-label={"До запису · " + title}
                            endIcon={<ArrowUpRight size={17} />}
                            onClick={() => {
                              show(undefined);
                              open({ action: "edit", item });
                            }}
                          >
                            До запису
                          </Button>
                          <Button
                            aria-label={"Звірити · " + title}
                            startIcon={<ScanLine size={17} />}
                            onClick={() => {
                              show(undefined);
                              open({ action: "review", item });
                            }}
                          >
                            Звірити
                          </Button>
                        </Stack>
                      </Stack>
                      {expanded && (
                        <Photos
                          auto
                          load={async () =>
                            (await journal.readPhotos(vehicle, item.id)).images
                          }
                        />
                      )}
                    </Stack>
                  </td>
                </tr>
              );
            }}
          </JournalRows>
        </table>
      )}
      {dialog &&
        client &&
        journal &&
        (dialog.action === "edit" ? (
          <EventEditor
            car={car}
            initial={dialog.item}
            onClose={close}
            onSave={async (e) => {
              await save(e);
              saved();
            }}
            attachments={
              <EntryPhotos
                car={vehicle}
                item={dialog.item}
                journal={journal}
                refresh={refresh}
              />
            }
          />
        ) : (
          <DocRevision
            car={car}
            client={client}
            journal={journal}
            request={{
              target: dialog.item,
              text: "Звірити запис за прикріпленими фото",
            }}
            save={save}
            close={(changed) => {
              close();
              if (changed) saved();
            }}
          />
        ))}
    </section>
  );
}

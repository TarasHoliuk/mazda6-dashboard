import { useEffect, useRef, useState } from "react";
import dayjs from "dayjs";
import "dayjs/locale/uk";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import { ukUA } from "@mui/x-date-pickers/locales";

interface Props {
  label: string;
  value: string;
  min?: string;
  max?: string;
  required?: boolean;
  helperText?: string;
  onBlur?: () => void;
  change: (date: string) => void;
}

export default function CalendarField({
  label,
  value,
  min,
  max,
  required,
  helperText,
  onBlur,
  change,
}: Props) {
  // Keep intermediate keyboard sections locally, including incomplete years.
  const [draft, setDraft] = useState(() => (value ? dayjs(value) : null));
  const emitted = useRef(value);
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setDraft(value ? dayjs(value) : null);
    }
  }, [value]);
  return (
    <LocalizationProvider
      dateAdapter={AdapterDayjs}
      adapterLocale="uk"
      localeText={{
        ...ukUA.components.MuiLocalizationProvider.defaultProps.localeText,
        fieldYearPlaceholder: () => "РРРР",
        fieldDayPlaceholder: () => "ДД",
        fieldMonthPlaceholder: () => "ММ",
      }}
    >
      <DatePicker
        label={label}
        format="DD.MM.YYYY"
        enableAccessibleFieldDOMStructure={false}
        value={draft}
        dayOfWeekFormatter={(day) => day.format("dd")}
        minDate={min ? dayjs(min) : undefined}
        maxDate={max ? dayjs(max) : undefined}
        onChange={(date, context) => {
          setDraft(date);
          emitted.current =
            date && !context.validationError ? date.format("YYYY-MM-DD") : "";
          change(emitted.current);
        }}
        slotProps={{
          field: { clearable: !required },
          textField: {
            size: "small",
            fullWidth: true,
            required,
            onBlur,
            helperText,
            error: helperText ? true : undefined,
            InputLabelProps: { shrink: true },
          },
          desktopPaper: {
            sx: { borderRadius: "20px", boxShadow: "0 12px 42px #1427512b" },
          },
          mobilePaper: { sx: { borderRadius: "22px", margin: "6px" } },
          day: { sx: { borderRadius: "12px", fontWeight: 600 } },
        }}
      />
    </LocalizationProvider>
  );
}

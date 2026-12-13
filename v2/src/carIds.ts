// Ukrainian passenger plates, including online, EV and single-trip series.
// Keep in sync with backend/v9.sql. Format only, not a registry lookup.
const permanent =
  /^(?:[ABCEHIKMOPTX]{2}|DI|PD|ED|DC)\d{4}(?:[ABCEHIKMOPTX]{2}|[UQZY][A-Z])$/;
const transit = /^(?:0[1-9]|1\d|2[0-7]|T\d)[ABCEHIKMOPTX]{2}\d{4}$/;

export function plateValue(raw: string) {
  return raw
    .toUpperCase()
    .replace(/[\s‐‑–—-]/g, "")
    .replace(
      /[АВЕКМНОРСТІХУ]/g,
      (c) => "ABEKMHOPCTIXY"["АВЕКМНОРСТІХУ".indexOf(c)],
    );
}

export function validPlate(raw: string) {
  const code = plateValue(raw);
  return !raw.trim() || permanent.test(code) || transit.test(code);
}

export function validVin(raw: string) {
  return (
    !raw.trim() || /^[A-HJ-NPR-Z0-9]{13}\d{4}$/.test(raw.trim().toUpperCase())
  );
}

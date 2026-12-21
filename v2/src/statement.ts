import { csvDebits, pdfDebits, table, type Debit } from "./bank";
export const statement = (file: File) => /\.(pdf|csv|xlsx)$/i.test(file.name);
export async function readBank(file: File): Promise<Debit[]> {
  if (file.size > 8 * 1024 * 1024) throw Error("Виписка має бути до 8 МБ.");
  const bytes = await file.arrayBuffer();
  let rows: Debit[];
  if (/\.xlsx$/i.test(file.name)) {
    const read = (await import("read-excel-file")).default;
    const data = await read(bytes);
    rows = table(
      data.map((r) =>
        r.map((v) =>
          v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ""),
        ),
      ),
    );
  } else if (/\.pdf$/i.test(file.name)) {
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = (
      await import("pdfjs-dist/build/pdf.worker.min.mjs?url")
    ).default;
    const load = pdf.getDocument({
      data: bytes,
      isEvalSupported: false,
      disableFontFace: true,
    });
    try {
      const doc = await load.promise;
      if (doc.numPages > 100)
        throw Error("Розділіть виписку на файли до 100 сторінок.");
      const lines: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const byY = new Map<number, [number, string][]>();
        for (const item of (await page.getTextContent()).items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const y = item.transform[5],
            key = Array.from(byY.keys()).find((v) => Math.abs(y - v) < 2) ?? y;
          if (!byY.has(key)) byY.set(key, []);
          byY.get(key)!.push([item.transform[4], item.str.trim()]);
        }
        for (const parts of byY.values())
          lines.push(
            parts
              .sort((a, b) => a[0] - b[0])
              .map((p) => p[1])
              .join(" "),
          );
        page.cleanup();
      }
      rows = pdfDebits(lines);
    } finally {
      await load.destroy();
    }
  } else {
    let text = new TextDecoder().decode(bytes);
    if (text.includes("�"))
      text = new TextDecoder("windows-1251").decode(bytes);
    rows = csvDebits(text);
  }
  if (!rows.length)
    throw Error(
      "Не знайдено списань у гривнях. Спробуйте CSV або XLSX з датою, описом і сумою зі знаком мінус. Для PDF потрібен текстовий шар.",
    );
  if (rows.length > 5000) throw Error("Виберіть коротший період виписки.");
  return rows;
}

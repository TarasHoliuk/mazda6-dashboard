import type { Debit } from "./bank.ts";

// Only constants from this vocabulary leave the browser. No free-form text,
// payees, identifiers, exact amounts, dates, balances or statement rows.
const terms: [RegExp, string][] = [
  [/шин[аиіу]|шинн|гума|покриш|tyres?|tires?/iu, "шини"],
  [/колес|диск[иаів]|балансув|розвал/iu, "колеса"],
  [/передоплат|завдаток|аванс/iu, "аванс"],
  [/нова пошта|нової пошти|novapay|nova\*|nova poshta|доставк/iu, "доставка"],
  [/каско|автоцивіл|осаго|оцпв|осцпв/iu, "автострахування"],
  [/страху|insurance|страхов/iu, "страхування"],
  [/автомобіл|автомоб|авто(?!плат)|\bauto\b/iu, "авто"],
  [
    /паркін|паркомайдан|паркомат|парковк|parkovka|плата за перебування|паркув|паркоміс|гараж|parking|стоянк/iu,
    "паркінг",
  ],
  [/мийк|carwash|luxwash|детейл|хімчист/iu, "мийка"],
  [/запчаст|exist\.ua|japan.?cars|s[ -]line\b|автодок|autodoc/iu, "запчастини"],
  [
    /мастил|олив[аиу]|антифриз|фільтр|гальм|підвіск|акумулятор/iu,
    "витратні матеріали",
  ],
  [/сервіс|ремонт|діагност|майстерн|техобсл|(?:^|\s)сто(?:$|\s)/iu, "сервіс"],
  [/пальн|бензин|дизел|газове паливо/iu, "пальне"],
  [/кава|кафе|вода|маркет|coffee|їж[ауі]/iu, "магазин"],
  [/епіцентр|epicentr|леруа|будматеріал/iu, "гіпермаркет"],
  [/аксесуар|чохол|адаптер|компресор|інструмент/iu, "аксесуари"],
  [/штраф|евакуац|платна дорога|дорожн|оплата проїзду/iu, "дорога"],
];
const labels = {
  service: "Обслуговування",
  tires: "Шини",
  parts: "Запчастини",
  wash: "Автомийка",
  parking: "Паркування",
  insurance: "Страхування",
  supplies: "Аксесуари",
  station: "АЗС",
  review: "Уточнити призначення",
  other: "",
};
type Category = keyof typeof labels;
const band = (n: number) =>
  n < 1000 ? "мала" : n < 3000 ? "середня" : "велика";
export function evidence(rows: Debit[]) {
  const recurring = new Map<string, Set<string>>();
  const key = (x: Debit) =>
    JSON.stringify([x.bank, x.name.toLowerCase(), x.paid]);
  const signals = rows.map((x) => {
    if (x.transfer && Number.isInteger(x.paid) && x.paid >= 1000) {
      const k = key(x),
        m = recurring.get(k) ?? new Set<string>();
      m.add(x.date.slice(0, 7));
      recurring.set(k, m);
    }
    const tags = terms.filter(([re]) => re.test(x.name)).map(([, s]) => s);
    if (
      x.mcc &&
      /^(?:55[0-9]{2}|75[0-9]{2}|4784|553[123]|5983|5013|5599|7512|7538|7542|5533|5571)$/.test(
        x.mcc,
      ) &&
      !x.category
    )
      tags.push("MCC " + x.mcc);
    if (x.category === "АЗС") tags.unshift("АЗС");
    else if (x.category === "Обслуговування") tags.unshift("СТО");
    else if (x.category) tags.unshift("авто");
    return [...new Set(tags)];
  });
  const deposits = rows.flatMap((x, i) =>
    signals[i].includes("аванс") &&
    signals[i].some((t) =>
      ["шини", "запчастини", "авто", "СТО", "колеса"].includes(t),
    )
      ? [
          {
            day: Date.parse(x.date),
            item: signals[i].find((t) => t !== "аванс")!,
          },
        ]
      : [],
  );
  const groups = new Map<string, Debit[]>();
  rows.forEach((x, i) => {
    const tags = signals[i];
    if ((recurring.get(key(x))?.size || 0) >= 3)
      tags.push("регулярний переказ");
    if (tags.includes("доставка")) {
      const dep = deposits.find(
        (d) =>
          Date.parse(x.date) >= d.day &&
          Date.parse(x.date) - d.day <= 3 * 86400000,
      );
      if (dep) tags.push("поруч аванс " + dep.item);
    }
    if (
      !tags.length ||
      (tags.length === 1 && ["аванс", "магазин", "доставка"].includes(tags[0]))
    )
      return;
    const description = tags.join(" ") + " " + band(x.paid);
    const group = groups.get(description) ?? [];
    group.push(x);
    groups.set(description, group);
  });
  return groups;
}
export const encodeGroup = (items: string[]) =>
  "@bank1:" + JSON.stringify(items);
export function batches(groups: Map<string, Debit[]>) {
  const out: string[][] = [];
  for (const item of groups.keys()) {
    const last = out.at(-1);
    if (!last || last.length >= 32 || encodeGroup([...last, item]).length > 600)
      out.push([item]);
    else last.push(item);
  }
  return out;
}
export async function classify(
  rows: Debit[],
  ask?: (input: string) => Promise<unknown>,
) {
  const groups = evidence(rows),
    decisions = new Map<string, Category>();
  const packets = batches(groups);
  let success = 0;
  if (ask)
    for (const packet of packets.slice(0, 4)) {
      try {
        const a = (await ask(encodeGroup(packet))) as {
          provider?: string;
          classes?: Category[];
        };
        if (
          a?.provider !== "codex" ||
          !Array.isArray(a.classes) ||
          a.classes.length !== packet.length ||
          !a.classes.every(
            (c) => typeof c === "string" && Object.hasOwn(labels, c),
          )
        )
          break;
        const classes = a.classes;
        packet.forEach((item, i) => decisions.set(item, classes[i]));
        success++;
      } catch {
        break;
      }
    }
  const result = new Map<string, Debit>();
  for (const [hint, items] of groups) {
    const decision = decisions.get(hint);
    for (const x of items) {
      let category = x.category,
        reason = "";
      if (
        x.category === "АЗС" &&
        (x.paid < 1000 ||
          hint.includes("магазин") ||
          decision === "review" ||
          decision === "other")
      )
        reason = "АЗС · перевірте, чи це пальне";
      else if (hint.includes("регулярний переказ") && !category) {
        category = "Регулярний переказ";
        reason = "Можлива оренда паркомісця або інша регулярна оплата";
      } else if (hint.includes("поруч аванс") && !category) {
        category = "Можлива доставка";
        reason = "Поруч аванс за автотовари · перевірте зв’язок";
      } else if (!category && hint.includes("шини")) {
        category = "Шини";
        reason = "Згадка про шини в описі";
      } else if (
        decision &&
        decision !== "other" &&
        decision !== "review" &&
        (!category ||
          category === "Автомобіль" ||
          category === "Обслуговування")
      ) {
        const label = labels[decision];
        if (!category || x.suggested)
          reason = "Підказка Codex · перевірте призначення";
        if (label !== "АЗС" || x.category === "АЗС") category = label;
      } else if (decision === "review" && !category) {
        category = labels.review;
        reason = "Codex · призначення не підтверджено";
      }
      if (
        category &&
        decision &&
        !reason &&
        ["review", "other"].includes(decision) &&
        x.category !== "АЗС"
      )
        reason = "Codex · перевірте зв’язок із авто";
      result.set(x.id, {
        ...x,
        category,
        suggested: !!reason || x.suggested,
        reason,
      });
    }
  }
  return {
    rows: rows.map((x) => result.get(x.id) ?? x),
    success,
    count: packets.length,
  };
}

// Keep individual charge IDs and amounts even when reviewed together.
export function reviewGroups(rows: Debit[]) {
  const sets = new Map<string, { category: string; items: Debit[] }>();
  function add(key: string, category: string, x: Debit) {
    const group = sets.get(key) ?? { category, items: [] };
    group.items.push(x);
    sets.set(key, group);
  }
  const deposits = rows.filter(
    (x) => x.category === "Шини" && /передоплат|завдаток|аванс/iu.test(x.name),
  );
  for (const x of rows) {
    if (x.category === "Регулярний переказ")
      add(
        JSON.stringify([x.bank, x.name.toLowerCase(), x.paid]),
        "Паркування",
        x,
      );
    if (x.category === "Можлива доставка") {
      const near = deposits.filter(
        (d) =>
          d.date <= x.date &&
          Date.parse(x.date) - Date.parse(d.date) <= 3 * 86400000,
      );
      if (near.length === 1) {
        const d = near[0];
        if (!sets.has(d.id)) add(d.id, "Шини", d);
        add(d.id, "Шини", x);
      }
    }
  }
  return [...sets.values()].filter((g) => g.items.length >= 2);
}

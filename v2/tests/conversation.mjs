import assert from "node:assert/strict";
import { pack, unpack } from "../src/conversation.ts";
const id = crypto.randomUUID();
const first = {
  id,
  text: "Зістав ОККО з журналом\nі прикріпи фото",
  task: "fuel edit_attach paid gross_uah fuel_type",
  time: 1,
  answer: "private summary",
};
const next = "Зроби те саме\nдля цих чотирьох";
const envelope = pack([first], next, id);
assert.deepEqual(unpack(envelope), { id, text: next });
assert.ok(envelope.includes("ОККО") && !envelope.includes(first.answer));
assert.deepEqual(JSON.parse(envelope.split("\n")[1]), [
  [first.text, first.task],
]);
assert.equal(pack([], next), next);
assert.equal(unpack("старий запит").text, "старий запит");
const many = [
  first,
  ...Array.from({ length: 50 }, (_, i) => ({
    ...first,
    text: "Запит " + i,
    task: "",
  })),
];
for (const turn of ["я".repeat(600), next, ""]) {
  const doc = pack(many, turn, id);
  assert.ok(doc.length <= 1500 && doc.includes("edit_attach"));
  assert.equal(unpack(doc).text, turn);
  assert.ok(pack(many, turn).length <= 600);
  assert.ok(JSON.parse(doc.split("\n")[1]).length <= 4);
}

"""Run privately on an owner's machine with psycopg 3 and a verified project DB connection."""
import csv
import json
import os
import sys
from decimal import Decimal
from uuid import UUID

def number(value):
    return float(Decimal(value.replace(" ", "").replace("\u00a0", "").replace(",", "."))) if value.strip() else None

def prepare(csv_path, service_path):
    with open(csv_path, encoding="utf-8-sig", newline="") as stream:
        items = [{
            "id": r["ID запису"], "date": r["Дата"], "category": r["Категорія"], "title": r["Позиція"],
            "paid": number(r["Сплачено або сума-кандидат, грн"]), "liters": number(r["Літри"]),
            "status": r["Статус"], "note": r["Джерело / примітка"], "tags": [t.strip() for t in r["Теги"].split("|") if t.strip()],
            "source": r["Джерело платежу"]
        } for r in csv.DictReader(stream, delimiter=";")]
    with open(service_path, encoding="utf-8-sig") as stream:
        services = json.load(stream)
    ids = {r["id"] for r in items}
    visits = [s["expense_id"] for s in services]
    if "" in ids or len(ids) != len(items) or len(set(visits)) != len(visits) or not set(visits) <= ids:
        raise ValueError("Invalid or duplicate record linkage")
    return {"items":items, "services":services}

def main():
    import psycopg
    from psycopg.types.json import Jsonb
    payload = prepare(*sys.argv[1:3])
    payload["drive"] = [float(os.environ[k]) for k in ("DISTANCE_KM","TANK_L","START_PERCENT","END_PERCENT")]
    owner, vehicle = UUID(os.environ["OWNER_ID"]), UUID(os.environ["VEHICLE_ID"])
    with psycopg.connect(os.environ["DATABASE_URL"], sslmode="verify-full") as db:
        row = db.execute("select email from auth.users where id=%s", (owner,)).fetchone()
        if not row or row[0].casefold() != os.environ["OWNER_EMAIL"].casefold():
            raise ValueError("Owner identity mismatch")
        db.execute("""insert into public.auto_ledgers values (%s,%s,%s,%s)
            on conflict(owner_id,vehicle_id) do update set vehicle_name=excluded.vehicle_name,ledger=excluded.ledger""",
            (owner,vehicle,os.environ["VEHICLE_NAME"],Jsonb(payload)))
if __name__ == "__main__":
    main()

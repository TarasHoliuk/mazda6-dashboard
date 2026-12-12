"""Private smoke test. Provide short-lived real sessions from the same project."""
import json
import os
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

def get(path, token):
    headers = {"apikey":os.environ["PUBLISHABLE_KEY"]}
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        with urlopen(Request(os.environ["PROJECT_URL"].rstrip("/") + path, headers=headers), timeout=15) as r:
            return r.status, json.load(r)
    except HTTPError as e:
        return e.code, None

def check():
    owner, foreign = os.environ["OWNER_TOKEN"], os.environ["FOREIGN_TOKEN"]
    owner_id = os.environ["OWNER_ID"]
    for token, expected in [(owner,True),(foreign,False)]:
        status, user = get("/auth/v1/user", token)
        assert status == 200 and ((user["id"] == owner_id) == expected), "Invalid session identity"
    path = "/rest/v1/auto_ledgers?" + urlencode({"owner_id":"eq."+owner_id,"vehicle_id":"eq."+os.environ["VEHICLE_ID"],"select":"vehicle_id"})
    status, result = get(path, owner)
    assert status == 200 and len(result) == 1, "Owner row missing"
    assert get(path, foreign) == (200, []), "Foreign user can access owner vehicle"
    status, result = get(path, None)
    assert status in (401,403) or (status == 200 and result == []), "Anonymous access"
    print("Access checks passed")
if __name__ == "__main__":
    check()

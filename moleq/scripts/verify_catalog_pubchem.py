"""Check every curated catalog structure against PubChem and record the identity evidence.

For each entry in scripts/catalog_molecules.py:
  1. RDKit computes the standard InChIKey of the curated SMILES (locally).
  2. PubChem PUG REST is asked which compound has that InChIKey (CID and title).
  3. PubChem is asked which compound the entry's name (or `lookup` name) refers to.
The entry is accepted when both answers are the same compound: the structure exists in PubChem and the
name we display maps to exactly that structure (same stereo layer). Results are written to
data/library/catalog/pubchem-identity.json with the retrieval date; scripts/generate_catalog.py refuses
entries without an accepted record.

Only public compound names and InChIKeys computed here are sent; no user data. PubChem asks for at most
5 requests per second; this script sends about 3. Network access is needed only for this curation step,
never by the application.

Run from the repository root with the API virtualenv:
  services/api/.venv/bin/python scripts/verify_catalog_pubchem.py [ids...]
"""
from __future__ import annotations

import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from rdkit import Chem, RDLogger

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catalog_molecules import M  # noqa: E402

RDLogger.DisableLog("rdApp.*")
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "library" / "catalog" / "pubchem-identity.json"
BASE = "https://pubchem.ncbi.nlm.nih.gov/rest/pug"
HEADERS = {"User-Agent": "molecule-catalog-curation/1.0"}
_last = [0.0]


def get(path: str) -> dict | None:
    wait = 0.34 - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    _last[0] = time.time()
    req = urllib.request.Request(f"{BASE}/{path}", headers=HEADERS)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (500, 503, 504) and attempt < 3:
                time.sleep(2.0 * (attempt + 1))
                continue
            raise
        except urllib.error.URLError:
            if attempt < 3:
                time.sleep(2.0 * (attempt + 1))
                continue
            raise
    return None


def props(rows: dict | None) -> list[dict]:
    return (rows or {}).get("PropertyTable", {}).get("Properties", [])


def _norm(name: str) -> str:
    """Case and punctuation removed: PubChem stores some synonyms stripped ("cycloocta1357tetraene")."""
    return "".join(ch for ch in name.lower() if ch.isalnum())


def synonym_listed(cid: int, names: set[str]) -> bool:
    rows = get(f"compound/cid/{cid}/synonyms/JSON") or {}
    info = rows.get("InformationList", {}).get("Information", [{}])[0]
    listed = {_norm(x) for x in info.get("Synonym", [])}
    return any(_norm(n) in listed for n in names if len(_norm(n)) >= 3)


def is_stereo_parent(parent_key: str, key: str) -> bool:
    """Same connectivity and protonation, parent without stereo (InChIKey block 2 'UHFFFAOYSA'), ours with stereo."""
    return (len(parent_key) == 27 and parent_key[:14] == key[:14] and parent_key[15:25] == "UHFFFAOYSA"
            and key[15:25] != "UHFFFAOYSA" and parent_key[-1] == key[-1])


ACCEPTED = ("match", "synonym-match", "stereo-parent-match")


def main() -> None:
    only = set(sys.argv[1:])
    previous = json.loads(OUT.read_text()) if OUT.exists() else {"entries": {}}
    entries = {k: {**v, "accepted": v.get("status") in ACCEPTED} for k, v in previous.get("entries", {}).items()}
    problems = []
    for mol in M:
        if only and mol.id not in only:
            continue
        rd = Chem.MolFromSmiles(mol.smiles)
        if rd is None:
            problems.append((mol.id, "SMILES does not parse"))
            continue
        key = Chem.MolToInchiKey(rd)
        by_key = props(get(f"compound/inchikey/{key}/property/Title/JSON"))
        query = mol.lookup or mol.name
        by_name = props(get(f"compound/name/{urllib.parse.quote(query, safe='')}/property/InChIKey,Title,SMILES/JSON"))
        key_cids = [p["CID"] for p in by_key]
        name_hit = by_name[0] if by_name else None
        if key_cids and name_hit and name_hit.get("InChIKey") == key:
            status = "match"
        elif key_cids and synonym_listed(min(key_cids), {query, mol.name, *mol.synonyms}):
            # PubChem resolves the name to another record, but the record of our exact structure lists the name.
            status = "synonym-match"
        elif not key_cids and name_hit and is_stereo_parent(name_hit.get("InChIKey", ""), key):
            # PubChem has only the stereo-unspecified parent; the name fixes the stereo, checked geometrically in tests.
            status = "stereo-parent-match"
        elif key_cids and name_hit:
            status = "name-maps-elsewhere"
        elif key_cids:
            status = "name-not-found"
        else:
            status = "structure-not-found"
        rec = {
            "inchiKey": key,
            "cid": min(key_cids) if key_cids else None,
            "title": next((p.get("Title") for p in by_key if p["CID"] == min(key_cids)), None) if key_cids else None,
            "nameQuery": query,
            "nameCid": name_hit["CID"] if name_hit else None,
            "nameInchiKey": name_hit.get("InChIKey") if name_hit else None,
            "status": status,
            "accepted": status in ACCEPTED,
        }
        entries[mol.id] = rec
        if status not in ACCEPTED:
            problems.append((mol.id, f"{status}: ours {key} (CIDs {key_cids[:3]}); name '{query}' -> CID {rec['nameCid']} {rec['nameInchiKey']} "
                                     f"{(name_hit or {}).get('SMILES', '')}"))
        print(f"{mol.id:28s} {status:22s} CID {rec['cid']} {rec['title'] or ''}", flush=True)
    known = {x.id for x in M}
    entries = {k: v for k, v in sorted(entries.items()) if k in known}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "service": "PubChem PUG REST (https://pubchem.ncbi.nlm.nih.gov/rest/pug)",
        "retrieved": dt.date.today().isoformat(),
        "method": "InChIKey of the curated SMILES (RDKit) looked up in PubChem, and the display name looked up by name. "
                  "Accepted as 'match' when both give the same InChIKey; as 'synonym-match' when the PubChem record of our "
                  "exact structure lists the name; as 'stereo-parent-match' when PubChem has only the stereo-unspecified "
                  "parent (same InChIKey connectivity and protonation blocks) and the name states the stereo, which "
                  "services/api/tests/test_catalog.py checks geometrically.",
        "entries": entries,
    }, indent=1, ensure_ascii=False) + "\n")
    print(f"\n{sum(1 for v in entries.values() if v['accepted'])}/{len(entries)} accepted; {len(problems)} to review")
    for p in problems:
        print(" -", *p)


if __name__ == "__main__":
    main()

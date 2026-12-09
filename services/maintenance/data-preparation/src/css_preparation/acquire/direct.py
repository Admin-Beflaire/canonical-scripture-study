"""Register verified originals in the target source/component and private input records."""

from dataclasses import dataclass
import hashlib
import json

from ..executor.scope_records import original_identity
from ..prepare.records import RecordError


@dataclass(frozen=True)
class Source:
    key: str
    work: str
    edition: str
    representation: str
    kind: str
    languages: tuple[str, ...]
    native_scheme: str
    attribution: str
    textual_basis: str | None = None


@dataclass(frozen=True)
class Original:
    revision: str
    component: str
    origin: str
    route: str
    locator: str
    sha256: str
    byte_count: int
    upstream_basis: str

    @property
    def identity(self):
        return original_identity(self.locator, self.sha256, self.byte_count)


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def admission_decision(job, revision, acquisition, admission):
    required = {"acquire", "retain", "prepare", "chatgpt", "claude"}
    if not required <= set(admission["permitted_uses_json"]):
        raise RecordError("Source admission does not permit the target processing path")
    refs = job["constraints"].get("decision_refs", [])
    matches = {
        item["ref"]
        for item in refs
        if item.get("kind") == "admission"
        and item.get("subject") in (revision, acquisition)
        and isinstance(item.get("ref"), str)
        and item["ref"].strip()
    }
    if len(matches) != 1:
        raise RecordError(
            "Acquisition requires one applicable recorded admission decision"
        )
    return matches.pop()


def registered_original(storage, revision, component):
    rows = storage.select(
        "SELECT o.*, c.source_id, c.input_identity, c.admission_ref, c.retention_allowed, "
        "c.preparation_allowed, c.both_hosts_eligible, c.withdrawn, c.origin, "
        "c.terms_basis, c.notices_json, c.restrictions_json, c.public_redistribution "
        "FROM control_original o JOIN source_component c ON c.id = o.component_id "
        "WHERE c.source_revision_id = ? AND c.component = ?",
        [revision, component],
    )
    if len(rows) > 1:
        raise RecordError("Original registration is ambiguous")
    return rows[0] if rows else None


def check_registered(saved, admission, route, *, prepare=False):
    if not saved or (
        not saved["retention_allowed"]
        or not saved["admission_ref"]
        or not saved["both_hosts_eligible"]
        or saved["withdrawn"]
        or (prepare and not saved["preparation_allowed"])
        or saved["route"] != route
        or any(
            saved[key] != admission[key]
            for key in (
                "terms_basis",
                "notices_json",
                "restrictions_json",
                "public_redistribution",
            )
        )
        or saved["input_identity"]
        != original_identity(saved["locator"], saved["sha256"], saved["byte_count"])
    ):
        raise RecordError("No matching admitted original registration")
    return saved


def read_registered(storage, saved):
    data = storage.read_blob(saved["locator"])
    if (
        len(data) != saved["byte_count"]
        or hashlib.sha256(data).hexdigest() != saved["sha256"]
    ):
        raise RecordError("Retained original differs from its registration")
    return data


def _insert(table, row):
    return (
        f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
        [
            _json(value) if key.endswith("_json") else value
            for key, value in row.items()
        ],
    )


def _source_row(source):
    return {
        "id": source.key,
        "source_key": source.key,
        "work_id": source.work,
        "edition_id": source.edition,
        "representation_id": source.representation,
        "kind": source.kind,
        "languages_json": list(source.languages),
        "native_scheme": source.native_scheme,
        "attribution_json": {"attribution": source.attribution},
        "textual_basis": source.textual_basis,
    }


def register(storage, job, source, original, admission, acquisition, recheck):
    """Persist identity only after readback. A retry must observe the same exact registration."""
    existing = registered_original(storage, original.revision, original.component)
    if existing:
        check_registered(existing, admission, original.route)
        if existing["input_identity"] != original.identity:
            raise RecordError("Acquisition would replace registered bytes")
        return
    decision = admission_decision(job, original.revision, acquisition, admission)
    row = _source_row(source)
    rows = storage.select("SELECT * FROM source WHERE id = ?", [source.key])
    if rows and any(rows[0][key] != value for key, value in row.items()):
        raise RecordError("Source profile differs from registered source")
    component_id = f"{original.revision}:{original.component}"
    component = {
        "id": component_id,
        "source_id": source.key,
        "source_revision_id": original.revision,
        "component": original.component,
        "origin": original.origin,
        "input_identity": original.identity,
        "attribution_json": {
            "attribution": admission["notices_json"][0],
            "upstream_basis": original.upstream_basis,
        },
        "terms_basis": admission["terms_basis"],
        "notices_json": admission["notices_json"],
        "restrictions_json": admission["restrictions_json"],
        "admission_ref": decision,
        "retention_allowed": 1,
        "preparation_allowed": 1,
        "both_hosts_eligible": 1,
        "public_redistribution": admission["public_redistribution"],
        "visibility": "study",
    }
    retained = {
        "component_id": component_id,
        "locator": original.locator,
        "sha256": original.sha256,
        "byte_count": original.byte_count,
        "upstream_basis": original.upstream_basis,
        "route": original.route,
    }
    recheck()
    # Insert source + component + retained reference in a single provider batch.
    statements = [] if rows else [_insert("source", row)]
    statements.extend(
        [_insert("source_component", component), _insert("control_original", retained)]
    )
    storage.write_rows(statements)
    saved = registered_original(storage, original.revision, original.component)
    check_registered(saved, admission, original.route)
    if saved["input_identity"] != original.identity:
        raise RecordError("Original registration failed readback")

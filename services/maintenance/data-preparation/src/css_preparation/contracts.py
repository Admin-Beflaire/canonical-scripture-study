"""Executor side of the versioned Maintenance job envelopes in schemas/maintenance."""

from __future__ import annotations

import json
from typing import Any

from css_shared.error_record import OwnMessage

from .validation import SchemaSubset

CONTRACT_VERSION = "maintenance-job/1"
DIRECT_CONTRACT_VERSION = "maintenance-job/2"
CANDIDATE_CONTRACT_VERSION = "maintenance-job/3"
_JOBS = {
    CONTRACT_VERSION: SchemaSubset("maintenance/jobs.v1.schema.json"),
    DIRECT_CONTRACT_VERSION: SchemaSubset("maintenance/jobs.v2.schema.json"),
    CANDIDATE_CONTRACT_VERSION: SchemaSubset("maintenance/jobs.v3.schema.json"),
}


class ContractError(OwnMessage, ValueError):
    """A job envelope does not match the versioned contract."""


def contract_errors(name: str, value: Any) -> list[str]:
    """Return the problems with a `job_input` or `job_result` envelope; empty means valid."""
    if name not in ("job_input", "job_result"):
        raise ValueError(name)
    version = value.get("contract_version") if isinstance(value, dict) else None
    if not isinstance(version, str) or version not in _JOBS:
        return ["$.contract_version: unsupported maintenance job contract"]
    return _JOBS[version].errors(name, value)


def parse_job_input(text: str) -> dict[str, Any]:
    """Decode and validate the job input Control dispatched."""
    value = json.loads(text)
    errors = contract_errors("job_input", value)
    if errors:
        raise ContractError("Invalid job input: " + "; ".join(errors[:5]))
    return value


def job_result(job: dict[str, Any], **fields: Any) -> dict[str, Any]:
    """Build a result envelope that repeats the job's identity and basis."""
    result = {
        "contract_version": job["contract_version"],
        **{
            key: job[key]
            for key in (
                "task_id",
                "task_revision",
                "unit_id",
                "attempt",
                "basis_digest",
            )
        },
        **fields,
    }
    if job["contract_version"] in (DIRECT_CONTRACT_VERSION, CANDIDATE_CONTRACT_VERSION):
        result.setdefault("checkpoint_ref", None)
    errors = contract_errors("job_result", result)
    if errors:
        raise ContractError("Invalid job result: " + "; ".join(errors[:5]))
    return result


def unit_result(
    job: dict[str, Any], run_id: str, state: str, **fields: Any
) -> dict[str, Any]:
    """A result envelope; a field left out means nothing completed and the whole extent remains."""
    return job_result(
        job,
        run_id=run_id,
        completed_extent=fields.get("completed_extent", {}),
        remaining_extent=fields.get("remaining_extent", dict(job["native_extent"])),
        output_refs=fields.get("output_refs", []),
        coverage_refs=fields.get("coverage_refs", []),
        quality_receipt_ref=fields.get("quality_receipt_ref"),
        state=state,
        diagnostics=fields.get("diagnostics", []),
        **(
            {"checkpoint_ref": fields["checkpoint_ref"]}
            if "checkpoint_ref" in fields
            else {}
        ),
        **(
            {"analysis_report_ref": fields["analysis_report_ref"]}
            if "analysis_report_ref" in fields
            else {}
        ),
    )

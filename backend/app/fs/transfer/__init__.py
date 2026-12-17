"""The transfer engine: copy and move between any two places — phone ↔ PC, PC ↔ PC, phone ↔ phone — as jobs a person
can watch, pause, cancel and answer.

What it guarantees, and how:

  * NOTHING IS EVER HALF-WRITTEN under its final name. Bytes go to a hidden sibling temp file (the provider's atomic
    writer); only a finished, size-checked file is renamed into place. Cancel, a crash or a pulled cable leaves a stray
    `.opdx-…part` file the partial ledger finds again — never a truncated photo that looks real.
  * NOTHING IS LOST BY A MOVE. A source file is deleted only after its copy was committed and verified; a source folder
    only after everything under it moved and it is empty. Cancel a move halfway and what had not moved is still there.
  * NOTHING IS OVERWRITTEN BY SURPRISE. A name that already exists is a conflict: ask / replace / skip / keep both /
    replace if newer — per job, or "apply to all". Names are compared the way the DESTINATION compares them (Windows and
    the phone's shared storage ignore case), and names the destination cannot hold (a phone file called `a:b?.jpg` on
    Windows) are converted, never failed.
  * A DEAD LINK DOES NOT KILL A JOB. A transient failure retries the file; a vanished device parks the job (`paused`,
    reason `device_offline`) until it is back. A file pulled from the phone to the PC then CONTINUES from the byte it had
    reached (the kept `.opdx-…part` file is checked against the source first); every other combination — an upload to the
    phone cannot append — starts the file again from its beginning. Resuming lives in memory: after the app restarts a
    half file is swept, never trusted.
  * ONE FAILED FILE DOES NOT STOP THE REST. Errors are collected per item; the job completes with its error list.
"""
from .engine import TransferEngine
from .helpers import target_name
from .records import (
    CHANGED_INTERVAL_S, DEVICE_WAIT_S, EMIT_INTERVAL_S, MAX_RECORDED, MAX_SOURCES, MEDIA_EXTENSIONS, POLICIES, RESOLUTIONS, RETRIES,
    RETRY_DELAY_S, TERMINAL, TRANSIENT, Conflict, DirIndex, DirTask, Emit, FileTask, NullStore, ProviderFor, ResumePoint, Store,
    TransferJob, TransferSpec, log,
)

__all__ = [
    "CHANGED_INTERVAL_S", "Conflict", "DEVICE_WAIT_S", "DirIndex", "DirTask", "EMIT_INTERVAL_S", "Emit", "FileTask", "MAX_RECORDED",
    "MAX_SOURCES", "MEDIA_EXTENSIONS", "NullStore", "POLICIES", "ProviderFor", "RESOLUTIONS", "RETRIES", "RETRY_DELAY_S", "ResumePoint",
    "Store", "TERMINAL", "TRANSIENT", "TransferEngine", "TransferJob", "TransferSpec", "log", "target_name",
]

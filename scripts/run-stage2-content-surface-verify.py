#!/usr/bin/env python3
"""
Stage 2 isolated macOS packaged verification runner for `content-surface-child`.

Runs `piwin-stage2-lab.app` (bundle ID `app.piwinwin.desktop.stage2-lab`) under
an isolated temporary `PIWIN_ROOT`, verifies:
  1. Child WebView mount, bounds resize, visibility toggle
  2. Focus handoff (shell <-> content), IME composition blocking, unpersistable-draft blocking
  3. >= 2.05 GiB heavy transcript -> authorized teardown -> OS-confirmed old process retirement -> recreate -> net footprint drop
  4. Fault injection (unexpected WebContent termination) -> native detection -> automatic checkpoint recovery (gen 3)
  5. Real graceful window close -> zero orphan processes (WebContent + piwin-host) & running production piwin.app untouched
"""

import argparse
import ctypes
import datetime
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import time

MIB = 1024 * 1024
STAGE2_BUNDLE_ID = "app.piwinwin.desktop.stage2-lab"

USAGE_FIELDS = """user_time system_time pkg_idle_wkups interrupt_wkups pageins
wired_size resident_size phys_footprint proc_start_abstime proc_exit_abstime
child_user_time child_system_time child_pkg_idle_wkups child_interrupt_wkups
child_pageins child_elapsed_abstime diskio_bytesread diskio_byteswritten
cpu_time_qos_default cpu_time_qos_maintenance cpu_time_qos_background
cpu_time_qos_utility cpu_time_qos_legacy cpu_time_qos_user_initiated
cpu_time_qos_user_interactive billed_system_time serviced_system_time logical_writes
lifetime_max_phys_footprint instructions cycles billed_energy serviced_energy
interval_max_phys_footprint runnable_time""".split()


class ProcessUsage(ctypes.Structure):
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [
        (field, ctypes.c_uint64) for field in USAGE_FIELDS
    ]


LIBPROC = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
LIBPROC.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
LIBPROC.proc_pid_rusage.restype = ctypes.c_int


def sample_rusage(pid: int):
    usage = ProcessUsage()
    if LIBPROC.proc_pid_rusage(pid, 4, ctypes.byref(usage)) != 0:
        return None
    return {
        "footprintBytes": int(usage.phys_footprint),
        "residentBytes": int(usage.resident_size),
        "startClock": str(usage.proc_start_abstime),
    }


def list_processes():
    res = subprocess.run(["/bin/ps", "-axo", "pid=,ppid=,comm="], capture_output=True, text=True, timeout=5)
    out = {}
    for line in res.stdout.splitlines():
        parts = line.strip().split(None, 2)
        if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit():
            out[int(parts[0])] = {"pid": int(parts[0]), "ppid": int(parts[1]), "comm": parts[2]}
    return out


def snapshot_prod_piwin():
    procs = list_processes()
    found = []
    for pid, info in procs.items():
        if "/Applications/piwin.app/" in info["comm"]:
            ru = sample_rusage(pid)
            found.append({"pid": pid, "comm": info["comm"], "startClock": ru["startClock"] if ru else None})
    return sorted(found, key=lambda x: x["pid"])


def clean_stage2_caches():
    home = Path.home()
    for rel in [
        f"Library/WebKit/{STAGE2_BUNDLE_ID}",
        f"Library/Caches/{STAGE2_BUNDLE_ID}",
        f"Library/HTTPStorages/{STAGE2_BUNDLE_ID}",
    ]:
        target = home / rel
        assert STAGE2_BUNDLE_ID in str(target)
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)


def verify_app(app_path: Path):
    plist_path = app_path / "Contents" / "Info.plist"
    with plist_path.open("rb") as f:
        plist = plistlib.load(f)
    bid = plist.get("CFBundleIdentifier")
    if bid != STAGE2_BUNDLE_ID:
        raise SystemExit(f"Refusing to run bundle ID {bid!r} != {STAGE2_BUNDLE_ID!r}")
    return app_path / "Contents" / "MacOS" / plist.get("CFBundleExecutable", "piwin-desktop")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--app",
        type=Path,
        default=Path("apps/desktop/src-tauri/target/release/bundle/macos/piwin-stage2-lab.app"),
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(f"/tmp/piwin-stage2-verify/{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}"),
    )
    parser.add_argument("--target-gib", type=float, default=2.05)
    parser.add_argument("--settle-seconds", type=int, default=10)
    parser.add_argument("--timeout-seconds", type=int, default=240)
    args = parser.parse_args()

    exe_path = verify_app(args.app.resolve())
    clean_stage2_caches()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    piwin_root = args.output_dir / "piwin-root"
    piwin_root.mkdir(parents=True, exist_ok=True)
    report_path = args.output_dir / "stage2-report.json"
    stderr_path = args.output_dir / "stderr.log"

    prod_before = snapshot_prod_piwin()
    print(f"[stage2] prod piwin before: {prod_before}", flush=True)

    env = os.environ.copy()
    env["PIWIN_STAGE2_LAB"] = "1"
    env["PIWIN_ROOT"] = str(piwin_root)
    env["PIWIN_STAGE2_CONFIG_JSON"] = json.dumps({
        "targetGib": args.target_gib,
        "settleSeconds": args.settle_seconds,
        "reportPath": str(report_path),
    })
    env.pop("PIWIN_DESKTOP_BUNDLED", None)

    seen_stage2_pids = {}
    stderr_f = stderr_path.open("w")
    proc = subprocess.Popen([str(exe_path)], env=env, stdout=subprocess.DEVNULL, stderr=stderr_f)
    started = time.monotonic()

    pids_file = piwin_root / "diagnostics" / "memory" / "stage2-pids.json"
    while proc.poll() is None:
        if pids_file.is_file():
            try:
                data = json.loads(pids_file.read_text())
                for key in ("desktop", "host"):
                    item = data.get(key)
                    if isinstance(item, dict) and item.get("pid"):
                        seen_stage2_pids[(int(item["pid"]), item.get("startClock"))] = key
                for wv in data.get("webviews") or []:
                    if wv.get("pid"):
                        seen_stage2_pids[(int(wv["pid"]), wv.get("startClock"))] = wv.get("label")
            except Exception:
                pass
        if time.monotonic() - started > args.timeout_seconds:
            proc.terminate()
            break
        time.sleep(0.5)

    exit_code = proc.wait(timeout=10)
    stderr_f.close()

    # Wait 2s after graceful close and verify ZERO orphan stage2 processes remain alive
    time.sleep(2.0)
    orphans = []
    for (pid, start_clock), role in seen_stage2_pids.items():
        ru = sample_rusage(pid)
        if ru is not None and (start_clock is None or ru["startClock"] == start_clock):
            orphans.append({"pid": pid, "startClock": start_clock, "role": role, "footprintMib": round(ru["footprintBytes"] / MIB, 1)})

    prod_after = snapshot_prod_piwin()
    clean_stage2_caches()

    app_report = json.loads(report_path.read_text()) if report_path.is_file() else {}
    summary = {
        "exitCode": exit_code,
        "ok": bool(app_report.get("ok")) and exit_code == 0 and len(orphans) == 0,
        "trackedStage2ProcessCount": len(seen_stage2_pids),
        "orphansAfterGracefulClose": orphans,
        "prodPiwinUntouched": prod_before == prod_after,
        "reportPath": str(report_path),
        "stderrTail": stderr_path.read_text()[-1500:] if stderr_path.is_file() else "",
        "appReport": app_report,
    }
    summary_path = args.output_dir / "stage2-summary.json"
    summary_path.write_text(json.dumps(summary, indent=2))
    print(f"[stage2] exitCode={exit_code} ok={summary['ok']} orphans={len(orphans)} prodUntouched={summary['prodPiwinUntouched']}", flush=True)
    print(f"[stage2] summary: {summary_path}", flush=True)
    if not summary["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()

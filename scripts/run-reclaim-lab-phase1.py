#!/usr/bin/env python3
"""
Phase 1 macOS packaged WebView reclamation experiment runner.

Runs isolated trials of `piwin-reclaim-lab.app` (bundle ID
`app.piwinwin.desktop.reclaim-lab`, isolated `PIWIN_ROOT` under /tmp) comparing:
  - Group A: unmount content + WKWebsiteDataStore MemoryCache purge + remount
  - Group B: in-place WebView reload()
  - Group C: keep native window + shell + Host; close old child WebView + add_child new WebView

Never touches ~/.piwin or any running `app.piwinwin.desktop` process.
"""

import argparse
import ctypes
import datetime
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import signal
import statistics
import subprocess
import sys
import time

MIB = 1024 * 1024
GIB = 1024 * 1024 * 1024
LAB_BUNDLE_ID = "app.piwinwin.desktop.reclaim-lab"
PROD_BUNDLE_ID = "app.piwinwin.desktop"
BUNDLE_RE = re.compile(r"bundle ID = ([^\s]+)\s*$", re.M)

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
        "lifetimePeakBytes": int(usage.lifetime_max_phys_footprint),
        "startClock": str(usage.proc_start_abstime),
    }


def run_text(args, timeout=5):
    res = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    if res.returncode != 0:
        return ""
    return res.stdout


def list_all_processes():
    out = run_text(["/bin/ps", "-axo", "pid=,ppid=,rss=,comm="], timeout=5)
    procs = {}
    for line in out.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) != 4 or not all(p.isdigit() for p in parts[:3]):
            continue
        pid, ppid, rss_kb = int(parts[0]), int(parts[1]), int(parts[2])
        procs[pid] = {
            "pid": pid,
            "ppid": ppid,
            "psRssBytes": rss_kb * 1024,
            "comm": parts[3],
        }
    return procs


def find_bundle_id(pid: int, cache: dict):
    if pid in cache:
        return cache[pid]
    out = run_text(["/bin/launchctl", "print", f"pid/{pid}"], timeout=3)
    m = BUNDLE_RE.search(out)
    bid = m.group(1) if m else None
    cache[pid] = bid
    return bid


def load_known_lab_pids(piwin_root: Path, known_map: dict):
    pids_file = piwin_root / "diagnostics" / "memory" / "lab-pids.json"
    if not pids_file.is_file():
        return
    try:
        data = json.loads(pids_file.read_text())
    except Exception:
        return
    for wv in data.get("webviews") or []:
        pid = wv.get("pid")
        if isinstance(pid, int) and pid > 0:
            known_map[pid] = {
                "label": wv.get("label"),
                "startClock": wv.get("startClock"),
                "role": "webkit-webcontent",
            }
    for ret in data.get("retired") or []:
        pid = ret.get("pid")
        if isinstance(pid, int) and pid > 0:
            known_map[pid] = {
                "label": ret.get("label"),
                "startClock": ret.get("startClock"),
                "role": "webkit-webcontent",
            }


def snapshot_prod_piwin():
    """Read-only inventory of currently running production piwin.app so we can prove zero interference."""
    procs = list_all_processes()
    found = []
    for pid, info in procs.items():
        if "/Applications/piwin.app/" in info["comm"]:
            ru = sample_rusage(pid)
            found.append({
                "pid": pid,
                "comm": info["comm"],
                "startClock": ru["startClock"] if ru else None,
            })
    return sorted(found, key=lambda x: x["pid"])


def sample_lab_cohort(lab_desktop_pid: int, piwin_root: Path, bundle_cache: dict, known_lab_pids: dict):
    load_known_lab_pids(piwin_root, known_lab_pids)
    procs = list_all_processes()
    selected = {}

    if lab_desktop_pid in procs:
        selected[lab_desktop_pid] = {**procs[lab_desktop_pid], "role": "desktop"}

    # Descendants of lab_desktop_pid (piwin-host, background jobs)
    changed = True
    while changed:
        changed = False
        for pid, info in procs.items():
            if pid not in selected and info["ppid"] in selected:
                role = "host" if "piwin-host" in info["comm"] else "descendant"
                selected[pid] = {**info, "role": role}
                changed = True

    # WebKit helper processes attributed exclusively to LAB_BUNDLE_ID or exact lab-pids.json
    for pid, info in procs.items():
        if pid in selected:
            continue
        if "com.apple.WebKit." not in info["comm"]:
            continue
        known = known_lab_pids.get(pid)
        if known is not None:
            ru = sample_rusage(pid)
            if ru and (known.get("startClock") is None or ru["startClock"] == known.get("startClock")):
                selected[pid] = {
                    **info,
                    "role": known["role"],
                    "webviewLabel": known.get("label"),
                    "attribution": "native-wkwebview-pid",
                }
                continue
        bid = find_bundle_id(pid, bundle_cache)
        if bid == LAB_BUNDLE_ID:
            if "WebContent" in info["comm"]:
                role = "webkit-webcontent"
            elif ".GPU" in info["comm"]:
                role = "webkit-gpu"
            elif ".Networking" in info["comm"]:
                role = "webkit-networking"
            else:
                role = "webkit-other"
            selected[pid] = {**info, "role": role, "bundleId": bid, "attribution": "resource-coalition"}

    # Drop dead pids from bundle_cache periodically
    live_pids = set(procs.keys())
    for stale in [k for k in list(bundle_cache.keys()) if k not in live_pids]:
        del bundle_cache[stale]

    enriched = []
    for pid, info in sorted(selected.items()):
        ru = sample_rusage(pid)
        if ru is not None:
            enriched.append({**info, **ru})

    # System WindowServer snapshot via ps RSS (requires no root privileges)
    ws = None
    for pid, info in procs.items():
        if info["comm"].endswith("/WindowServer"):
            ru = sample_rusage(pid)
            ws = {
                "pid": pid,
                "psRssBytes": info["psRssBytes"],
                **(ru if ru is not None else {}),
            }
            break

    webcontent_sum = sum(p["footprintBytes"] for p in enriched if p["role"] == "webkit-webcontent")
    webkit_all_sum = sum(p["footprintBytes"] for p in enriched if p["role"].startswith("webkit-"))
    total_lab_sum = sum(p["footprintBytes"] for p in enriched)

    return {
        "timestampMs": int(time.time() * 1000),
        "processes": enriched,
        "windowServer": ws,
        "sums": {
            "webcontentBytes": webcontent_sum,
            "webkitAllBytes": webkit_all_sum,
            "totalLabBytes": total_lab_sum,
        },
    }


def capture_footprint_categories(pid: int, dest: Path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        res = subprocess.run(
            ["/usr/bin/footprint", "--swapped", str(pid)],
            capture_output=True,
            text=True,
            timeout=30,
        )
        text = res.stdout + ("\n" + res.stderr if res.stderr else "")
    except subprocess.TimeoutExpired:
        text = "footprint timed out\n"
    dest.write_text(text)

    summary = {"pid": pid, "file": str(dest), "graphics": None, "webkitMalloc": None, "total": None}
    for line in text.splitlines():
        if "Owned physical footprint (unmapped) (graphics)" in line:
            summary["graphics"] = line.strip()
        elif re.search(r"\bWebKit malloc\b", line):
            summary["webkitMalloc"] = line.strip()
        elif re.search(r"\bTOTAL\b", line):
            summary["total"] = line.strip()
    return summary


def clean_lab_webkit_caches():
    """Remove ONLY the isolated lab bundle's WebKit/Cache dirs. Never touches app.piwinwin.desktop."""
    home = Path.home()
    for rel in [
        f"Library/WebKit/{LAB_BUNDLE_ID}",
        f"Library/Caches/{LAB_BUNDLE_ID}",
        f"Library/HTTPStorages/{LAB_BUNDLE_ID}",
    ]:
        target = home / rel
        assert PROD_BUNDLE_ID != LAB_BUNDLE_ID and LAB_BUNDLE_ID in str(target)
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)


def verify_lab_app_bundle(app_path: Path):
    plist_path = app_path / "Contents" / "Info.plist"
    if not plist_path.is_file():
        raise SystemExit(f"Info.plist missing in {app_path}")
    with plist_path.open("rb") as f:
        plist = plistlib.load(f)
    bid = plist.get("CFBundleIdentifier")
    if bid != LAB_BUNDLE_ID:
        raise SystemExit(f"Refusing to launch app with bundle ID {bid!r} != {LAB_BUNDLE_ID!r}")
    exe_name = plist.get("CFBundleExecutable", "piwin-desktop")
    exe_path = app_path / "Contents" / "MacOS" / exe_name
    if not exe_path.is_file():
        raise SystemExit(f"Executable missing: {exe_path}")
    return exe_path


def run_single_trial(
    exe_path: Path,
    run_dir: Path,
    trial_id: str,
    group: str,
    workload: str,
    target_gib: float,
    clear_process_cache_in_c: bool,
    wk_close_before_drop_in_c: bool,
    sample_seconds: list[int],
    unload_window_ms: int,
    max_load_build_seconds: int,
    timeout_seconds: int,
):
    clean_lab_webkit_caches()
    trial_dir = run_dir / trial_id
    piwin_root = trial_dir / "piwin-root"
    piwin_root.mkdir(parents=True, exist_ok=True)
    report_path = trial_dir / "app-report.json"
    samples_path = trial_dir / "external-samples.jsonl"
    stderr_path = trial_dir / "app-stderr.log"

    lab_config = {
        "trialId": trial_id,
        "group": group,
        "workload": workload,
        "targetGib": target_gib,
        "clearProcessCacheInC": clear_process_cache_in_c,
        "wkCloseBeforeDropInC": wk_close_before_drop_in_c,
        "unloadWindowMs": unload_window_ms,
        "sampleSeconds": sample_seconds,
        "reportPath": str(report_path),
        "maxLoadBuildSeconds": max_load_build_seconds,
    }

    env = os.environ.copy()
    env["PIWIN_ROOT"] = str(piwin_root)
    env["PIWIN_LAB_CONFIG_JSON"] = json.dumps(lab_config)
    env.pop("PIWIN_DESKTOP_BUNDLED", None)

    print(
        f"\n[trial {trial_id}] starting group={group} workload={workload} "
        f"target={target_gib:.2f}GiB clearCacheC={clear_process_cache_in_c} wkCloseC={wk_close_before_drop_in_c}",
        flush=True,
    )

    stderr_f = stderr_path.open("w")
    proc = subprocess.Popen(
        [str(exe_path)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=stderr_f,
    )

    bundle_cache: dict = {}
    known_lab_pids: dict = {}
    pre_footprint_captured = False
    post_footprint_captured = False
    footprints = {}
    samples = []
    started = time.monotonic()

    with samples_path.open("w") as sf:
        while True:
            ret = proc.poll()
            cohort = sample_lab_cohort(proc.pid, piwin_root, bundle_cache, known_lab_pids)
            samples.append(cohort)
            sf.write(json.dumps(cohort) + "\n")
            sf.flush()

            # Inspect intermediate app report to trigger footprint --swapped at exact pre-action & T+60s
            if report_path.is_file():
                try:
                    app_rep = json.loads(report_path.read_text())
                except Exception:
                    app_rep = None
                if isinstance(app_rep, dict):
                    if not pre_footprint_captured and app_rep.get("actionStartedAtMs"):
                        pre_wvs = app_rep.get("preAction", {}).get("webviews", [])
                        content_wv = next((w for w in pre_wvs if w.get("label", "").startswith("content-gen-")), None)
                        if content_wv and content_wv.get("pid"):
                            pre_footprint_captured = True
                            footprints["preAction"] = capture_footprint_categories(
                                int(content_wv["pid"]),
                                trial_dir / "footprint-pre-action.txt",
                            )
                            print(
                                f"  [trial {trial_id}] pre-action footprint captured pid={content_wv['pid']}: "
                                f"{footprints['preAction'].get('total')}",
                                flush=True,
                            )
                    if not post_footprint_captured and isinstance(app_rep.get("checkpoints"), list):
                        last_sec = sample_seconds[-1]
                        if any(c.get("targetSec") == last_sec for c in app_rep["checkpoints"]):
                            post_footprint_captured = True
                            last_cp = app_rep["checkpoints"][-1]["snapshot"]
                            content_wv = next(
                                (w for w in last_cp.get("webviews", []) if w.get("label", "").startswith("content-gen-")),
                                None,
                            )
                            if content_wv and content_wv.get("pid"):
                                footprints["postRestoreFinal"] = capture_footprint_categories(
                                    int(content_wv["pid"]),
                                    trial_dir / f"footprint-post-T{last_sec}s.txt",
                                )
                                print(
                                    f"  [trial {trial_id}] T+{last_sec}s footprint captured pid={content_wv['pid']}: "
                                    f"{footprints['postRestoreFinal'].get('total')}",
                                    flush=True,
                                )
                            # Also capture any still-alive retired process for forensic proof
                            for idx, retired in enumerate(last_cp.get("retired", [])):
                                if retired.get("stillAlive") and retired.get("pid"):
                                    footprints[f"retiredStillAlive_{idx}"] = capture_footprint_categories(
                                        int(retired["pid"]),
                                        trial_dir / f"footprint-retired-alive-{idx}.txt",
                                    )

            if ret is not None:
                break
            if time.monotonic() - started > timeout_seconds:
                print(f"  [trial {trial_id}] TIMEOUT after {timeout_seconds}s, terminating lab process", flush=True)
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                break
            time.sleep(1.0)

    stderr_f.close()

    # Wait briefly and verify no lingering lab processes exist
    time.sleep(1.0)
    lingering = sample_lab_cohort(proc.pid, piwin_root, bundle_cache, known_lab_pids)["processes"]
    for p in lingering:
        try:
            os.kill(p["pid"], signal.SIGTERM)
        except OSError:
            pass

    app_report = {}
    if report_path.is_file():
        try:
            app_report = json.loads(report_path.read_text())
        except Exception as exc:
            app_report = {"parseError": str(exc)}

    # Derive peak overlap & old-process exit timing from external 1s samples
    action_start_ms = app_report.get("actionStartedAtMs")
    pre_content = next(
        (w for w in app_report.get("preAction", {}).get("webviews", []) if w.get("label", "").startswith("content-gen-")),
        None,
    )
    old_pid = pre_content.get("pid") if pre_content else None
    old_clock = pre_content.get("startClock") if pre_content else None

    transition_samples = [s for s in samples if action_start_ms and s["timestampMs"] >= action_start_ms]
    peak_webcontent_bytes = max((s["sums"]["webcontentBytes"] for s in transition_samples), default=None)
    peak_total_lab_bytes = max((s["sums"]["totalLabBytes"] for s in transition_samples), default=None)

    old_pid_exited_at_ms = None
    old_pid_ever_seen_after_action = False
    if old_pid is not None and action_start_ms:
        for s in transition_samples:
            alive_now = any(
                p["pid"] == old_pid and (old_clock is None or p["startClock"] == old_clock)
                for p in s["processes"]
            )
            if alive_now:
                old_pid_ever_seen_after_action = True
            elif old_pid_exited_at_ms is None:
                old_pid_exited_at_ms = s["timestampMs"]

    # WindowServer delta between pre-action and final sample
    ws_pre = next(
        (s["windowServer"] for s in reversed(samples) if action_start_ms and s["timestampMs"] <= action_start_ms and s["windowServer"]),
        None,
    )
    ws_final = next((s["windowServer"] for s in reversed(samples) if s["windowServer"]), None)

    trial_summary = {
        "trialId": trial_id,
        "group": group,
        "workload": workload,
        "clearProcessCacheInC": clear_process_cache_in_c,
        "exitCode": proc.returncode,
        "ok": bool(app_report.get("ok")),
        "appReportPath": str(report_path),
        "externalSamplesPath": str(samples_path),
        "footprints": footprints,
        "externalAnalysis": {
            "sampleCount": len(samples),
            "peakTransitionWebcontentBytes": peak_webcontent_bytes,
            "peakTransitionTotalLabBytes": peak_total_lab_bytes,
            "oldContentPid": old_pid,
            "oldContentStartClock": old_clock,
            "oldPidExitedDuringObservation": old_pid_exited_at_ms is not None,
            "oldPidExitLatencySec": (
                round((old_pid_exited_at_ms - action_start_ms) / 1000.0, 2)
                if (old_pid_exited_at_ms is not None and action_start_ms)
                else None
            ),
            "oldPidSeenAfterAction": old_pid_ever_seen_after_action,
            "windowServerPre": ws_pre,
            "windowServerFinal": ws_final,
        },
        "appSummary": {
            "loadBuild": app_report.get("loadBuild"),
            "preAction": app_report.get("preAction"),
            "restore": app_report.get("restore"),
            "checkpoints": app_report.get("checkpoints"),
            "invariants": app_report.get("invariants"),
            "actionMeta": {
                k: v
                for k, v in (app_report.get("actionMeta") or {}).items()
                if k in (
                    "purgeRes",
                    "reloadRes",
                    "closeRes",
                    "createRes",
                    "protectionWindowMs",
                    "createToFirstFrameMs",
                    "totalReloadToFirstFrameMs",
                )
            },
            "errors": app_report.get("errors"),
        },
    }
    (trial_dir / "trial-summary.json").write_text(json.dumps(trial_summary, indent=2))
    return trial_summary


def mib(val):
    return round(val / MIB, 1) if isinstance(val, (int, float)) else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--app",
        type=Path,
        default=Path("apps/desktop/src-tauri/target/release/bundle/macos/piwin-reclaim-lab.app"),
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(f"/tmp/piwin-reclaim-lab-phase1/{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}"),
    )
    parser.add_argument("--trials", type=int, default=3, help="Trials per group for primary chat workload")
    parser.add_argument("--target-gib", type=float, default=2.05)
    parser.add_argument("--unload-window-ms", type=int, default=2000)
    parser.add_argument("--max-load-build-seconds", type=int, default=150)
    parser.add_argument("--timeout-seconds", type=int, default=320)
    parser.add_argument("--sample-seconds", default="2,10,30,60")
    parser.add_argument("--groups", default="A,B,C")
    parser.add_argument("--workloads", default="chat,browser-artifact")
    parser.add_argument("--browser-artifact-trials", type=int, default=1)
    parser.add_argument("--include-c-clear-cache", action="store_true")
    parser.add_argument("--wk-close-in-c", action="store_true")
    parser.add_argument("--clear-cache-in-c", action="store_true")
    args = parser.parse_args()

    if sys.platform != "darwin":
        raise SystemExit("macOS only")

    exe_path = verify_lab_app_bundle(args.app.resolve())
    sample_seconds = [int(x.strip()) for x in args.sample_seconds.split(",") if x.strip()]
    groups = [g.strip().upper() for g in args.groups.split(",") if g.strip()]
    workloads = [w.strip() for w in args.workloads.split(",") if w.strip()]

    args.output_dir.mkdir(parents=True, exist_ok=True)
    prod_before = snapshot_prod_piwin()
    print(f"[reclaim-lab] production piwin snapshot before: {prod_before}", flush=True)

    results = []
    for workload in workloads:
        n_trials = args.trials if workload == "chat" else args.browser_artifact_trials
        for group in groups:
            for idx in range(1, n_trials + 1):
                suffix = "-wkclose" if (group == "C" and args.wk_close_in_c) else ""
                trial_id = f"{workload}-{group}{suffix}-run{idx}"
                res = run_single_trial(
                    exe_path=exe_path,
                    run_dir=args.output_dir,
                    trial_id=trial_id,
                    group=group,
                    workload=workload,
                    target_gib=args.target_gib,
                    clear_process_cache_in_c=args.clear_cache_in_c if group == "C" else False,
                    wk_close_before_drop_in_c=args.wk_close_in_c if group == "C" else False,
                    sample_seconds=sample_seconds,
                    unload_window_ms=args.unload_window_ms,
                    max_load_build_seconds=args.max_load_build_seconds,
                    timeout_seconds=args.timeout_seconds,
                )
                results.append(res)

            if group == "C" and args.include_c_clear_cache:
                trial_id = f"{workload}-C-clearcache-run1"
                res = run_single_trial(
                    exe_path=exe_path,
                    run_dir=args.output_dir,
                    trial_id=trial_id,
                    group="C",
                    workload=workload,
                    target_gib=args.target_gib,
                    clear_process_cache_in_c=True,
                    wk_close_before_drop_in_c=False,
                    sample_seconds=sample_seconds,
                    unload_window_ms=args.unload_window_ms,
                    max_load_build_seconds=args.max_load_build_seconds,
                    timeout_seconds=args.timeout_seconds,
                )
                results.append(res)

    prod_after = snapshot_prod_piwin()
    print(f"\n[reclaim-lab] production piwin snapshot after:  {prod_after}", flush=True)
    clean_lab_webkit_caches()

    # Aggregate median summary per (workload, group, clearProcessCacheInC)
    grouped = {}
    for r in results:
        key = f"{r['workload']}:{r['group']}{'+clearCache' if r['clearProcessCacheInC'] else ''}"
        grouped.setdefault(key, []).append(r)

    summary_rows = {}
    for key, items in grouped.items():
        pre_vals = []
        t60_vals = []
        t2_vals = []
        t10_vals = []
        t30_vals = []
        first_frames = []
        for it in items:
            pre_wvs = (it["appSummary"].get("preAction") or {}).get("webviews") or []
            pre_c = next((w for w in pre_wvs if w.get("label", "").startswith("content-gen-")), None)
            if pre_c and pre_c.get("footprintBytes"):
                pre_vals.append(pre_c["footprintBytes"])
            cps = it["appSummary"].get("checkpoints") or []
            for cp in cps:
                wvs = (cp.get("snapshot") or {}).get("webviews") or []
                c = next((w for w in wvs if w.get("label", "").startswith("content-gen-")), None)
                if not c or not c.get("footprintBytes"):
                    continue
                sec = cp.get("targetSec")
                if sec == 2:
                    t2_vals.append(c["footprintBytes"])
                elif sec == 10:
                    t10_vals.append(c["footprintBytes"])
                elif sec == 30:
                    t30_vals.append(c["footprintBytes"])
                elif sec == sample_seconds[-1]:
                    t60_vals.append(c["footprintBytes"])
            ff = (it["appSummary"].get("restore") or {}).get("firstMeaningfulFrameMs")
            if isinstance(ff, (int, float)):
                first_frames.append(ff)

        summary_rows[key] = {
            "count": len(items),
            "okCount": sum(1 for it in items if it["ok"]),
            "medianPreMib": mib(statistics.median(pre_vals)) if pre_vals else None,
            "medianT2Mib": mib(statistics.median(t2_vals)) if t2_vals else None,
            "medianT10Mib": mib(statistics.median(t10_vals)) if t10_vals else None,
            "medianT30Mib": mib(statistics.median(t30_vals)) if t30_vals else None,
            "medianFinalMib": mib(statistics.median(t60_vals)) if t60_vals else None,
            "medianFirstFrameMs": round(statistics.median(first_frames), 1) if first_frames else None,
            "oldExitedCount": sum(
                1 for it in items if it["externalAnalysis"].get("oldPidExitedDuringObservation")
            ),
        }

    master = {
        "finishedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "appPath": str(exe_path),
        "outputDir": str(args.output_dir),
        "prodPiwinBefore": prod_before,
        "prodPiwinAfter": prod_after,
        "prodPiwinUntouched": prod_before == prod_after,
        "summary": summary_rows,
        "trials": results,
    }
    master_path = args.output_dir / "master-summary.json"
    master_path.write_text(json.dumps(master, indent=2))
    print(f"\n[reclaim-lab] DONE. Master summary: {master_path}", flush=True)
    print(json.dumps(summary_rows, indent=2), flush=True)


if __name__ == "__main__":
    main()

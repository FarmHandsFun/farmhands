"""CLI.
  uv run python -m farmsim run --scenario base --players 1000 --days 90
  uv run python -m farmsim suite --players 1000 --days 90 --seeds 3
  uv run python -m farmsim scale --days 60
"""
import argparse
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .sim import SCENARIOS, run_job as _run

RESULTS = Path(__file__).resolve().parents[1] / "results"




def _print(res: dict) -> None:
    mark = "PASS" if res["pass"] else "FAIL"
    print(f"\n[{mark}] {res['scenario']}  players={res['players_final']} days={res['days']} ({res['seconds']}s)")
    for k, c in res["checks"].items():
        tag = "ok " if c["pass"] else ("-- " if c.get("advisory") else "XX ")
        print(f"   {tag} {k:32s} {c['detail']}{'  (advisory)' if c.get('advisory') else ''}")
    print(f"   bundles: {[(b['project'][:5], b['bundle'], b['days']) for b in res['bundles']]}")
    print(f"   final: {res['final']}")
    print(f"   faucets(28d): {res['last28_faucets']}")
    print(f"   sinks(28d):   {res['last28_sinks']}")
    print(f"   market: {res['market']}")


def main() -> None:
    ap = argparse.ArgumentParser(prog="farmsim")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--scenario", default="base", choices=sorted(SCENARIOS))
    r.add_argument("--players", type=int, default=1000)
    r.add_argument("--days", type=int, default=90)
    r.add_argument("--seed", type=int, default=1)
    s = sub.add_parser("suite")
    s.add_argument("--players", type=int, default=1000)
    s.add_argument("--days", type=int, default=90)
    s.add_argument("--seeds", type=int, default=2)
    s.add_argument("--only", nargs="*")
    cal = sub.add_parser("calibrate")
    cal.add_argument("--players", type=int, default=1000)
    cal.add_argument("--days", type=int, default=90)
    cal.add_argument("--rounds", type=int, default=4)
    cal.add_argument("--mixes", nargs="*", default=["base"])
    cal.add_argument("--keep", nargs="*", default=["foundation"], help="bundles whose κ is left untouched")
    sc = sub.add_parser("scale")
    sc.add_argument("--days", type=int, default=60)
    sc.add_argument("--sizes", type=int, nargs="*", default=[100, 1000, 10000])
    a = ap.parse_args()
    RESULTS.mkdir(exist_ok=True)

    if a.cmd == "run":
        res = _run((a.scenario, a.players, a.days, a.seed))
        _print(res)
        (RESULTS / f"{a.scenario}_{a.players}_{a.days}_s{a.seed}.json").write_text(json.dumps(res, indent=1))
        return

    if a.cmd == "calibrate":
        from .sim import calibrate_pessimistic
        from .catalog import CATALOG_DIR
        kappa = calibrate_pessimistic(a.players, a.days, a.rounds, mixes=tuple(a.mixes))
        path = CATALOG_DIR / "projects.json"
        data = json.loads(path.read_text())
        for proj in data["projects"]:
            for b in proj["bundles"]:
                if b["key"] in a.keep:
                    continue
                vals = {item: round(kappa[(proj["key"], b["key"], item)], 4)
                        for item in b["items"] if (proj["key"], b["key"], item) in kappa}
                if vals:
                    b["kappa"] = vals
        path.write_text(json.dumps(data, indent=1))
        print(f"wrote κ to {path}")
        return

    if a.cmd == "suite":
        jobs = [(n, a.players, a.days, seed) for n in (a.only or SCENARIOS) for seed in range(1, a.seeds + 1)]
    else:
        jobs = [("base", n, a.days, 1) for n in a.sizes]
    with ProcessPoolExecutor(max_workers=min(len(jobs), os.cpu_count() or 4)) as ex:
        results = list(ex.map(_run, jobs))
    for res, job in zip(results, jobs):
        _print(res)
        (RESULTS / f"{job[0]}_{job[1]}_{job[2]}_s{job[3]}.json").write_text(json.dumps(res, indent=1))
    passed = sum(r["pass"] for r in results)
    print(f"\n{passed}/{len(results)} runs passed every check")


if __name__ == "__main__":
    main()

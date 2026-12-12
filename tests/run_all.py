"""Run every backend test. Used by GitHub Actions before each deploy (a failing test stops the deploy).

    python tests/run_all.py            # all tests
    python tests/run_all.py radar      # only tests whose name contains 'radar'

Each test was written to run from a scratch folder; this runner copies it into a temporary folder,
points it at this repository's backend/ and tests/ folders, and runs it on its own.
"""
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(os.path.dirname(HERE), "backend")
OK_MARKERS = (" OK", "ALL PASS", "dates ok")


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else ""
    tests = sorted(f for f in os.listdir(HERE) if f.startswith("test_") and f.endswith(".py") and only in f)
    failed = []
    with tempfile.TemporaryDirectory() as tmp:
        for name in os.listdir(HERE):
            if name.endswith(".py") and name != "run_all.py":
                src = open(os.path.join(HERE, name)).read()
                src = (src.replace("/home/claude/marketwisdom/backend", BACKEND)
                          .replace("/home/claude/mwtest/runs/", tmp + "/runs/")
                          .replace("/home/claude/mwtest", tmp))
                open(os.path.join(tmp, name), "w").write(src)
        os.makedirs(os.path.join(tmp, "runs"), exist_ok=True)
        for t in tests:
            os.makedirs(os.path.join(tmp, "runs", t[5:-3]), exist_ok=True)
        env = dict(os.environ, MW_NO_POLLERS="1", PYTHONPATH=BACKEND + os.pathsep + tmp, MW_EOD_CACHE=os.path.join(tmp, "eod.pkl"))
        for t in tests:
            t0 = time.time()
            p = subprocess.run([sys.executable, os.path.join(tmp, t)], cwd=tmp, env=env, capture_output=True, text=True, timeout=900)
            out = (p.stdout or "") + (p.stderr or "")
            ok = p.returncode == 0 and any(m in out for m in OK_MARKERS)
            print("%-24s %s  (%.0fs)" % (t, "PASS" if ok else "FAIL", time.time() - t0), flush=True)
            if not ok:
                failed.append(t)
                print("\n".join(out.strip().splitlines()[-25:]), flush=True)
    print("\n%d passed, %d failed" % (len(tests) - len(failed), len(failed)))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

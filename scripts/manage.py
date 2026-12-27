#!/usr/bin/env python3
"""一键初始化、重置或启动演示服务（仅依赖 Python 标准库）。

用法：
  python scripts/manage.py init
  python scripts/manage.py reset
  python scripts/manage.py start --host 127.0.0.1 --port 8000 --db data/edu.db
  python scripts/manage.py check
"""
from __future__ import annotations

import py_compile
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] not in {"init", "reset", "start", "check"}:
        print(__doc__.strip())
        return 2
    action, extra = sys.argv[1], sys.argv[2:]
    if action == "check":
        for path in sorted((ROOT / "backend").rglob("*.py")):
            py_compile.compile(str(path), doraise=True)
        print("Python syntax OK")
        return 0
    app_args = list(extra)
    if "--db" not in app_args:
        app_args += ["--db", "data/edu.db"]
    if action in {"init", "reset"}:
        app_args.append(f"--{action}")
    Path(ROOT / "data").mkdir(exist_ok=True)
    return subprocess.call(
        [sys.executable, "-B", "-X", "utf8", str(ROOT / "backend" / "app.py"), *app_args],
        cwd=ROOT,
    )


if __name__ == "__main__":
    raise SystemExit(main())

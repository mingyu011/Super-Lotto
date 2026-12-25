#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
通过 Supabase Management API 执行 schema.sql / seed_draws.sql。

需要 Personal Access Token（sbp_...），不是前端的 Publishable key。
把 token 放在本机环境变量或 Super Lotto/.env.local：

    SUPABASE_ACCESS_TOKEN=sbp_...
    SUPABASE_PROJECT_REF=gndiikuzggsslcrfxvmk

然后运行：

    python scripts/apply_sql.py
    python scripts/apply_sql.py --dry-run

注意：PAT 是账号级/项目级高权限凭据，不要提交到 Git，也不要在聊天里明文粘贴。
用完后请到 Supabase Account → Access Tokens 撤销。
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env.local"
DEFAULT_REF = "gndiikuzggsslcrfxvmk"
API_BASE = "https://api.supabase.com"


def load_env_file():
    if not ENV_FILE.exists():
        return
    for raw_line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and value:
            os.environ.setdefault(key, value)


def run_query(token, ref, sql):
    url = f"{API_BASE}/v1/projects/{urllib.parse.quote(ref)}/database/query"
    payload = json.dumps({"query": sql}).encode("utf-8")
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=180) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def main():
    load_env_file()
    token = os.environ.get("SUPABASE_ACCESS_TOKEN", "").strip()
    ref = (
        os.environ.get("SUPABASE_PROJECT_REF", "").strip()
        or DEFAULT_REF
    )
    dry_run = "--dry-run" in sys.argv

    files = [
        ROOT / "supabase" / "schema.sql",
        ROOT / "supabase" / "seed_draws.sql",
    ]
    if "--schema-only" in sys.argv:
        files = files[:1]
    elif "--seed-only" in sys.argv:
        files = files[1:]

    for file_path in files:
        if not file_path.exists():
            print(f"文件不存在: {file_path}", file=sys.stderr)
            return 1

    if dry_run:
        print(f"Supabase project ref: {ref}")
        print(f"Management API: {API_BASE}/v1/projects/{ref}/database/query")
        for file_path in files:
            sql = file_path.read_text(encoding="utf-8")
            print(f"将执行 {file_path.name}: {len(sql)} 字符")
        print("未发送请求（--dry-run）")
        return 0

    if not token:
        print(
            "缺少 SUPABASE_ACCESS_TOKEN。\n"
            "请创建 Supabase Personal Access Token（sbp_...，需 Database read/write），\n"
            "写入 Super Lotto/.env.local：\n"
            "  SUPABASE_ACCESS_TOKEN=sbp_...\n"
            f"  SUPABASE_PROJECT_REF={ref}\n"
            "然后重新运行：python scripts/apply_sql.py",
            file=sys.stderr,
        )
        return 2

    print(f"目标 Supabase 项目：{ref}")
    for file_path in files:
        sql = file_path.read_text(encoding="utf-8")
        print(f"正在执行 {file_path.name}（{len(sql)} 字符）...")
        try:
            status, body = run_query(token, ref, sql)
            print(f"  HTTP {status}: {body[:300]}")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")
            print(f"  HTTP {exc.code}: {detail[:800]}", file=sys.stderr)
            print(
                "请确认 PAT 有 Database read/write 权限；如果 Management API 不可用，"
                "请改用 Supabase SQL Editor 手动执行文件。",
                file=sys.stderr,
            )
            return 1
        except Exception as exc:  # noqa: BLE001
            print(f"  执行失败: {exc}", file=sys.stderr)
            return 1

    print("SQL 执行完成。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

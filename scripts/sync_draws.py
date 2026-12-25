#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
每周同步大乐透开奖数据、结算购买记录、发送开奖邮件。

GitHub Actions 会注入：
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
以及可选的邮件通知配置：
  SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM, SITE_URL

本地调试：
  python scripts/sync_draws.py --dry-run
"""

import json
import os
import smtplib
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage
from html import escape

API_URL = "https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry"
GAME_NO = "85"
PAGE_SIZE = 100
TIMEOUT = 30


# ---------------------------------------------------------------------------
# 官方开奖接口
# ---------------------------------------------------------------------------
def parse_number(value):
    if value is None:
        return None
    text = str(value).strip().replace(",", "").replace("，", "")
    if text in ("", "-", "--", "---", "—", "null", "None"):
        return None
    try:
        return int(text)
    except ValueError:
        try:
            return float(text)
        except ValueError:
            return None


def normalize_level(name):
    return (name or "").replace("（", "(").replace("）", ")").strip()


def fetch_latest():
    url = (
        f"{API_URL}?gameNo={GAME_NO}&provinceId=0&pageSize={PAGE_SIZE}"
        "&isVerify=1&pageNo=1"
    )
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/131.0.0.0 Safari/537.36"
        ),
        "Referer": "https://www.lottery.gov.cn/",
        "Accept": "application/json, text/javascript, */*; q=0.01",
    }
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        raw = resp.read()
    payload = json.loads(raw.decode("utf-8"))
    if not payload.get("success"):
        raise RuntimeError(payload.get("errorMessage") or "官方接口返回失败")
    return payload["value"]["list"]


def parse_draw(item):
    issue = str(item.get("lotteryDrawNum") or "").strip()
    draw_date = str(item.get("lotteryDrawTime") or "").strip().split(" ")[0]
    nums = [int(x) for x in str(item.get("lotteryDrawResult") or "").split()]
    if len(nums) != 7:
        raise ValueError(f"期号 {issue} 的开奖号码格式异常: {item.get('lotteryDrawResult')}")

    prize_levels = {}
    for prize in item.get("prizeLevelList") or []:
        name = normalize_level(prize.get("prizeLevel"))
        if name:
            prize_levels[name] = {
                "count": parse_number(prize.get("stakeCount")),
                "amount": parse_number(prize.get("stakeAmount")),
            }

    return {
        "issue": issue,
        "draw_date": draw_date,
        "front": nums[:5],
        "back": nums[5:],
        "first_count": parse_number((prize_levels.get("一等奖") or {}).get("count")),
        "first_amount": parse_number((prize_levels.get("一等奖") or {}).get("amount")),
        "second_count": parse_number((prize_levels.get("二等奖") or {}).get("count")),
        "second_amount": parse_number((prize_levels.get("二等奖") or {}).get("amount")),
        "pool": parse_number(item.get("poolBalanceAfterdraw")),
        "sales": parse_number(item.get("totalSaleAmount")),
        "prize_levels": prize_levels,
    }


# ---------------------------------------------------------------------------
# Supabase REST
# ---------------------------------------------------------------------------
def supabase_env():
    base_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base_url or not service_key:
        raise RuntimeError("缺少 SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY")
    return base_url, service_key


def supabase_request(method, path, body=None, prefer=None):
    base_url, service_key = supabase_env()
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        raw = resp.read().decode("utf-8", "replace")
        return resp.status, raw


def supabase_json(path):
    _, raw = supabase_request("GET", path)
    return json.loads(raw) if raw.strip() else []


def upsert_draws(rows):
    return supabase_request(
        "POST",
        "/rest/v1/draws?on_conflict=issue",
        body=rows,
        prefer="resolution=merge-duplicates,return=minimal",
    )[0]


def get_recent_draws(limit=300):
    rows = supabase_json(
        "/rest/v1/draws?"
        "select=issue,draw_date,front,back,first_amount,second_amount,pool,prize_levels"
        f"&order=draw_date.desc&limit={limit}"
    )
    return list(reversed(rows))


def get_unsettled_purchases():
    return supabase_json(
        "/rest/v1/purchases?"
        "select=id,user_id,front,back,created_at"
        "&status=eq.pending&draw_issue=is.null&order=created_at.asc&limit=1000"
    )


def update_purchase(purchase_id, patch):
    quoted = urllib.parse.quote(str(purchase_id), safe="")
    return supabase_request(
        "PATCH",
        f"/rest/v1/purchases?id=eq.{quoted}",
        body=patch,
        prefer="return=minimal",
    )[0]


def get_purchases_to_notify():
    return supabase_json(
        "/rest/v1/purchases?"
        "select=id,user_id,draw_issue,model,train_range,front,back,status,"
        "prize_level,prize_amount,created_at"
        "&notified_at=is.null&draw_issue=not.is.null&order=created_at.asc&limit=1000"
    )


def get_profiles():
    return supabase_json("/rest/v1/profiles?select=id,email,nickname")


def build_auto_login_url(site_url, hashed_token):
    parts = urllib.parse.urlsplit(site_url)
    query = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    query = [(key, value) for key, value in query if key not in ("login_token", "tab")]
    query.extend([("login_token", hashed_token), ("tab", "tickets")])
    path = parts.path or "/"
    return urllib.parse.urlunsplit(
        (parts.scheme, parts.netloc, path, urllib.parse.urlencode(query), "")
    )


def generate_auto_login_url(email, site_url):
    """用 service_role 生成一次性登录 token，返回指向“我的彩票”的链接。"""
    if not site_url:
        return ""
    try:
        _, raw = supabase_request(
            "POST",
            "/auth/v1/admin/generate_link",
            body={"type": "magiclink", "email": email, "redirect_to": site_url},
        )
        payload = json.loads(raw) if raw.strip() else {}
    except Exception as exc:  # noqa: BLE001
        print(f"生成自动登录链接失败（{email}）：{exc}", file=sys.stderr)
        return ""
    properties = payload.get("properties") if isinstance(payload.get("properties"), dict) else payload
    token = (properties or {}).get("hashed_token")
    if token:
        return build_auto_login_url(site_url, token)
    return (properties or {}).get("action_link") or ""


# ---------------------------------------------------------------------------
# 中奖判断（2026-01-31 起执行的七个奖级规则）
# ---------------------------------------------------------------------------
PRIZE_CONDITIONS = {
    (5, 2): "一等奖",
    (5, 1): "二等奖",
    (5, 0): "三等奖",
    (4, 2): "三等奖",
    (4, 1): "四等奖",
    (4, 0): "五等奖",
    (3, 2): "五等奖",
    (3, 1): "六等奖",
    (2, 2): "六等奖",
    (3, 0): "七等奖",
    (2, 1): "七等奖",
    (1, 2): "七等奖",
    (0, 2): "七等奖",
}

FIXED_PRIZES = {
    "三等奖": (5000, 6666),
    "四等奖": (300, 380),
    "五等奖": (150, 200),
    "六等奖": (15, 18),
    "七等奖": (5, 7),
}


def to_int_list(value):
    if isinstance(value, list):
        return [int(x) for x in value]
    if isinstance(value, str):
        text = value.strip().strip("{}")
        return [int(x) for x in text.split(",") if x.strip()]
    return []


def determine_prize(front_hits, back_hits):
    return PRIZE_CONDITIONS.get((front_hits, back_hits))


def draw_sale_end(draw):
    # 每期 21:00 停售（北京时间）。
    return datetime.fromisoformat(f"{draw['draw_date']}T21:00:00+08:00")


def parse_timestamp(value):
    text = str(value)
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def prize_amount_for(draw, level):
    if level == "一等奖":
        return draw.get("first_amount")
    if level == "二等奖":
        return draw.get("second_amount")

    levels = draw.get("prize_levels") or {}
    if isinstance(levels, str):
        try:
            levels = json.loads(levels)
        except json.JSONDecodeError:
            levels = {}
    if not isinstance(levels, dict):
        levels = {}
    entry = levels.get(level) or {}
    amount = entry.get("amount") if isinstance(entry, dict) else None
    if amount is not None:
        return amount

    pool = draw.get("pool") or 0
    high_pool = float(pool) >= 800_000_000
    pair = FIXED_PRIZES.get(level)
    if not pair:
        return None
    return pair[1] if high_pool else pair[0]


def settle_purchases():
    draws = get_recent_draws()
    purchases = get_unsettled_purchases()
    if not purchases:
        print("没有待结算的购买记录")
        return

    settled = 0
    for purchase in purchases:
        bought_at = parse_timestamp(purchase["created_at"])
        target = None
        for draw in draws:
            if bought_at < draw_sale_end(draw):
                target = draw
                break
        if target is None:
            continue

        front = set(to_int_list(purchase["front"]))
        back = set(to_int_list(purchase["back"]))
        front_hits = len(front & set(to_int_list(target["front"])))
        back_hits = len(back & set(to_int_list(target["back"])))
        level = determine_prize(front_hits, back_hits)
        status = "won" if level else "lost"
        amount = prize_amount_for(target, level) if level else None

        update_purchase(
            purchase["id"],
            {
                "draw_issue": target["issue"],
                "status": status,
                "prize_level": level,
                "prize_amount": amount,
            },
        )
        settled += 1
        print(
            f"结算：期号 {target['issue']} / {purchase['id']} / "
            f"{front_hits}+{back_hits} / {status} / {level or '-'}"
        )

    print(f"结算完成：{settled} 条")


# ---------------------------------------------------------------------------
# 开奖邮件通知
# ---------------------------------------------------------------------------
def smtp_config():
    return {
        "host": os.environ.get("SMTP_HOST", "").strip(),
        "port": int(os.environ.get("SMTP_PORT", "465") or "465"),
        "user": os.environ.get("SMTP_USER", "").strip(),
        "password": os.environ.get("SMTP_PASSWORD", ""),
        "from": os.environ.get("EMAIL_FROM", "").strip(),
        "site_url": os.environ.get("SITE_URL", "").strip(),
    }


def send_email(config, to_email, subject, text_body, html_body):
    message = EmailMessage()
    message["From"] = config["from"]
    message["To"] = to_email
    message["Subject"] = subject
    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    if config["port"] == 465:
        server = smtplib.SMTP_SSL(config["host"], config["port"], context=context, timeout=30)
    else:
        server = smtplib.SMTP(config["host"], config["port"], timeout=30)
        server.starttls(context=context)
    try:
        if config["user"]:
            server.login(config["user"], config["password"])
        server.send_message(message)
    finally:
        server.quit()


def format_numbers(numbers):
    return " ".join(f"{int(n):02d}" for n in to_int_list(numbers))


def send_notification_emails():
    config = smtp_config()
    if not config["host"] or not config["from"]:
        print("未配置 SMTP_HOST / EMAIL_FROM，跳过开奖邮件通知")
        return

    purchases = get_purchases_to_notify()
    if not purchases:
        print("没有需要发送开奖邮件的新购买记录")
        return

    profiles = {p["id"]: p for p in get_profiles()}
    draws = {d["issue"]: d for d in get_recent_draws()}

    grouped = {}
    for purchase in purchases:
        grouped.setdefault(purchase["user_id"], []).append(purchase)

    sent = 0
    for user_id, items in grouped.items():
        profile = profiles.get(user_id) or {}
        to_email = (profile.get("email") or "").strip()
        if not to_email:
            print(f"用户 {user_id} 没有邮箱，跳过通知")
            continue
        detail_url = config["site_url"]
        if detail_url:
            auto_login_url = generate_auto_login_url(to_email, detail_url)
            if auto_login_url:
                detail_url = auto_login_url

        issues = {
            item.get("draw_issue") for item in items if item.get("draw_issue")
        }
        subject_issue = next(iter(issues)) if len(issues) == 1 else None
        subject = "Super Lotto 开奖提醒"
        if subject_issue:
            subject += f" · 第 {subject_issue} 期"

        lines = []
        html_parts = []
        for item in items:
            issue = item.get("draw_issue")
            draw = draws.get(issue) or {}
            status = item.get("status")
            if status == "won":
                prize = item.get("prize_level") or "中奖"
                amount = item.get("prize_amount")
                result_text = f"中奖（{prize}"
                if amount is not None:
                    result_text += f"，奖金 ¥{float(amount):,.0f}"
                result_text += "）"
            else:
                result_text = "未中奖"

            line = (
                f"[{issue}] {format_numbers(item['front'])} + "
                f"{format_numbers(item['back'])} — {result_text}"
            )
            lines.append(line)
            html_parts.append(
                "<li>"
                f"<b>{escape(str(issue))}</b> "
                f"{escape(format_numbers(item['front']))} + "
                f"{escape(format_numbers(item['back']))} — "
                f"<b>{escape(result_text)}</b>"
                "</li>"
            )

        draw_lines = []
        for issue in sorted(issues):
            draw = draws.get(issue)
            if not draw:
                continue
            draw_lines.append(
                f"第 {issue} 期（{draw.get('draw_date', '')}）开奖："
                f"{format_numbers(draw.get('front'))} + "
                f"{format_numbers(draw.get('back'))}"
            )

        text_body = "\n".join(
            [
                "Super Lotto 开奖提醒",
                "",
                *draw_lines,
                "",
                "你的购买记录：",
                *lines,
                "",
                f"查看详情：{detail_url}" if detail_url else "",
            ]
        )
        html_body = (
            "<h2>Super Lotto 开奖提醒</h2>"
            + "".join(f"<p>{escape(line)}</p>" for line in draw_lines)
            + "<p>你的购买记录：</p><ul>"
            + "".join(html_parts)
            + "</ul>"
            + (f"<p><a href=\"{escape(detail_url)}\">查看详情</a></p>" if detail_url else "")
        )

        try:
            send_email(config, to_email, subject, text_body, html_body)
            sent += 1
            now = datetime.now(timezone.utc).isoformat()
            for item in items:
                update_purchase(item["id"], {"notified_at": now})
            print(f"已发送开奖邮件给 {to_email}")
        except Exception as exc:  # noqa: BLE001
            print(f"发送邮件给 {to_email} 失败：{exc}", file=sys.stderr)

    print(f"邮件通知完成：{sent} 封")


# ---------------------------------------------------------------------------
def main():
    dry_run = "--dry-run" in sys.argv
    items = fetch_latest()
    rows = [parse_draw(item) for item in items]
    rows.sort(key=lambda row: int("".join(ch for ch in row["issue"] if ch.isdigit())), reverse=True)
    print(f"官方接口返回 {len(rows)} 期，最新第 {rows[0]['issue']} 期，日期 {rows[0]['draw_date']}")

    if dry_run:
        preview = dict(rows[0])
        preview["prize_levels"] = list((preview.get("prize_levels") or {}).keys())
        print(json.dumps(preview, ensure_ascii=False, indent=2))
        return 0

    try:
        supabase_env()
        status = upsert_draws(rows)
        print(f"Supabase draws upsert 成功，HTTP {status}")

        settle_purchases()
        send_notification_emails()
        return 0
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        print(f"Supabase 请求失败：HTTP {exc.code} {detail}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(f"同步失败：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

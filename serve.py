#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Super Lotto 本地预览服务器。

在 PyCharm 里右键这个文件 → Run 'serve'，会自动：
1. 启动 http://127.0.0.1:8080
2. 用默认浏览器打开页面
3. 保持服务运行，直到你在 Run 窗口点 Stop（红色方块）

不需要安装任何第三方库。
"""

import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
START_PORT = 8080


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # 本地开发时不要让浏览器缓存旧脚本，避免改了文件页面仍用旧版本。
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):  # noqa: A002
        # 保持 Run 窗口干净；需要排错时可以打开下一行。
        # super().log_message(format, *args)
        pass


def create_server():
    last_error = None
    for port in range(START_PORT, START_PORT + 20):
        try:
            return ThreadingHTTPServer((HOST, port), Handler), port
        except OSError as exc:
            last_error = exc
    raise RuntimeError(f"端口 {START_PORT}-{START_PORT + 19} 都被占用：{last_error}")


def main():
    try:
        httpd, port = create_server()
    except Exception as exc:  # noqa: BLE001
        print(f"启动失败：{exc}")
        return 1

    url = f"http://{HOST}:{port}/"
    print("=" * 52)
    print("Super Lotto 本地服务器已启动")
    print(f"打开地址：{url}")
    print(f"只看 UI（不登录）：{url}?preview=1")
    print("在 PyCharm 的 Run 窗口点红色 Stop 即可关闭")
    print("=" * 52)

    open_browser = "--no-open" not in sys.argv
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

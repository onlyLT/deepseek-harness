"""Administrator-only HTTP upload UI, independent of the application being upgraded."""

import hmac
import json
import os
from pathlib import Path
import socketserver
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
from urllib.parse import urlsplit

from upgrade import MAX_PACKAGE, Updater


class Server(socketserver.ThreadingMixIn, HTTPServer):
    """Bound concurrent HTTP connections; update work survives its requesting connection."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, updater, config, token):
        self.updater = updater
        self.config = config
        self.token = token
        self.slots = threading.BoundedSemaphore(8)
        self.operation = threading.Lock()
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def launch(self, operation):
        if not self.operation.acquire(blocking=False):
            raise ValueError("已有升级或恢复操作正在进行")

        def work():
            try:
                operation()
            except Exception as error:
                if self.updater.status()["phase"] not in ("rolled-back", "aborted"):
                    self.updater.report("failed", "操作未完成，请查看错误并保留备份", error=str(error))
            finally:
                self.operation.release()

        thread = threading.Thread(target=work, daemon=False)
        thread.start()


class Handler(BaseHTTPRequestHandler):
    """Accept only fixed routes, a deployment-specific Host, and a separate administrator token."""

    server_version = "MeridianUpdater"

    def setup(self):
        super().setup()
        self.connection.settimeout(120)

    def log_message(self, fmt, *args):
        # Authentication is never placed in a URL or written to the request log.
        pass

    def answer(self, status, value, content_type="application/json; charset=utf-8"):
        data = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def guard(self, auth):
        host = self.headers.get("Host", "")
        if host != self.server.config["authority"]:
            raise PermissionError("访问地址不在管理员配置中")
        origin = self.headers.get("Origin")
        if origin is not None and origin not in ("http://" + host, "https://" + host):
            raise PermissionError("拒绝跨站请求")
        if auth and not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + self.server.token):
            raise PermissionError("管理员凭据不正确")

    def do_GET(self):
        try:
            name = urlsplit(self.path).path
            self.guard(name == "/api/status")
            if name == "/api/status":
                self.answer(200, self.server.updater.status())
                return
            files = {"/": ("index.html", "text/html; charset=utf-8"), "/app.js": ("app.js", "text/javascript; charset=utf-8"),
                     "/locales.js": ("locales.js", "text/javascript; charset=utf-8"), "/style.css": ("style.css", "text/css; charset=utf-8")}
            if name not in files:
                self.answer(404, {"error": "页面不存在"})
                return
            file, mime = files[name]
            self.answer(200, (self.server.updater.tools / file).read_bytes(), mime)
        except PermissionError as error:
            self.answer(403, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            return

    def do_POST(self):
        try:
            self.guard(True)
            if self.headers.get("Transfer-Encoding") is not None:
                raise ValueError("请提供明确的文件长度")
            length = int(self.headers.get("Content-Length", "0"))
            path = urlsplit(self.path).path
            if path == "/api/upload":
                if self.headers.get("Content-Type") != "application/octet-stream" or not 0 < length <= MAX_PACKAGE:
                    raise ValueError("请上传有效的 .mup 升级包，最大 8 GB")
                if not self.server.operation.acquire(blocking=False):
                    raise ValueError("正在升级或恢复，暂不能上传")
                try:
                    result = self.server.updater.receive(self.rfile, length)
                finally:
                    self.server.operation.release()
                self.answer(200, result)
                return
            if length != 0 or self.headers.get("X-Meridian-Confirm") != "maintenance":
                raise ValueError("请先确认已结束任务并允许维护停机")
            if path == "/api/apply":
                if self.server.updater.status()["phase"] != "ready":
                    raise ValueError("请先上传并验证升级包")
                self.server.launch(self.server.updater.apply)
            elif path == "/api/rollback":
                self.server.launch(lambda: self.server.updater.recover(manual=True))
            else:
                self.answer(404, {"error": "操作不存在"})
                return
            self.answer(202, {"message": "操作已交给服务器执行，关闭页面不会中断操作"})
        except PermissionError as error:
            self.answer(403, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:
            self.answer(400, {"error": str(error)})


def main():
    if os.geteuid() != 0:
        raise SystemExit("升级服务须由 systemd 以管理员身份启动")
    os.umask(0o077)
    updater = Updater()
    config = json.loads((updater.state / "config.json").read_text())
    token = (updater.state / "admin-token").read_text().strip()
    try:
        updater.recover()
        if updater.status()["phase"] in ("uploading", "verifying", "extracting"):
            updater.report("idle", "准备过程已中断；原程序未切换，请重新上传升级包")
    except Exception as error:
        updater.report("recovery-failed", "自动恢复未完成；请运行命令行恢复并检查磁盘", error=str(error))
    server = Server((config["bind"], config["port"]), updater, config, token)
    server.serve_forever()


if __name__ == "__main__":
    main()

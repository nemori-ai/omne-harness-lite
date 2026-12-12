"""本机的 SearXNG 桩：让 Web search 每次答一样的结果（覆盖规格 V2）。

用法：python -I search_stub.py <端口> <答案表.json> <请求记录.jsonl>
答案表：{"answers": [{"match": "<查询里出现的子串，不分大小写>", "results": [{"title", "url", "content"}]}], "default": []}
按次序取第一条命中的；都不中就答 default。只认 /search，GET 与表单 POST 都收，答 SearXNG 的 JSON 形状。
"""

import json
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def main():
    port, table_path, log_path = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    with open(table_path, encoding="utf-8") as handle:
        table = json.load(handle)

    class Handler(BaseHTTPRequestHandler):
        def answer(self, query):
            with open(log_path, "a", encoding="utf-8") as log:
                log.write(json.dumps({"path": self.path, "query": query}, ensure_ascii=False) + "\n")
            if urllib.parse.urlsplit(self.path).path != "/search":
                self.send_error(404)
                return
            lowered = (query or "").lower()
            hit = next((a["results"] for a in table["answers"] if a["match"].lower() in lowered), table.get("default", []))
            body = json.dumps({"query": query, "results": hit}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            params = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            self.answer((params.get("q") or [""])[0])

        def do_POST(self):
            size = int(self.headers.get("content-length") or 0)
            form = urllib.parse.parse_qs(self.rfile.read(size).decode("utf-8"))
            self.answer((form.get("q") or [""])[0])

        def log_message(self, *args):
            pass

    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    main()

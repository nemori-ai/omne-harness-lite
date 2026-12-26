# 一条命令还原进度面板与路线图：重建路线图页，每十秒写一次进度，只在本机回环上提供页面。
# 用法：python3 plan/panel.py [端口]，缺省 47831。页面里跳到演示的链接写的是 47831，换端口时这里一并改写。
import functools,http.server,json,os,subprocess,sys,threading,time
H=os.path.dirname(os.path.abspath(__file__)); port=int(sys.argv[1]) if len(sys.argv)>1 else 47831
subprocess.run([sys.executable,H+'/plan_page.py'],check=True,cwd=H); sys.path.insert(0,H)
import progress
progress.build()
def loop():
    while True:
        time.sleep(10)
        try: progress.build()
        except Exception as e:
            print(progress.iso(time.time()),repr(e),flush=True)
            f=H+'/../site/progress.json'; d=json.load(open(f)); d['paceNote']='看板的数据有一处对不上，下面是出错之前的样子：'+repr(e)[:120]; json.dump(d,open(f,'w'),ensure_ascii=False)
class Page(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        f=self.translate_path(self.path)
        if port==47831 or not f.endswith('.html') or not os.path.isfile(f): return super().do_GET()
        b=open(f,'rb').read().replace(b'127.0.0.1:47831',b'127.0.0.1:%d'%port)
        self.send_response(200); self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self,*a): pass
threading.Thread(target=loop,daemon=True).start()
print(f'http://127.0.0.1:{port}/roadmap.html',flush=True)
http.server.ThreadingHTTPServer(('127.0.0.1',port),functools.partial(Page,directory=H+'/../site')).serve_forever()

"""Loopback dashboard, world preview and the original DeLM board protocol."""
import json
import mimetypes
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import unquote,urlsplit
from .upstream import ROOT,BoardError


class Server(ThreadingHTTPServer):
    daemon_threads=True
    allow_reuse_address=True


def make_server(host,port,board,actors,state):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def reply(self,code,value):
            raw=json.dumps(value,ensure_ascii=False).encode()
            self.send_response(code);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.end_headers()
            if self.command!='HEAD':self.wfile.write(raw)
        def do_HEAD(self):self.do_GET()
        def do_GET(self):
            path=unquote(urlsplit(self.path).path)
            if path=='/api/status':return self.reply(200,state.public())
            if path=='/api/growth' and hasattr(state,'growth_status'):return self.reply(200,state.growth_status())
            if path=='/api/board':
                with board.connect() as db:view=board.view(db,'dashboard')
                return self.reply(200,view)
            if path=='/health':return self.reply(200,{'ready':True})
            if path in ('/','/index.html'):return self.file(ROOT/'static/index.html')
            if path.startswith('/world/'):
                root=state.artifact
                if not root:return self.reply(404,{'error':'World is being constructed'})
                relative=path[len('/world/'):] or 'index.html'
                candidate=(root/relative).resolve()
                if not candidate.is_relative_to(root.resolve()):return self.reply(403,{'error':'Outside world artifact'})
                return self.file(candidate)
            return self.reply(404,{'error':'Not found'})
        def file(self,path):
            if not path.is_file():return self.reply(404,{'error':'Not found'})
            raw=path.read_bytes();mime=mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
            if path.suffix=='.mjs':mime='application/javascript'
            self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(raw)));self.send_header('Cache-Control','no-store');self.end_headers()
            if self.command!='HEAD':self.wfile.write(raw)
        def do_POST(self):
            if urlsplit(self.path).path=='/api/growth/visit' and hasattr(state,'visit'):
                try:
                    if self.headers.get_content_type()!='application/json':raise ValueError('Expected application/json')
                    length=int(self.headers.get('Content-Length','0'))
                    if not 0<length<16384:raise ValueError('Invalid position request size')
                    payload=json.loads(self.rfile.read(length))
                    if not isinstance(payload,dict):raise ValueError('Expected an object')
                    return self.reply(200,state.visit(payload))
                except (ValueError,TypeError,KeyError) as error:return self.reply(400,{'error':str(error)})
            token=urlsplit(self.path).path.removeprefix('/context/')
            actor=actors.get(token)
            if not actor or not self.path.startswith('/context/'):return self.reply(403,{'error':'Unknown actor'})
            try:
                length=int(self.headers.get('Content-Length','0'))
                if not 0<length<2_000_000:raise BoardError('Invalid request size')
                p=json.loads(self.rfile.read(length));action=p['action']
                if action=='read':answer=board.read(actor,full=p.get('all',False),wait_seconds=p.get('wait') or 0,target=p.get('for'))
                elif action=='status':answer=board.status(actor,p['text'])
                elif action=='publish':answer=board.publish(actor,p['items'])
                elif action=='claim':answer=board.claim(actor,p['item'])
                elif action=='reserve':answer=board.reserve(actor,p['subject'],p['detail'])
                elif action=='done':answer=board.done(actor,p['item'],p['summary'],p.get('files'),request_id=p.get('request_id'))
                elif action=='note':answer=board.note(actor,p['type'],p['text'],p['scope'],p['basis'],p.get('files'),request_id=p.get('request_id'))
                elif action=='attached':answer=board.attached(actor,p['id'])
                elif action=='expand':answer=board.expand(actor,p['id'],p.get('paths'));answer['view']=board.view_after(actor,'expand')
                elif action=='apply':
                    answer=board.apply(actor,p['id'],p['local'],p.get('paths'))
                    if not answer['applied']:answer['view']=board.view_after(actor,'apply')
                elif action=='apply-result':answer=board.apply_result(actor,p['id'],p['written'],p['success'])
                elif action=='apply-error':board.apply_error(actor,p['id'],p['error']);answer={'saved':True}
                else:raise BoardError('Unknown action')
                self.reply(200,answer)
            except (BoardError,ValueError,KeyError,TypeError) as error:self.reply(400,{'error':str(error)})
    return Server((host,port),Handler)

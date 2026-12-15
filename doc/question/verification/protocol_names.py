"""Static name comparison only. Exclude nested TS object shapes and Go test fixtures."""
from pathlib import Path
import re

base = Path(__file__).resolve().parents[3]
protocol = base / 'core/remote/protocol'
go = '\n'.join(p.read_text(encoding='utf8') for p in protocol.glob('*.go') if not p.name.endswith('_test.go'))
server = set(re.findall(r'\bMessageType\s*=\s*"([^"]+)"', go))
server_fields = {name: set(re.findall(r'json:"([\w-]+)', body))
                 for name, body in re.findall(r'^type (\w+) struct \{(.*?)^\}', go, re.S | re.M)}
for app in ('mobile', 'tabilepie'):
    ts = (base / app / 'src/protocol.ts').read_text(encoding='utf8')
    types = ts.split('export type MessageType =', 1)[1].split(';', 1)[0]
    client = set(re.findall(r'"([^"]+)"', types))
    fields = {name: set(re.findall(r'\b([a-z][a-z0-9_]*)\??\s*:', body))
              for name, body in re.findall(r'export type (\w+)\s*=\s*\{([^{}]+)\}', ts)}
    common = sorted(set(server_fields) & set(fields))
    print(app, 'server/client', len(server), len(client), 'only Go', sorted(server-client), 'only TS', sorted(client-server))
    print('same-name fields compared', len(common), 'equal', sum(server_fields[n] == fields[n] for n in common))
    for name in common:
        if server_fields[name] != fields[name]:
            print(name, 'Go only', sorted(server_fields[name]-fields[name]), 'TS only', sorted(fields[name]-server_fields[name]))

"""Validate the installer, its two profiles, and a loopback mock of Stream Deck."""
from base64 import b64decode
from io import BytesIO
from pathlib import Path
from subprocess import Popen
from tempfile import TemporaryDirectory
from threading import Event, Thread
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import argparse
import json
import struct
import time

from websockets.sync.server import serve

root = Path(__file__).resolve().parents[1]
src = root / 'dev.deckshare.fluxer.sdPlugin'
installer = root / 'out/DeckShare-Fluxer.streamDeckPlugin'
manifest = json.loads((src/'manifest.json').read_text(encoding="utf-8"))
launch, tile = [x['UUID'] for x in manifest['Actions']]

def validate(target, schema):
    if schema:
        import jsonschema
        obj = json.loads(Path(schema).read_text(encoding="utf-8"))
        jsonschema.Draft7Validator(obj).validate(manifest)
        print('Passed Elgato manifest schema', obj['$id'])
    assert src.name == manifest['UUID'] + '.sdPlugin'
    with ZipFile(installer) as z:
        assert z.testzip() is None
        assert set(z.namelist()) == {p.relative_to(root).as_posix() for p in src.rglob('*') if p.is_file()}
        for name in z.namelist():
            assert z.read(name) == (root/name).read_bytes()
        z.extractall(target)
    plugin = target / src.name
    assert (plugin/manifest['CodePath']).is_file()
    icons = [(manifest['CategoryIcon'],28), (manifest['Icon'],256)]
    for action in manifest['Actions']:
        assert (plugin / action['PropertyInspectorPath']).is_file()
        icons.append((action['Icon'],20))
        icons.append((action['States'][0]['Image'],72))
    for base,size in icons:
        for ext,ratio in [('.png',1),('@2x.png',2)]:
            data=(plugin/(base+ext)).read_bytes()
            assert data[:8] == b'\x89PNG\r\n\x1a\n'
            assert struct.unpack('>II',data[16:24])==(size*ratio,)*2
    profiles={}
    for entry in manifest['Profiles']:
        with ZipFile(plugin/(entry['Name']+'.streamDeckProfile')) as z:
            assert z.testzip() is None
            name, = [name for name in z.namelist() if name.endswith('.sdProfile/manifest.json')]
            config=json.loads(z.read(name))
            assert config['Device']['Model']=={7:'20GBD9901',9:'20GBJ9901'}[entry['DeviceType']]
            def page(key):
                return json.loads(z.read(name.split('/')[0]+'/Profiles/'+config['Pages'][key].upper()+'/manifest.json'))
            assert not page('Default')['Controllers'][0]['Actions']
            actions=page('Current')['Controllers'][0]['Actions']
            assert {f"{x},{y}" for x in range(4) for y in range(2)}==set(actions)
            assert all(v['UUID']==tile and v['Plugin']['UUID']==manifest['UUID'] for v in actions.values())
            assert len(set(v['ActionID'] for v in actions.values()))==8
            if entry['DeviceType'] == 9:
                assert entry['AutoInstall'] and entry['DontAutoSwitchWhenInstalled']
                neo_dir = name.split('/')[0]
            assert all(v['Settings']['bundled'] and v['Plugin']['Version']==manifest['Version'] for v in actions.values())
            profiles[entry['DeviceType']] = (entry['Name'],actions)
    assert set(profiles)=={7,9}
    with ZipFile(root/'out/DeckShare-Neo.streamDeckProfile') as manual:
        assert manual.testzip() is None
        bundle, = [name for name in manual.namelist() if name.endswith('.sdProfile/manifest.json')]
        directory = bundle.split('/')[0]
        assert directory != neo_dir
        config=json.loads(manual.read(bundle))
        assert config['Device']['Model']=='20GBJ9901'
        page_id=config['Pages']['Current'].upper()
        slots=json.loads(manual.read(f'{directory}/Profiles/{page_id}/manifest.json'))['Controllers'][0]['Actions']
        assert set(slots)==set(profiles[9][1])
        assert all(v['UUID']==tile and not v['Settings']['bundled'] for v in slots.values())
    print('Passed byte, path, icon and nested profile checks')
    return plugin,profiles

def simulate(plugin,kind,profile):
    name,actions=profile
    info={'application':{'version':'8.0.0.24582','platform':'windows'},
          'devices':[{'id':'test','type':kind,'size':{'columns':4,'rows':2}}]}
    done=Event()
    errors=[]
    def handler(ws):
        try:
            def receive():
                return json.loads(ws.recv(timeout=5))
            def until(event,context=None,match=None):
                for _ in range(75):
                    msg=receive()
                    body=''
                    if msg['event']=='setImage':
                        url=msg['payload']['image']
                        assert url.startswith('data:image/svg+xml;base64,')
                        body=b64decode(url.split(',',1)[1]).decode('utf-8')
                        ET.fromstring(body)
                    if msg['event']==event and (not context or context==msg['context']) and (not match or match in body):
                        return msg
                raise AssertionError('No matching message')
            def send(event,context):
                obj={'event':event,'device':'test','context':context,'action':launch if context=='open' else tile,'payload':{}}
                if context!='open':
                    x,y=map(int,context.split(','))
                    obj['payload']={'coordinates':{'column':x,'row':y},'settings':actions[context]['Settings']}
                ws.send(json.dumps(obj))
            def show():
                send('keyDown','open')
                assert until('switchToProfile')=={'event':'switchToProfile','device':'test','context':'unit','payload':{'profile':name}}
                send('willDisappear','open')
                for coord in actions: send('willAppear',coord)
            def restore():
                assert until('switchToProfile')['payload']=={}
                for coord in actions: send('willDisappear',coord)
                send('willAppear','open')
                until('setImage','open','SHARE')
            assert receive()=={'event':'registerPlugin','uuid':'unit'}
            send('willAppear','open')
            until('setImage','open','SHARE')
            ws.send(json.dumps({'event':'sendToPlugin','action':launch,'context':'open','payload':{'task':'check'}}))
            check=until('sendToPropertyInspector')['payload']
            assert check['result']=='home' and check['deviceType']==kind
            assert check['model']==('Stream Deck Neo' if kind==9 else 'Stream Deck +')
            show()
            until('setImage','0,0','Screen 1')
            send('keyDown','2,1')
            until('setImage','3,1','Next 1/2')
            send('keyDown','3,1')
            until('setImage','0,0','Map')
            send('keyDown','0,0')
            until('setImage','3,1','>Share<')
            time.sleep(.42)
            send('keyDown','3,1')
            until('setImage','0,0','>Sharing<')
            restore()
            show()
            until('setImage','3,1','>Stop<')
            time.sleep(.52)
            send('keyDown','3,1')
            until('setImage','0,0','Stopped')
            restore()
            show()
            until('setImage','0,0','Screen 1')
            send('keyDown','0,1')
            restore()
        except BaseException as e:
            errors.append(e)
        finally:
            done.set()

    with serve(handler,'127.0.0.1',0) as server:
        thread=Thread(target=server.serve_forever,daemon=True)
        thread.start()
        p=Popen(['node','--require',str(root/'tests/mock-windows.cjs'),str(plugin/manifest['CodePath']),
                 '-port',str(server.socket.getsockname()[1]),'-pluginUUID','unit',
                 '-registerEvent','registerPlugin','-info',json.dumps(info)],cwd=plugin)
        try:
            assert done.wait(timeout=18), 'Loopback exchange did not finish'
            if errors: raise errors[0]
            assert p.wait(timeout=3)==0
        finally:
            if p.poll() is None: p.terminate()
            server.shutdown()
            thread.join(2)
    print('Passed actual plugin connection and simulated Fluxer workflow for', name)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--schema')
    args=parser.parse_args()
    with TemporaryDirectory(dir=root) as tmp:
        plugin,profiles=validate(Path(tmp),args.schema)
        for k,profile in profiles.items(): simulate(plugin,k,profile)

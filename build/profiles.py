"""Build the two Windows picker profiles and bundle a local Stream Deck installer."""
from pathlib import Path
from uuid import UUID, uuid5, NAMESPACE_URL
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

root = Path(__file__).resolve().parents[1]
folder = root / 'dev.deckshare.fluxer.sdPlugin'
manifest = json.loads((folder / 'manifest.json').read_text(encoding='utf-8'))
models = {7: ('20GBD9901', 'Plus'), 9: ('20GBJ9901', 'Neo')}

def entry(archive, name, data):
    item = ZipInfo(name, date_time=(2026, 12, 25, 0, 0, 0))
    item.compress_type = ZIP_DEFLATED
    item.create_system = 0
    item.external_attr = 0x20
    archive.writestr(item, data)

def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

def uid(value):
    # Stable UUIDs keep the profile identity constant across rebuilds.
    return str(UUID(bytes=uuid5(NAMESPACE_URL, manifest['UUID'] + '/' + value).bytes, version=4))

def build_profile(profile, *, standalone=False):
    model, variant = models[profile['DeviceType']]
    archive_path = (root / 'out/DeckShare-Neo.streamDeckProfile' if standalone
                    else folder / (profile['Name'] + '.streamDeckProfile'))
    archive_path.parent.mkdir(parents=True, exist_ok=True)
    name = 'DeckShare Neo (manual)' if standalone else 'Fluxer Picker ' + variant
    directory = uid(name).upper() + '.sdProfile/'
    current, default = (uid(name + suffix) for suffix in ('/picker', '/default'))
    tile = manifest['Actions'][1]
    actions = {}
    for y in range(2):
        for x in range(4):
            xy = f'{x},{y}'
            actions[xy] = {
                'ActionID': uid(name + '/' + xy), 'LinkedTitle': True, 'Name': tile['Name'],
                'Plugin': {k: manifest[k] for k in ('Name', 'UUID', 'Version')},
                'Resources': None, 'Settings': {'bundled': not standalone}, 'State': 0,
                'States': [{'ShowTitle': False, 'Title': ''}], 'UUID': tile['UUID']
            }
    bundle = {
        'Device': {'Model': model, 'UUID': ''}, 'Name': name,
        'Pages': {'Current': current, 'Default': default, 'Pages': [current]}, 'Version': '3.0'
    }
    with ZipFile(archive_path, 'w') as archive:
        entry(archive, directory + 'manifest.json', encode(bundle))
        for page_id, keys in [(current, actions), (default, {})]:
            controllers = [{'Actions': keys, 'Type': 'Keypad'}]
            if model == '20GBD9901':
                controllers.append({'Actions': {}, 'Type': 'Encoder'})
            page = {'Controllers': controllers, 'Icon': '', 'Name': ''}
            entry(archive, directory + 'Profiles/' + page_id.upper() + '/manifest.json', encode(page))

def build_installer():
    for profile in manifest['Profiles']:
        build_profile(profile)
        if models[profile['DeviceType']][1] == 'Neo':
            build_profile(profile, standalone=True)
    (root/'out').mkdir(exist_ok=True)
    output = root / 'out/DeckShare-Fluxer.streamDeckPlugin'
    with ZipFile(output, 'w') as archive:
        for path in sorted(folder.rglob('*')):
            if path.is_file() and not any(p.startswith('.') for p in path.relative_to(root).parts):
                entry(archive, path.relative_to(root).as_posix(), path.read_bytes())
    print(output.name, output.stat().st_size, 'bytes')

if __name__ == '__main__':
    build_installer()

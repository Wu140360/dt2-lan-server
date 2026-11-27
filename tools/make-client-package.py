"""Build the H5 client package: config.json + game_files/, with the LAN-server client
overlay (net.js bridge, gate.js, config.js, index.html) applied on top of the game.

    python tools/make-client-package.py [game_dir] [out.zip]
"""
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
GAME = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(
    os.path.dirname(PROJECT), 'DeadTrigger2Offline', 'game')
CLIENT = os.path.join(PROJECT, 'client')
CONFIG = os.path.join(os.path.dirname(PROJECT), 'config.json')
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(
    os.path.dirname(PROJECT), 'dt2-client.zip')

SKIP = {'serve.py', 'start.bat', 'start.sh', 'README.txt', 'logserver.py', 'probe.log',
        'cheats.js'}   # gold now lives in the admin UI, not in the client


def main():
    if not os.path.isdir(GAME):
        sys.exit('game folder not found: ' + GAME)
    overlay = {}
    for name in ('index.html', 'net.js', 'gate.js', 'config.js', 'display.js'):
        path = os.path.join(CLIENT, name)
        if not os.path.isfile(path):
            sys.exit('client file missing: ' + path)
        overlay[name] = path

    count = 0
    written = set()
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(CONFIG, 'config.json')
        for name, path in sorted(overlay.items()):
            z.write(path, 'game_files/' + name)
            written.add(name)
            count += 1

        for base, dirs, files in os.walk(GAME):
            dirs.sort()
            for name in sorted(files):
                if name in SKIP or name in written:
                    continue
                full = os.path.join(base, name)
                rel = os.path.relpath(full, GAME).replace(os.sep, '/')
                z.write(full, 'game_files/' + rel)
                count += 1
                if count % 500 == 0:
                    print('  added', count, 'files', flush=True)

    size = os.path.getsize(OUT) / (1024 * 1024)
    print('done: %s  %.1f MB  %d files' % (OUT, size, count + 1))
    print('overlay: ' + ', '.join(sorted(overlay)))


if __name__ == '__main__':
    main()

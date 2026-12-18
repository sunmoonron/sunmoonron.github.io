# Add a chat sticker, or redo one (v3.48). Not part of the site or of the test suite: the tool for the next sticker.
#
# The art is one square picture on plain white paper: the jay, its word in chunky dark letters, a few marks. The first
# twelve came from Canva's AI (its "Cora" agent), one prompt per sticker in one conversation, so the jay stays the same
# bird; anything drawn the same way works. This turns the picture into a sticker: the paper around the drawing becomes
# transparent, a white die-cut edge goes round everything left (so the dark letters still read on a dark chat), the
# empty margins are trimmed, and the result is saved 320 px square as WebP (about 30 KB).
#
#   nix-shell -p 'python3.withPackages (p: [ p.pillow ])' --run \
#       "python3 -I skate/tests/tools/sticker-prep.py add <id> '<Label>' '<emoji>' <picture.png>"
#
# `add` writes skate/assets/stickers/<id>.webp and puts the sticker in skate/assets/stickers/stickers.json, the list
# the app reads (a new id goes at the end; an id already there gets the new picture and its "v" goes up, so phones
# fetch it again). Nothing in the code changes. Ship it like any release (the version in config.js changes, and with
# it the copy of the list every phone keeps).
#
#   python3 -I skate/tests/tools/sticker-prep.py check       every sticker in the list has a picture, and the reverse
#
# id: 2 to 24 of a-z 0-9 -, starting with a letter (it is what travels in a message: `sticker: 'lol'`).
# Label: what the sticker says, at most 24 characters, unique in the list: alt text, and in brackets ("[LOL]") the words a
#   message carries for an app that cannot draw the sticker, which may stand for it later. A later pack names its own
#   ("[Cat LOL]").
# Emoji: one emoji that means the same (kept in the list for later; not sent).
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', '..', 'assets', 'stickers'))
LIST = os.path.join(OUT, 'stickers.json')
ID_RE = re.compile(r'^[a-z][a-z0-9-]{1,23}$')
SIZE = 320          # served size: twice the 160 px the chat shows it at
PAPER = 236         # a pixel this light in all three colours counts as paper
EDGE = 11           # the white die-cut edge, in pixels of a 1024 px picture
GAP = 5             # outline gaps up to this wide (same scale) are closed, so the outside cannot leak in
MARGIN = 0.03       # room left round the trimmed sticker


def load_list():
    if not os.path.exists(LIST):
        return {'about': 'Chat stickers, in picker order. Add one with skate/tests/tools/sticker-prep.py add.', 'stickers': []}
    with open(LIST, encoding='utf-8') as f:
        return json.load(f)


def save_list(data):
    with open(LIST, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')


def make_sticker(src, dst):
    from PIL import Image, ImageChops, ImageDraw, ImageFilter
    im = Image.open(src)
    im.load()
    im = im.convert('RGB')
    if im.width != im.height:                                   # square it on white paper
        side = max(im.size)
        sq = Image.new('RGB', (side, side), (255, 255, 255))
        sq.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
        im = sq
    W = im.width
    k = W / 1024.0
    odd = lambda n: max(3, int(round(n)) | 1)

    # ink: anything that is not paper (the darkest of a pixel's three colours decides)
    r, g, b = im.split()
    low = ImageChops.darker(ImageChops.darker(r, g), b)
    ink = low.point(lambda v: 255 if v < PAPER else 0)
    closed = ink.filter(ImageFilter.MaxFilter(odd(GAP * k)))

    # outside: the paper reachable from the picture's edge (a one-pixel ring of paper round it joins every side)
    canvas = Image.new('L', (W + 2, W + 2), 0)
    canvas.paste(closed, (1, 1))
    ImageDraw.floodfill(canvas, (0, 0), 128, thresh=0)
    outside = canvas.crop((1, 1, W + 1, W + 1)).point(lambda v: 255 if v == 128 else 0)
    shape = ImageChops.invert(outside)                          # the drawing and everything inside its outlines

    # the die-cut edge: the shape grown by EDGE (in steps of two pixels), its corners rounded, its rim smoothed
    grown = shape
    for _ in range(max(1, int(round(EDGE * k / 2)))):
        grown = grown.filter(ImageFilter.MaxFilter(5))
    grown = grown.filter(ImageFilter.GaussianBlur(EDGE * k / 3)).point(lambda v: 255 if v >= 128 else 0)
    alpha = grown.filter(ImageFilter.GaussianBlur(1.2 * k))

    # inside the shape the picture as drawn, out to the edge pure white (also under the transparent part, so the
    # shrinking below never blends in a dark fringe)
    white = Image.new('RGB', im.size, (255, 255, 255))
    rgb = Image.composite(im, white, shape.filter(ImageFilter.GaussianBlur(0.8 * k)))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)

    box = alpha.point(lambda v: 255 if v > 8 else 0).getbbox()
    if not box:
        raise SystemExit(f'{src}: nothing drawn on it (all paper?)')
    out = out.crop(box)
    side = int(round(max(out.size) * (1 + 2 * MARGIN)))
    sq = Image.new('RGBA', (side, side), (255, 255, 255, 0))
    sq.paste(out, ((side - out.width) // 2, (side - out.height) // 2))
    sq = sq.resize((SIZE, SIZE), Image.LANCZOS)
    sq.save(dst, 'WEBP', quality=88, method=6)
    return os.path.getsize(dst)


def add(sid, label, emoji, src):
    if not ID_RE.match(sid):
        raise SystemExit(f'id "{sid}": 2 to 24 of a-z 0-9 -, starting with a letter')
    label = label.strip()
    if not label or len(label) > 24:
        raise SystemExit('label: 1 to 24 characters')
    emoji = emoji.strip()
    if not emoji or len(emoji) > 8 or re.search(r'[A-Za-z0-9<>"&]', emoji):
        raise SystemExit('emoji: one emoji')
    data = load_list()
    taken = next((s['id'] for s in data['stickers'] if s['id'] != sid and s['label'].lower() == label.lower()), None)
    if taken:
        raise SystemExit(f'label "{label}" is already {taken}\'s: "[{label}]" must stand for one sticker')
    os.makedirs(OUT, exist_ok=True)
    size = make_sticker(src, os.path.join(OUT, sid + '.webp'))
    found = next((s for s in data['stickers'] if s['id'] == sid), None)
    if found:
        found.update(label=label, emoji=emoji, v=int(found.get('v', 1)) + 1)
    else:
        data['stickers'].append({'id': sid, 'label': label, 'emoji': emoji, 'v': 1})
    save_list(data)
    print(f'{sid}.webp  {size // 1024} KB  {"redone" if found else "added"} ({len(data["stickers"])} stickers)')


def check():
    data = load_list()
    ids = [s['id'] for s in data['stickers']]
    bad = [i for i in ids if not ID_RE.match(i)]
    dup = sorted({i for i in ids if ids.count(i) > 1})
    labels = [s['label'].lower() for s in data['stickers']]
    dup += sorted({s['label'] for s in data['stickers'] if labels.count(s['label'].lower()) > 1})
    missing = [i for i in ids if not os.path.exists(os.path.join(OUT, i + '.webp'))]
    extra = sorted(f[:-5] for f in os.listdir(OUT) if f.endswith('.webp') and f[:-5] not in ids)
    for what, items in (('bad id', bad), ('listed twice (id or label)', dup), ('no picture', missing), ('picture not listed', extra)):
        if items:
            print(f'{what}: {", ".join(items)}')
    ok = not (bad or dup or missing or extra)
    print(f'{len(ids)} stickers{", all good" if ok else ""}')
    return ok


if __name__ == '__main__':
    a = sys.argv[1:]
    if len(a) == 5 and a[0] == 'add':
        add(*a[1:])
    elif a == ['check']:
        sys.exit(0 if check() else 1)
    else:
        print(__doc__ or open(__file__, encoding='utf-8').read().split('\nimport ')[0])
        sys.exit(2)

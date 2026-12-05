import sys
from PIL import Image, ImageDraw
out = sys.argv[1]
def icon(size, maskable=False):
    s = size * 4
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    green = (31, 111, 74, 255)
    cream = (245, 244, 239, 255)
    if maskable:
        d.rectangle([0, 0, s, s], fill=green)
        pad = int(s * 0.22)
    else:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=green)
        pad = int(s * 0.16)
    # plate
    d.ellipse([pad, pad, s - pad, s - pad], fill=cream)
    inner = int(s * 0.12)
    d.ellipse([pad + inner, pad + inner, s - pad - inner, s - pad - inner], outline=(210, 206, 194, 255), width=max(2, s // 90))
    # fork (left) and knife (right) silhouettes on the plate rim
    w = s // 28
    cx = s // 2
    top, bottom = pad + int(s * 0.17), s - pad - int(s * 0.17)
    d.rounded_rectangle([cx - int(s * 0.13) - w, top, cx - int(s * 0.13) + w, bottom], radius=w, fill=green)
    for dx in (-2.2, 0, 2.2):
        x = cx - int(s * 0.13) + int(dx * w)
        d.rounded_rectangle([x - w // 2, top - int(s * 0.02), x + w // 2, top + int(s * 0.12)], radius=w // 2, fill=green)
    d.rounded_rectangle([cx + int(s * 0.13) - w, top, cx + int(s * 0.13) + w + w // 2, bottom], radius=w, fill=green)
    return img.resize((size, size), Image.LANCZOS)
icon(192).save(f'{out}/icon-192.png')
icon(512).save(f'{out}/icon-512.png')
icon(512, maskable=True).save(f'{out}/icon-maskable-512.png')
print('ok')

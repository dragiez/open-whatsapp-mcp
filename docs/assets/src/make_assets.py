"""Builds logo.svg and the README banners. Run: python3 docs/assets/src/make_assets.py
Needs rsvg-convert for the PNGs."""
import math
import subprocess
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent
CYAN, PURPLE, INK = "#67e8f9", "#b8a3ff", "#111827"


def mark(x, y, s, stroke=INK):
    """The logo: a square tile with a speech bubble (tail bottom-right) holding a plug."""
    k = s / 128
    t = lambda v: v * k
    return f"""
<g transform="translate({x},{y})">
  <rect x="0" y="0" width="{t(128)}" height="{t(128)}" rx="{t(30)}" fill="{CYAN}"/>
  <path d="M{t(26)} {t(38)} Q{t(26)} {t(26)} {t(38)} {t(26)} H{t(90)} Q{t(102)} {t(26)} {t(102)} {t(38)} V{t(74)}
           Q{t(102)} {t(86)} {t(90)} {t(86)} H{t(86)} L{t(98)} {t(104)} L{t(70)} {t(86)} H{t(38)} Q{t(26)} {t(86)} {t(26)} {t(74)} Z"
        fill="none" stroke="{stroke}" stroke-width="{t(7)}" stroke-linejoin="round"/>
  <path d="M{t(54)} {t(39)} V{t(48)} M{t(74)} {t(39)} V{t(48)}" stroke="{stroke}" stroke-width="{t(6)}" stroke-linecap="round"/>
  <path d="M{t(46)} {t(49)} H{t(82)} V{t(55)} A{t(18)} {t(17)} 0 0 1 {t(46)} {t(55)} Z" fill="{stroke}"/>
  <path d="M{t(64)} {t(71)} V{t(78)}" stroke="{stroke}" stroke-width="{t(6)}" stroke-linecap="round"/>
</g>"""


def hub(x, y, s):
    """The AI side: a purple tile with a node graph."""
    cx, cy, r = x + s / 2, y + s / 2, s * 0.27
    parts = [f'<rect x="{x}" y="{y}" width="{s}" height="{s}" rx="{s * 0.23}" fill="{PURPLE}"/>']
    for i in range(6):
        a = math.radians(90 + i * 60)
        nx, ny = cx + r * math.cos(a), cy - r * math.sin(a)
        parts.append(f'<line x1="{cx}" y1="{cy}" x2="{nx:.1f}" y2="{ny:.1f}" stroke="{INK}" stroke-width="{s * 0.045}"/>')
        parts.append(f'<circle cx="{nx:.1f}" cy="{ny:.1f}" r="{s * 0.065}" fill="{INK}"/>')
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="{s * 0.11}" fill="{INK}"/>')
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="{s * 0.05}" fill="{PURPLE}"/>')
    return "\n".join(parts)


def banner(dark: bool):
    bg = "#0f1623" if dark else "#f5f7fd"
    dot = "#2a3446" if dark else "#d5dbe8"
    line = "#323d52" if dark else "#cdd4e4"
    title = "#ffffff" if dark else INK
    sub = "#c3cbe0" if dark else "#4b587a"
    lc = "#5ee0f0" if dark else "#0e7490"
    rc = "#b8a3ff" if dark else "#6244b8"
    mid = "#ffffff" if dark else INK

    circuits = []
    for side in (1, -1):
        for i, yy in enumerate([130, 160, 190, 222, 254]):
            off = [0, 1, 2, 1, 0][i]
            if side == 1:
                x0, x1 = 320, 260 - off * 40
                d = f"M{x0} {yy} H{x1} L{x1 - 90} {yy + (i - 2) * 60} H0"
                circuits.append(f'<path d="{d}" stroke="{line}" stroke-width="2" fill="none"/>')
                circuits.append(f'<circle cx="{x0 - 2}" cy="{yy}" r="5" fill="{lc}"/>')
            else:
                x0, x1 = 960, 1020 + off * 40
                d = f"M{x0} {yy} H{x1} L{x1 + 90} {yy + (i - 2) * 60} H1280"
                circuits.append(f'<path d="{d}" stroke="{line}" stroke-width="2" fill="none"/>')
                circuits.append(f'<circle cx="{x0 + 2}" cy="{yy}" r="5" fill="{rc}"/>')

    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640">
<defs><pattern id="d" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="{dot}"/></pattern></defs>
<rect width="1280" height="640" fill="{bg}"/>
<rect width="1280" height="640" fill="url(#d)"/>
{''.join(circuits)}
{mark(395, 110, 164)}
<line x1="559" y1="192" x2="721" y2="192" stroke="{line}" stroke-width="4"/>
<circle cx="610" cy="192" r="7" fill="{lc}"/><circle cx="640" cy="192" r="7" fill="{mid}"/><circle cx="670" cy="192" r="7" fill="{rc}"/>
{hub(721, 110, 164)}
<text x="640" y="420" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="104" fill="{title}">open-whatsapp-mcp</text>
<text x="640" y="505" text-anchor="middle" font-family="DM Sans" font-weight="400" font-size="42" fill="{sub}">Your WhatsApp, inside Claude.</text>
</svg>"""


def fake_qr(x, y, size, color):
    """A QR-looking pattern for illustration only. Random modules, so it doesn't scan."""
    import random
    rng = random.Random(7)
    n = 25
    c = size / n
    parts = [f'<rect x="{x - c}" y="{y - c}" width="{size + 2 * c}" height="{size + 2 * c}" rx="{c}" fill="#ffffff"/>']
    finder = [(0, 0), (n - 7, 0), (0, n - 7)]

    def in_finder(i, j):
        return any(fx - 1 <= i <= fx + 7 and fy - 1 <= j <= fy + 7 for fx, fy in finder)

    for i in range(n):
        for j in range(n):
            if not in_finder(i, j) and rng.random() < 0.48:
                parts.append(f'<rect x="{x + i * c:.1f}" y="{y + j * c:.1f}" width="{c + 0.3:.1f}" height="{c + 0.3:.1f}" fill="{color}"/>')
    for fx, fy in finder:
        for k, fill in ((0, color), (1, "#ffffff"), (2, color)):
            parts.append(f'<rect x="{x + (fx + k) * c:.1f}" y="{y + (fy + k) * c:.1f}" width="{(7 - 2 * k) * c:.1f}" height="{(7 - 2 * k) * c:.1f}" fill="{fill}"/>')
    return "\n".join(parts)


def steps():
    """Three-step strip showing QR linking."""
    W, H = 1500, 386
    bg, card, mint, white, grey = "#111827", "#1f2a40", "#62edbb", "#ffffff", "#c3cbe0"
    titles = ["Run the login command", "A QR code appears", "Scan it on your phone"]
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
           f'<rect width="{W}" height="{H}" rx="24" fill="{bg}"/>']
    xs = [32, 523, 1014]
    for n, (x, t) in enumerate(zip(xs, titles), 1):
        out.append(f'<circle cx="{x + 26}" cy="61" r="26" fill="{mint}"/>')
        out.append(f'<text x="{x + 26}" y="71" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="28" fill="{INK}">{n}</text>')
        out.append(f'<text x="{x + 68}" y="71" font-family="DM Sans" font-weight="700" font-size="28" fill="{white}">{t}</text>')
        out.append(f'<rect x="{x}" y="112" width="452" height="238" rx="18" fill="{card}"/>')
    # 1: command
    out.append(f'<text x="258" y="212" text-anchor="middle" font-family="DejaVu Sans Mono" font-weight="700" font-size="24" fill="{mint}">npx open-whatsapp-mcp login</text>')
    out.append(f'<text x="258" y="268" text-anchor="middle" font-family="DM Sans" font-size="24" fill="{grey}">Works in any terminal</text>')
    # 2: QR in a terminal
    out.append(fake_qr(674, 140, 150, INK))
    out.append(f'<text x="749" y="330" text-anchor="middle" font-family="DM Sans" font-size="20" fill="{grey}">Example only, scan the one in your terminal</text>')
    # 3: phone path
    out.append(f'<text x="1240" y="178" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="26" fill="{white}">Linked devices</text>')
    out.append(f'<path d="M1228 200 l12 10 12 -10" stroke="{PURPLE}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>')
    out.append(f'<text x="1240" y="248" text-anchor="middle" font-family="DM Sans" font-size="24" fill="{grey}">Link a device</text>')
    out.append(f'<text x="1240" y="306" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="26" fill="{mint}">Scan the QR</text>')
    out.append("</svg>")
    return "\n".join(out)


def main():
    (OUT / "logo.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">{mark(0, 0, 128)}</svg>\n'
    )
    for name, dark in (("banner-dark", True), ("banner-light", False)):
        svg = OUT / "src" / f"{name}.svg"
        svg.write_text(banner(dark))
        subprocess.run(["rsvg-convert", "-w", "1280", str(svg), "-o", str(OUT / f"{name}.png")], check=True)
    (OUT / "banner.png").write_bytes((OUT / "banner-dark.png").read_bytes())
    svg = OUT / "src" / "pairing.svg"
    svg.write_text(steps())
    subprocess.run(["rsvg-convert", "-w", "1500", str(svg), "-o", str(OUT / "pairing.png")], check=True)


if __name__ == "__main__":
    main()

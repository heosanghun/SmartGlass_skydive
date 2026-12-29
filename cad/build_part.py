"""Build a part from a validated spec with FreeCAD. Usage: python build_part.py spec.json out_dir
Part is centred on X/Y with its bottom at Z=0; holes and pockets are cut from the top. Units: mm."""
import json, math, os, sys
import FreeCAD as App
import Part
import TechDraw

V = App.Vector
DENSITY = {"AL6061": 2.70, "AL7075": 2.81, "S45C": 7.85, "SUS304": 7.93, "BRASS": 8.50, "POM": 1.41}  # g/cm3


def wire(path, z):
    """Closed wire from points with DXF-style bulges."""
    parts = []
    for i, p in enumerate(path):
        q, b = path[(i + 1) % len(path)], p["bulge"]
        a, e, dx, dy = V(p["x"], p["y"], z), V(q["x"], q["y"], z), q["x"] - p["x"], q["y"] - p["y"]
        if abs(b) < 1e-9:
            parts.append(Part.makeLine(a, e))
        else:
            parts.append(Part.Arc(a, V((a.x + e.x + b * dy) / 2, (a.y + e.y - b * dx) / 2, z), e).toShape())
    return Part.Wire(parts)


def turned(s, a):
    s.Placement = App.Placement(V(0, 0, 0), App.Rotation(V(0, 0, 1), a)).multiply(s.Placement)
    return s


def solid(combine, shape):
    """The boolean of a ball fails silently when its seam meets an edge: then the seam is put somewhere else."""
    for a in (37, 101, 163, 211, 293):
        t = combine(shape(a))
        if t.Solids and t.isValid() and t.Volume > 1e-6:
            return t
    raise ValueError("둥근 바닥을 만들지 못했습니다")


def cavity_tool(c, h):
    """What a free-form pocket takes away, cut from the top face at z = h. The floor may slope, wind or be round."""
    f = c.get("floor") or {"type": "flat"}
    kind, d, e, r = f["type"], c["depth"], f.get("end_depth", 0), f.get("size", 0)
    deep = max(d, e) if kind in ("slope", "spiral", "dome", "ridge") else d
    low, big = deep + (1 if kind in ("bowl", "trough") else 0), 3000
    tool = Part.Face(wire(c["outline"], h - low)).extrude(V(0, 0, low + 1))
    for island in c["islands"]:
        tool = tool.cut(Part.Face(wire(island, h - low)).extrude(V(0, 0, low + 1)))
    if kind == "flat":
        return tool
    at = App.Placement(V(f["x"], f["y"], 0), App.Rotation(V(0, 0, 1), f["angle"]))

    def moved(s):
        s.Placement = at.multiply(s.Placement)
        return s

    bottom = h - deep - 5
    if kind == "slope":
        pts = [(-big, h - d), (0, h - d), (r, h - e), (big, h - e), (big, bottom), (-big, bottom)]
        side = Part.Face(Part.makePolygon([V(x, -big, z) for x, z in pts + pts[:1]]))
        return tool.cut(moved(side.extrude(V(0, 2 * big, 0))))
    if kind == "bowl":
        z = h - d + r
        return solid(tool.common, lambda a: moved(turned(Part.makeSphere(r, V(0, 0, z)).fuse(Part.makeCylinder(r, big, V(0, 0, z))), a)))
    if kind == "dome":
        z = h - d - r
        return solid(tool.cut, lambda a: moved(turned(Part.makeSphere(r, V(0, 0, z)).fuse(Part.makeCylinder(r, big, V(0, 0, z - big))), a)))
    if kind == "trough":
        z = h - d + r
        return tool.common(moved(Part.makeCylinder(r, 2 * big, V(-big, 0, z), V(1, 0, 0)).fuse(Part.makeBox(2 * big, 2 * r, big, V(-big, -r, z)))))
    if kind == "ridge":
        z = h - d - r
        return tool.cut(moved(Part.makeCylinder(r, 2 * big, V(-big, 0, z), V(1, 0, 0)).fuse(Part.makeBox(2 * big, 2 * r, big, V(-big, -r, z - big)))))
    # spiral: a winding ramp, and level ground on what is left of the turn
    whole, sense = abs(r), 1 if r > 0 else -1
    core, za, zb = 0.05, h - d, h - e
    far = 1.6 * max(math.hypot(p["x"] - f["x"], p["y"] - f["y"]) for p in c["outline"]) + 5
    ground = []
    if abs(d - e) < 1e-9:
        ground.append(Part.makeCylinder(far, za - bottom, V(0, 0, bottom)))
    else:
        n = max(8, math.ceil(whole / 5))
        steps = [(math.radians(r * i / n), za + (zb - za) * i / n) for i in range(n + 1)]
        surface = Part.BSplineSurface()
        surface.interpolate([[V(q * math.cos(a), q * math.sin(a), z) for a, z in steps] for q in (core, far / 2, far)])
        ramp = surface.toShape()
        under = ramp.extrude(V(0, 0, bottom - max(za, zb)))
        if under.Volume < 0:  # inside out: it would cut away everything but itself
            under.reverse()
        ground.append(under)
        rest = 360 - whole
        if rest > 1e-6:
            for z, first in ((zb, r if sense > 0 else r - rest / 2), (za, -rest / 2 if sense > 0 else 0)):
                piece = Part.makeCylinder(far, z - bottom, V(0, 0, bottom), V(0, 0, 1), rest / 2)
                piece.Placement = App.Placement(V(0, 0, 0), App.Rotation(V(0, 0, 1), first)).multiply(piece.Placement)
                ground.append(piece)
        ground.append(Part.makeCylinder(core * 1.01, min(za, zb) - bottom, V(0, 0, bottom)))
    for g in ground:
        tool = tool.cut(moved(g))
    if not tool.Solids or not tool.isValid():
        raise ValueError("나선 바닥을 만들지 못했습니다")
    return tool


def build(spec):
    b, h = spec["base"], spec["base"]["height"]
    if b["shape"] == "box":
        body = Part.makeBox(b["length"], b["width"], h, V(-b["length"] / 2, -b["width"] / 2, 0))
        edges = [e for e in body.Edges if abs(e.tangentAt(e.FirstParameter).z) > 0.99]  # vertical corners
    else:
        body = Part.makeCylinder(b["diameter"] / 2, h)
        edges = [e for e in body.Edges if isinstance(e.Curve, Part.Circle) and abs(e.Curve.Center.z - h) < 1e-6]  # top rim
    c = spec["corners"]
    if c["type"] == "fillet":
        body = body.makeFillet(c["size"], edges)
    elif c["type"] == "chamfer":
        body = body.makeChamfer(c["size"], edges)
    body = cut_features(body, spec, h, lambda t: t)
    # the underside is cut the same way and then mirrored in height, so X and Y stay as seen from above
    body = cut_features(body, spec.get("bottom") or {}, h, lambda t: t.mirror(V(0, 0, h / 2), V(0, 0, 1)))
    if len(body.Solids) != 1 or not body.isValid() or body.Volume <= 0:
        raise ValueError("하나의 올바른 입체가 만들어지지 않았습니다")
    return body.Solids[0]


def cut_features(body, spec, h, put):
    for p in spec.get("pockets", []):
        tool = Part.makeBox(p["length"], p["width"], p["depth"] + 1, V(p["x"] - p["length"] / 2, p["y"] - p["width"] / 2, h - p["depth"]))
        if p["corner_radius"] > 0:
            tool = tool.makeFillet(p["corner_radius"], [e for e in tool.Edges if abs(e.tangentAt(e.FirstParameter).z) > 0.99])
        body = body.cut(put(tool))
    for c in spec.get("cavities", []):
        body = body.cut(put(cavity_tool(c, h)))
    for o in spec.get("holes", []):
        depth = o["depth"] or h
        extra = 1 if depth >= h else 0
        body = body.cut(put(Part.makeCylinder(o["diameter"] / 2, depth + 1 + extra, V(o["x"], o["y"], h - depth - extra))))
        if o["cbore_diameter"] > 0:
            body = body.cut(put(Part.makeCylinder(o["cbore_diameter"] / 2, o["cbore_depth"] + 1, V(o["x"], o["y"], h - o["cbore_depth"]))))
    return body


# rotations that bring each view's screen axes onto X (right) and Y (up)
VIEWS = {
    "top": App.Matrix(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
    "front": App.Matrix(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1),
    "right": App.Matrix(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1),
    "bottom": App.Matrix(1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1),
}


def view_paths(shape, matrix):
    s = shape.copy()
    s.Placement = App.Placement(V(0, 0, 0), App.Rotation(matrix))
    groups = TechDraw.projectEx(s, V(0, 0, 1))
    out = {"visible": [], "hidden": []}
    for kind, picks in (("visible", (0, 3)), ("hidden", (5, 8))):
        for g in picks:
            if groups[g].isNull():
                continue
            for e in groups[g].Edges:
                line = isinstance(e.Curve, (Part.Line, Part.LineSegment))
                pts = [v.Point for v in (e.Vertexes[0], e.Vertexes[-1])] if line else e.discretize(48)
                out[kind].append("M" + "L".join(f"{p.x:.3f} {-p.y:.3f}" for p in pts))
    return out


def drawing(shape, below=False):
    bb = shape.BoundBox
    L, W, H = bb.XLength, bb.YLength, bb.ZLength
    m = max(L, W, H)
    gap, f = 0.28 * m, 0.045 * m
    # third-angle layout: top view above front view, right view beside front view
    cx, cx2 = 0, L / 2 + gap + W / 2
    place = {"top": (cx, 0), "front": (cx, W / 2 + gap + H), "right": (cx2, W / 2 + gap + H)}
    if below:  # something is cut from the underside: it gets a view of its own under the front view
        place["bottom"] = (cx, W / 2 + gap + H + gap + W / 2)
    x0, y0 = -L / 2 - gap, -W / 2 - gap * 0.7
    w, hgt = L + W + gap * 3, W + H + gap * 2.7 + (W + gap if below else 0)
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.3f} {y0:.3f} {w:.3f} {hgt:.3f}" font-family="sans-serif" font-size="{f:.3f}">',
           '<style>.v{fill:none;stroke:currentColor;vector-effect:non-scaling-stroke;stroke-width:2}.h{fill:none;stroke:currentColor;opacity:.55;vector-effect:non-scaling-stroke;stroke-width:1.2;stroke-dasharray:6 4}'
           '.d{fill:none;stroke:currentColor;opacity:.7;vector-effect:non-scaling-stroke;stroke-width:1}text{fill:currentColor;text-anchor:middle}</style>']
    names = {"top": "평면도", "front": "정면도", "right": "우측면도"}
    for key, (x, y) in place.items():
        p = view_paths(shape, VIEWS[key])
        svg.append(f'<g transform="translate({x:.3f} {y:.3f})"><path class="h" d="{"".join(p["hidden"])}"/><path class="v" d="{"".join(p["visible"])}"/></g>')
    top_y, fy = -W / 2 - gap * 0.25, place["front"][1]

    def dim(xa, ya, xb, yb, text):
        t = f * 0.35
        if abs(ya - yb) < 1e-9:
            svg.append(f'<path class="d" d="M{xa:.3f} {ya:.3f}H{xb:.3f}M{xa:.3f} {ya-t:.3f}v{2*t:.3f}M{xb:.3f} {ya-t:.3f}v{2*t:.3f}"/><text x="{(xa+xb)/2:.3f}" y="{ya-f*0.45:.3f}">{text}</text>')
        else:
            mx, my = xa - f * 0.45, (ya + yb) / 2
            svg.append(f'<path class="d" d="M{xa:.3f} {ya:.3f}V{yb:.3f}M{xa-t:.3f} {ya:.3f}h{2*t:.3f}M{xa-t:.3f} {yb:.3f}h{2*t:.3f}"/><text transform="translate({mx:.3f} {my:.3f}) rotate(-90)">{text}</text>')

    fmt = lambda n: f"{round(n, 3):g}"
    dim(-L / 2, top_y, L / 2, top_y, fmt(L))
    dim(-L / 2 - gap * 0.25, -W / 2, -L / 2 - gap * 0.25, W / 2, fmt(W))
    dim(-L / 2 - gap * 0.25, fy - H, -L / 2 - gap * 0.25, fy, fmt(H))
    svg.append(f'<text x="{L/2+gap*0.55:.3f}" y="0">{names["top"]}</text>')
    svg.append(f'<text x="0" y="{fy+f*1.6:.3f}">{names["front"]}</text><text x="{cx2:.3f}" y="{fy+f*1.6:.3f}">{names["right"]}</text>')
    if below:
        svg.append(f'<text x="{L/2+gap*0.55:.3f}" y="{place["bottom"][1]:.3f}">저면도</text>')
    svg.append('</svg>')
    return "".join(svg)


def main(spec_path, out):
    with open(spec_path, encoding="utf-8") as fh:
        spec = json.load(fh)
    shape = build(spec)
    shape.exportStep(os.path.join(out, "part.step"))
    size = max(shape.BoundBox.XLength, shape.BoundBox.YLength, shape.BoundBox.ZLength)
    round_floor = any((c.get("floor") or {}).get("type", "flat") != "flat" for s in (spec, spec.get("bottom") or {}) for c in s.get("cavities", []))
    shape.exportStl(os.path.join(out, "part.stl"), 0.01 if round_floor else max(0.01, min(0.1, size / 1000)))
    with open(os.path.join(out, "drawing.svg"), "w", encoding="utf-8") as fh:
        fh.write(drawing(shape, any((spec.get("bottom") or {}).values())))
    bb = shape.BoundBox
    report = {"size": [round(v, 3) for v in (bb.XLength, bb.YLength, bb.ZLength)], "volume_cm3": round(shape.Volume / 1000, 3),
              "mass_g": round(shape.Volume / 1000 * DENSITY[spec["material"]], 1), "faces": len(shape.Faces)}
    with open(os.path.join(out, "report.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh)


if __name__ == "__main__":
    try:
        main(sys.argv[1], sys.argv[2])
    except Exception as e:  # one readable line for the operator
        sys.stderr.buffer.write(f"BUILD_ERROR {e}\n".encode("utf-8"))
        sys.exit(1)

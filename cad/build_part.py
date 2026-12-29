"""Build a part from a validated spec with FreeCAD. Usage: python build_part.py spec.json out_dir, or --step file out_dir name material
Part is centred on X/Y with its bottom at Z=0; holes and pockets are cut from the top. Units: mm."""
import json, math, os, struct, sys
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


def outlined(points):
    """[(u, v, bulge)] as the path that wire() takes, for each axis."""
    return [{"x": u, "y": v, "bulge": b} for u, v, b in points]


def one_solid(s):
    """A box, cylinder, cone or prism between two planes across an axis. It is made along Z and then laid along its axis."""
    a, b, u, v = s["from"], s["to"], s["u"], s["v"]
    if s["shape"] in ("cylinder", "cone"):
        r, e = s["diameter"] / 2, (s["end_diameter"] if s["shape"] == "cone" else s["diameter"]) / 2
        body = Part.makeCylinder(r, b - a, V(u, v, a)) if abs(r - e) < 1e-9 else Part.makeCone(r, e, b - a, V(u, v, a))
    else:
        if s["shape"] == "prism":
            path = outlined([(p["u"], p["v"], p["bulge"]) for p in s["outline"]])
        else:
            l, w, r, k = s["length"] / 2, s["width"] / 2, s["radius"], math.tan(math.pi / 8)
            if r < 1e-6:
                pts = [(-l, -w, 0), (l, -w, 0), (l, w, 0), (-l, w, 0)]
            else:
                pts = [(-l + r, -w, 0), (l - r, -w, k), (l, -w + r, 0), (l, w - r, k), (l - r, w, 0), (-l + r, w, k), (-l, w - r, 0), (-l, -w + r, k)]
            pts = [p for i, p in enumerate(pts) if math.hypot(p[0] - pts[(i + 1) % len(pts)][0], p[1] - pts[(i + 1) % len(pts)][1]) > 1e-6]
            path = outlined([(u + x, v + y, c) for x, y, c in pts])
        body = Part.Face(wire(path, a)).extrude(V(0, 0, b - a))
    # (u, v, along) becomes (along, u, v) for X, (u, along, v) for Y and stays for Z
    if s["axis"] == "x":
        body = placed(body, V(0, 1, 0), V(0, 0, 1), V(1, 0, 0))
    elif s["axis"] == "y":  # turned about X and then mirrored, because X, Z, Y is a left-handed order
        body = placed(body, V(1, 0, 0), V(0, 0, 1), V(0, -1, 0)).mirror(V(0, 0, 0), V(0, 1, 0))
    return body


def placed(shape, x, y, z):
    shape = shape.copy()
    shape.Placement = App.Placement(V(0, 0, 0), App.Rotation(x, y, z, "XYZ"))
    return shape


def solids_of(s):
    out = []
    for i in range(s["count"]):
        t, turn = dict(s), math.radians(s["start_angle"] + 360 * i / s["count"])
        if s["count"] > 1:
            r = s["pitch_diameter"] / 2
            du, dv = r * math.cos(turn), r * math.sin(turn)
            t["u"], t["v"] = s["u"] + du, s["v"] + dv
            t["outline"] = [{"u": p["u"] + du, "v": p["v"] + dv, "bulge": p["bulge"]} for p in s["outline"]]
        body = one_solid(t)
        out.append(body)
        if s["mirror"] in ("x", "xy"):
            out.append(body.mirror(V(0, 0, 0), V(1, 0, 0)))
        if s["mirror"] in ("y", "xy"):
            out += [b.mirror(V(0, 0, 0), V(0, 1, 0)) for b in out[-2 if s["mirror"] == "xy" else -1:]]
    return out


def build_solids(solids):
    body = None
    for s in solids:
        tools = solids_of(s)
        if s["op"] == "cut":
            body = body.cut(tools)
        else:
            body = tools[0].fuse(tools[1:]) if body is None and len(tools) > 1 else tools[0] if body is None else body.fuse(tools)
    body = body.removeSplitter()
    if len(body.Solids) != 1 or not body.isValid() or body.Volume <= 0:
        raise ValueError(f"하나로 이어진 올바른 입체가 아닙니다 (떨어진 조각 {len(body.Solids)}개)")
    return body.Solids[0]


def build(spec):
    if spec.get("solids"):
        return build_solids(spec["solids"])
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
    "back": App.Matrix(-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1),
    "left": App.Matrix(0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0, 1),
}


def view_paths(shape, matrix, fine=48):
    s = shape.copy()
    s.Placement = App.Placement(V(0, 0, 0), App.Rotation(matrix)).multiply(s.Placement)  # a part may bring a place of its own
    groups = TechDraw.projectEx(s, V(0, 0, 1))
    out = {"visible": [], "hidden": []}
    for kind, picks in (("visible", (0, 3)), ("hidden", (5, 8))):
        for g in picks:
            if groups[g].isNull():
                continue
            for e in groups[g].Edges:
                line = isinstance(e.Curve, (Part.Line, Part.LineSegment))
                pts = [v.Point for v in (e.Vertexes[0], e.Vertexes[-1])] if line else e.discretize(fine) if isinstance(fine, int) else e.discretize(Deflection=fine)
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


def hatched(shape, matrix, at):
    """The faces where a plane z = at (in the turned part) goes through material, as one filled path."""
    s = shape.copy()
    s.Placement = App.Placement(V(0, 0, 0), App.Rotation(matrix)).multiply(s.Placement)  # a part may bring a place of its own
    d = ""
    for w in s.slice(V(0, 0, 1), at):
        pts = [p for e in w.OrderedEdges for p in (e.discretize(2 if isinstance(e.Curve, (Part.Line, Part.LineSegment)) else 40) if e.Orientation == "Forward" else e.discretize(2 if isinstance(e.Curve, (Part.Line, Part.LineSegment)) else 40)[::-1])]
        d += "M" + "L".join(f"{p.x:.3f} {-p.y:.3f}" for p in pts) + "Z"
    return d


def sheet(shape, sections, base, fine=96):
    """Six places on one sheet: from above, from the left, the front, the right, and up to three sections. For parts with more than a top and a bottom."""
    L, W, H = base["length"], base["width"], base["height"]
    gap, f = 0.2 * max(L, W, H), 0.036 * max(L, W, H)
    left, right = -L / 2 - gap - W / 2, L / 2 + gap + W / 2
    fy = W / 2 + gap + H
    items = [("top", "평면도", 0, 0, None), ("left", "좌측면도", left, fy, None), ("front", "정면도", 0, fy, None), ("right", "우측면도", right, fy, None)]
    sy = fy + gap * 1.3 + H
    free = [("y", 0, sy), ("x", right, sy), ("x", left, sy), ("y", 0, sy + gap * 1.3 + H)]
    low = fy
    for c in sections:
        spot = next((p for p in free if p[0] == c["axis"]), None)
        if not spot:
            continue
        free.remove(spot)
        low = max(low, spot[2])
        look = {("y", "+"): "front", ("y", "-"): "back", ("x", "+"): "left", ("x", "-"): "right"}[c["axis"], c["toward"]]
        items.append((look, f'단면 {c["name"]}', spot[1], spot[2], c))
    x0, y0 = left - W / 2 - gap, -W / 2 - gap
    wide, high = right + W / 2 + gap - x0, low + gap - y0
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0:.3f} {y0:.3f} {wide:.3f} {high:.3f}" font-family="sans-serif" font-size="{f:.3f}">',
           '<style>.v{fill:none;stroke:currentColor;vector-effect:non-scaling-stroke;stroke-width:1.6}.h{fill:none;stroke:currentColor;opacity:.4;vector-effect:non-scaling-stroke;stroke-width:1;stroke-dasharray:5 4}'
           '.d{fill:none;stroke:currentColor;opacity:.7;vector-effect:non-scaling-stroke;stroke-width:1}text{fill:currentColor;text-anchor:middle}</style>',
           f'<defs><pattern id="cut" width="{f*0.5:.3f}" height="{f*0.5:.3f}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V{f*0.5:.3f}" stroke="currentColor" stroke-width="{f*0.07:.3f}" opacity=".75"/></pattern></defs>']
    big = 4 * max(L, W, H)
    for key, name, x, y, c in items:
        s, extra = shape, ""
        if c:  # what lies behind the plane, seen like the front or the left view
            at, near = c["at"], 0 if c["toward"] == "+" else big
            keep = Part.makeBox(big, big, big, V(-big / 2, at - near, -big / 2) if c["axis"] == "y" else V(at - near, -big / 2, -big / 2))
            s = shape.common(keep)
            extra = f'<path fill="url(#cut)" fill-rule="evenodd" d="{hatched(shape, VIEWS[key], -at if c["toward"] == "+" else at)}"/>'
        p = view_paths(s, VIEWS[key], fine)
        hidden = "" if c else f'<path class="h" d="{"".join(p["hidden"])}"/>'
        svg.append(f'<g transform="translate({x:.3f} {y:.3f})">{extra}{hidden}<path class="v" d="{"".join(p["visible"])}"/></g>')
        svg.append(f'<text x="{x:.3f}" y="{(y + W / 2 if key == "top" else y) + f * 1.6:.3f}">{name}</text>')
    fmt, t = lambda n: f"{round(n, 3):g}", f * 0.35
    top = -W / 2 - gap * 0.3
    svg.append(f'<path class="d" d="M{-L/2:.3f} {top:.3f}H{L/2:.3f}M{-L/2:.3f} {top-t:.3f}v{2*t:.3f}M{L/2:.3f} {top-t:.3f}v{2*t:.3f}"/><text x="0" y="{top-f*0.45:.3f}">{fmt(L)}</text>')
    for x, ya, yb, n in ((-L / 2 - gap * 0.3, -W / 2, W / 2, W), (-L / 2 - gap * 0.3, fy - H, fy, H)):
        svg.append(f'<path class="d" d="M{x:.3f} {ya:.3f}V{yb:.3f}M{x-t:.3f} {ya:.3f}h{2*t:.3f}M{x-t:.3f} {yb:.3f}h{2*t:.3f}"/><text transform="translate({x-f*0.45:.3f} {(ya+yb)/2:.3f}) rotate(-90)">{fmt(n)}</text>')
    svg.append('</svg>')
    return "".join(svg)


def small_stl(shape, file, fine=0.06):
    """A binary STL: parts with many faces would make a very large text file."""
    points, faces = shape.tessellate(fine)
    with open(file, "wb") as fh:
        fh.write(b"part".ljust(80, b" ") + struct.pack("<I", len(faces)))
        for f in faces:
            fh.write(struct.pack("<12fH", 0, 0, 0, *[c for i in f for c in points[i]], 0))


def through(shape, axis):
    """The best place to cut across an axis: where the most bore wall is laid open lengthwise."""
    at, bb = {}, shape.BoundBox
    lo, hi = (bb.XMin, bb.XMax) if axis == "x" else (bb.YMin, bb.YMax)
    for q in shape.Faces:
        if isinstance(q.Surface, (Part.Cylinder, Part.Cone)):
            a, c = q.Surface.Axis, q.Surface.Center if isinstance(q.Surface, Part.Cylinder) else q.Surface.Apex
            if abs(a.x if axis == "x" else a.y) < 1e-3:
                p = round(c.x if axis == "x" else c.y, 2)
                at[p] = at.get(p, 0) + q.Area
    best = max((p for p in at if lo + 0.1 * (hi - lo) < p < hi - 0.1 * (hi - lo)), key=lambda p: at[p], default=(lo + hi) / 2)
    return round(best + 0.007, 3)  # not exactly along an edge


def straight_bores(shape):
    """Bores along x, y or z (axis), centred at u, v (the other two in order), from "from" to "to": these can be drilled."""
    walls, holes = {}, []
    for q in shape.Faces:
        if isinstance(q.Surface, Part.Cylinder) and q.Orientation == "Reversed":
            c, r = q.Surface.Center, q.ParameterRange
            along = next((k for k in "xyz" if abs(getattr(q.Surface.Axis, k)) > 0.99999), None)
            if along:
                b, up = q.optimalBoundingBox(True, False), along.upper()
                walls.setdefault((along, round(2 * q.Surface.Radius, 3), *(round(getattr(c, k), 3) for k in "xyz" if k != along)), []).append([getattr(b, up + "Min"), getattr(b, up + "Max"), r[1] - r[0]])
    for (along, d, u, v), parts in walls.items():
        stack = []
        for lo, hi, turn in sorted(parts):
            if stack and lo < stack[-1][1] + 0.01:
                stack[-1][1], stack[-1][2] = max(hi, stack[-1][1]), stack[-1][2] + turn
            else:
                stack.append([lo, hi, turn])
        holes += [{"axis": along, "u": u, "v": v, "d": d, "from": round(lo, 2), "to": round(hi, 2)} for lo, hi, turn in stack if turn > 5.5]
    return holes


def open_step(file, out, name, material):
    """Takes a finished 3D part from a STEP file as it is: nothing is read or guessed."""
    whole = Part.Shape()
    try:
        whole.read(file)
    except Exception:
        raise ValueError("파일이 망가졌거나 STEP 형식이 아닙니다") from None
    if not whole.Solids:
        raise ValueError("STEP 파일에 속이 찬 입체가 없습니다")
    shape = whole.Solids[0] if len(whole.Solids) == 1 else Part.makeCompound(whole.Solids)
    bb = shape.optimalBoundingBox(True, False)
    shape = shape.translated(V(-(bb.XMin + bb.XMax) / 2, -(bb.YMin + bb.YMax) / 2, -bb.ZMin))
    size = [round(v, 3) for v in (bb.XLength, bb.YLength, bb.ZLength)]
    base = {"shape": "box", "length": size[0], "width": size[1], "diameter": 0, "height": size[2]}
    sections = [{"name": "A-A", "axis": "y", "at": through(shape, "y"), "toward": "+"}, {"name": "B-B", "axis": "x", "at": through(shape, "x"), "toward": "+"}]
    shape.exportStep(os.path.join(out, "part.step"))
    small_stl(shape, os.path.join(out, "part.stl"), max(0.03, max(size) / 2500))
    with open(os.path.join(out, "drawing.svg"), "w", encoding="utf-8") as fh:
        fh.write(sheet(shape, sections, base, max(size) / 5000))
    walls = {}
    for q in shape.Faces:  # round walls that look inwards; together they must go all the way round, a rounded corner does not
        if isinstance(q.Surface, Part.Cylinder) and q.Orientation == "Reversed":
            c, a, r = q.Surface.Center, q.Surface.Axis, q.ParameterRange
            a = a if (round(a.x, 3), round(a.y, 3), round(a.z, 3)) > (0, 0, 0) else -a
            foot = c - a * c.dot(a)
            key = (round(2 * q.Surface.Radius, 2), *(round(n, 2) + 0.0 for n in a), *(round(n, 1) + 0.0 for n in foot))
            walls[key] = walls.get(key, 0) + r[1] - r[0]
    bores = {}
    for key, turn in walls.items():
        if turn > 5.5:
            bores[key[0]] = bores.get(key[0], 0) + 1
    spec = {"name": name, "material": material, "base": base, "holes": [], "pockets": [], "cavities": [], "bottom": {"holes": [], "pockets": [], "cavities": []},
            "corners": {"type": "none", "size": 0}, "solids": [], "sections": sections, "step": True}
    report = {"size": size, "volume_cm3": round(shape.Volume / 1000, 3), "mass_g": round(shape.Volume / 1000 * DENSITY[material], 1), "faces": len(shape.Faces),
              "bores": [{"diameter": d, "count": n} for d, n in sorted(bores.items(), reverse=True)], "holes": straight_bores(shape)}
    for file, data in (("spec.json", spec), ("report.json", report)):
        with open(os.path.join(out, file), "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)


def main(spec_path, out):
    with open(spec_path, encoding="utf-8") as fh:
        spec = json.load(fh)
    shape = build(spec)
    bb = shape.BoundBox  # before it is meshed: afterwards it is that of the triangles
    shape.exportStep(os.path.join(out, "part.step"))
    size = max(shape.BoundBox.XLength, shape.BoundBox.YLength, shape.BoundBox.ZLength)
    round_floor = any((c.get("floor") or {}).get("type", "flat") != "flat" for s in (spec, spec.get("bottom") or {}) for c in s.get("cavities", []))
    if spec.get("solids"):
        small_stl(shape, os.path.join(out, "part.stl"))
    else:
        shape.exportStl(os.path.join(out, "part.stl"), 0.01 if round_floor else max(0.01, min(0.1, size / 1000)))
    with open(os.path.join(out, "drawing.svg"), "w", encoding="utf-8") as fh:
        fh.write(sheet(shape, spec.get("sections", []), spec["base"]) if spec.get("solids") else drawing(shape, any((spec.get("bottom") or {}).values())))
    report = {"size": [round(v, 3) for v in (bb.XLength, bb.YLength, bb.ZLength)], "volume_cm3": round(shape.Volume / 1000, 3),
              "mass_g": round(shape.Volume / 1000 * DENSITY[spec["material"]], 1), "faces": len(shape.Faces)}
    if spec.get("solids"):
        report["holes"] = straight_bores(shape)
    with open(os.path.join(out, "report.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh)


if __name__ == "__main__":
    try:
        open_step(*sys.argv[2:6]) if sys.argv[1] == "--step" else main(sys.argv[1], sys.argv[2])
    except Exception as e:  # one readable line for the operator
        sys.stderr.buffer.write(f"BUILD_ERROR {e}\n".encode("utf-8"))
        sys.exit(1)

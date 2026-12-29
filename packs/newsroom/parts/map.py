#!/usr/bin/env python3
"""Writes map-data.js: the world's land, lakes and borders for the Map graphic, packed as text.

Source: Natural Earth 1:50m (public domain, naturalearthdata.com). Needs pyshp. Give it a folder
that holds the four unpacked downloads:
  python3 map.py <folder>
ne_50m_land, ne_50m_lakes, ne_50m_admin_0_boundary_lines_land.
A border that Natural Earth does not call an international boundary (disputed, a line of control,
not settled) goes into a list of its own, and the graphic draws that list dotted.
"""
import os
import sys

import shapefile

ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_!*,:;[]{}|~^@%$+"
BASE, SHORT = len(ALPHABET), 64  # below SHORT a step takes one letter, else two


def thin(points, off):
    """Douglas-Peucker: drops points nearer than `off` degrees to the line between their neighbours."""
    if len(points) < 3:
        return points
    keep, todo = {0, len(points) - 1}, [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        length, far, at = dx * dx + dy * dy, 0, None
        for i in range(a + 1, b):
            x, y = points[i]
            t = 0 if not length else max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / length))
            d = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if d > far:
                far, at = d, i
        if far > off * off:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def whole(n):
    return ALPHABET[n // BASE // BASE] + ALPHABET[n // BASE % BASE] + ALPHABET[n % BASE]


def step(d):
    n = d * 2 if d >= 0 else -d * 2 - 1
    if n < SHORT:
        return ALPHABET[n]
    n -= SHORT
    return ALPHABET[SHORT + n // BASE] + ALPHABET[n % BASE]


def pack(lines, off, least=2):
    text = ""
    for line in lines:
        grid = []
        for x, y in thin(line, off):
            p = (round(x * 100) + 18000, round(y * 100) + 9000)
            # A step has room for 6 degrees. A longer one gets points on the way.
            while grid and max(abs(p[0] - grid[-1][0]), abs(p[1] - grid[-1][1])) > 600:
                q = grid[-1]
                far = max(abs(p[0] - q[0]), abs(p[1] - q[1])) / 600
                grid.append((q[0] + round((p[0] - q[0]) / far), q[1] + round((p[1] - q[1]) / far)))
            if not grid or p != grid[-1]:
                grid.append(p)
        if len(grid) < least:
            continue
        text += whole(len(grid)) + whole(grid[0][0]) + whole(grid[0][1])
        for a, b in zip(grid, grid[1:]):
            text += step(b[0] - a[0]) + step(b[1] - a[1])
    return text


def parts(shape):
    ends = list(shape.parts) + [len(shape.points)]
    return [shape.points[a:b] for a, b in zip(ends, ends[1:])]


def main(folder):
    read = lambda name: shapefile.Reader(os.path.join(folder, name, name + ".shp"))
    land = [ring for shape in read("ne_50m_land").iterShapes() for ring in parts(shape)]
    lakes = [ring for one in read("ne_50m_lakes").iterShapeRecords() if one.record["scalerank"] <= 3 for ring in parts(one.shape)]
    agreed, open_ = [], []
    for one in read("ne_50m_admin_0_boundary_lines_land").iterShapeRecords():
        (agreed if one.record["FEATURECLA"].startswith("International") else open_).extend(parts(one.shape))
    data = {"land": pack(land, 0.012, 4), "lakes": pack(lakes, 0.015, 4), "borders": pack(agreed, 0.012), "open": pack(open_, 0.008)}
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "map-data.js"), "w", newline="\n") as out:
        out.write("// The world, from Natural Earth 1:50m (public domain). Made by map.py. mapLines() in map.js reads it.\nvar MAP = {\n")
        out.write(",\n".join(f"  {name}: '{text}'" for name, text in data.items()) + "\n};\n")
    print({name: len(text) for name, text in data.items()})


main(sys.argv[1])

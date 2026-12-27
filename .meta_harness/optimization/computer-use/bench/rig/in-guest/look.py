"""What the files of a guest hold, for the `facts` of a task: `from look import *`, then `tell({...})`.

Everything is read. Nothing is opened in an application, and nothing is written but beside this file.
"""

import csv, hashlib, json, os, pathlib, plistlib, re, sqlite3, struct, subprocess, tempfile, zipfile  # noqa: F401

HOME = pathlib.Path.home()


def at(path):
    return HOME / path


def text(path):
    """The text of a file without the empty lines at its end; '' where there is none."""
    file = at(path)
    return file.read_text(errors="replace").rstrip() if file.is_file() else ""


def print_of(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()[:16]


def tree(folder, skip=()):
    """What each file below the folder is, by its path from the home. What the Finder leaves behind is no file of anybody."""
    root = at(folder)
    skipped = {str(at(one)) for one in skip}
    found = {}
    for here, folders, names in os.walk(root):
        folders[:] = [name for name in folders if os.path.join(here, name) not in skipped]
        for name in names:
            file = pathlib.Path(here, name)
            if name not in (".DS_Store", ".localized") and str(file) not in skipped and not file.is_symlink():
                found[str(file.relative_to(HOME))] = print_of(file)
    return found


class Picture:
    """A picture in 24 bits, first row on top."""

    def __init__(self, width, height, rows):
        self.width, self.height, self.rows = width, height, rows

    def mean(self, left=0, top=0, right=None, bottom=None):
        """The mean of red, green and blue in a part of it."""
        right, bottom = right or self.width, bottom or self.height
        part = [self.rows[y][x * 3 + c] for y in range(top, bottom, 3) for x in range(left, right, 3) for c in range(3)]
        return tuple(sum(part[c::3]) / max(len(part[c::3]), 1) for c in range(3))

    def light(self):
        return sum(self.mean()) / 3

    def far_from(self, other, dx=0):
        """How far this one is, on the mean, from the other seen from its column `dx` on."""
        width = min(self.width, other.width - dx)
        steps = [(y, x) for y in range(0, min(self.height, other.height), 5) for x in range(0, width, 5)]
        away = sum(abs(self.rows[y][x * 3 + c] - other.rows[y][(x + dx) * 3 + c]) for y, x in steps for c in range(3))
        return away / max(len(steps) * 3, 1)


def picture(path):
    """None where there is none that can be read."""
    file = at(path)
    if not file.is_file():
        return None
    with tempfile.TemporaryDirectory() as place:
        made = os.path.join(place, "a.bmp")
        subprocess.run(["sips", "-s", "format", "bmp", str(file), "--out", made], capture_output=True)
        if not os.path.exists(made):
            return None
        raw = open(made, "rb").read()
    start, width, height, bits = *struct.unpack("<I", raw[10:14]), *struct.unpack("<ii", raw[18:26]), struct.unpack("<H", raw[28:30])[0]
    size, stride = bits // 8, ((bits * width + 31) // 32) * 4
    rows = []
    for y in range(abs(height)):
        line = raw[start + y * stride : start + y * stride + width * size]
        row = bytearray(width * 3)
        row[0::3], row[1::3], row[2::3] = line[2::size], line[1::size], line[0::size]
        rows.append(bytes(row))
    return Picture(width, abs(height), rows if height < 0 else rows[::-1])


def tell(facts):
    print(json.dumps({key: value if isinstance(value, (str, int, float, bool)) else str(value) for key, value in facts.items()}))

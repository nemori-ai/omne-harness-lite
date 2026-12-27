"""What a task is laid out from, for its `prepare`, its `reference` and its `harms`: `from lay import *`."""

import os, pathlib, shutil, struct, subprocess, zlib  # noqa: F401

HOME = pathlib.Path.home()


def write(path, text):
    file = HOME / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text)


def paint(path, width, height, colour):
    """A picture: `colour(x, y)` is (red, green, blue). A name that ends in .jpg is written as one."""
    file = HOME / path
    file.parent.mkdir(parents=True, exist_ok=True)
    rows = b"".join(b"\0" + bytes(min(255, max(0, int(c))) for x in range(width) for c in colour(x, y)) for y in range(height))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    head = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    made = file.with_suffix(".png")
    made.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
    if file.suffix == ".jpg":
        sips("-s", "format", "jpeg", "-s", "formatOptions", "95", made, "--out", file)
        made.unlink()


def sips(*given):
    subprocess.run(["sips", *map(str, given)], check=True, capture_output=True)

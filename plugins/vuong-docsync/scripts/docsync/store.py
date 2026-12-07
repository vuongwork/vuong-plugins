"""How a source file is kept in the mirror: Office files (.xlsx / .xlsm / .docx) without zip compression.

An Office file is a zip. Saved again with one cell changed, every part is compressed anew, so git sees two
unrelated files and keeps a whole copy per version. The same zip without compression (ZIP_STORED) is still a
file Excel / Word opens; its parts are the original parts byte for byte, and git packs one version as a small
delta of the one before (a 6 MB DD: ~2 KB per edit instead of ~4.7 MB).

What differs from the original file is only the zip packing, so every version records the original's size and
sha256 (CHANGES.md); `same_parts` checks, before each commit, that every part is the same as in the original.
A file that is not a zip (an encrypted workbook, a PDF, a draw.io file) is kept as it is.
"""
from __future__ import annotations

import hashlib
import io
import zipfile

ZIPPED = (".xlsx", ".xlsm", ".docx")


def stored(data: bytes) -> bytes:
    """The same zip, every part uncompressed, in the same order with the same names, times and attributes.
    Not a zip: the bytes unchanged. The result depends only on the input (same input, same bytes)."""
    try:
        src = zipfile.ZipFile(io.BytesIO(data))
        infos = src.infolist()
    except (zipfile.BadZipFile, OSError, ValueError):
        return data
    if all(i.compress_type == zipfile.ZIP_STORED for i in infos):
        return data
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as dst:
        for i in infos:
            info = zipfile.ZipInfo(i.filename, i.date_time)
            info.compress_type = zipfile.ZIP_STORED
            info.external_attr, info.create_system, info.comment = i.external_attr, i.create_system, i.comment
            dst.writestr(info, src.read(i))
    return out.getvalue()


def same_parts(a: bytes, b: bytes) -> bool:
    """Two zips with the same parts (names, order, contents byte for byte); for non-zips: the same bytes."""
    try:
        za, zb = zipfile.ZipFile(io.BytesIO(a)), zipfile.ZipFile(io.BytesIO(b))
    except (zipfile.BadZipFile, OSError, ValueError):
        return a == b
    names = [i.filename for i in za.infolist()]
    return names == [i.filename for i in zb.infolist()] and all(za.read(n) == zb.read(n) for n in names)


def for_mirror(data: bytes, suffix: str) -> bytes:
    """The bytes to commit for a source file of this suffix; raises if a part would not be the original's."""
    if suffix.lower() not in ZIPPED:
        return data
    out = stored(data)
    if out is not data and not same_parts(data, out):
        raise RuntimeError("uncompressed copy differs from the original file")
    return out


def original_line(data: bytes) -> str:
    """For CHANGES.md: which original file this version is."""
    return f"{len(data):,} bytes, sha256 {hashlib.sha256(data).hexdigest()}"

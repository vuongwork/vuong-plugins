"""Excel number format -> displayed text, for the common cases.

Returns None when a format is not supported: the caller then keeps the raw
value and flags the format, instead of guessing what Excel shows.
"""
from __future__ import annotations

import datetime as dt
import re

_MONTHS = ["January", "February", "March", "April", "May", "June", "July",
           "August", "September", "October", "November", "December"]
_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_BUILTIN = {"mm-dd-yy": "mm-dd-yy", "d-mmm-yy": "d-mmm-yy", "d-mmm": "d-mmm", "mmm-yy": "mmm-yy",
            "h:mm AM/PM": "h:mm AM/PM", "h:mm:ss AM/PM": "h:mm:ss AM/PM", "h:mm": "h:mm",
            "h:mm:ss": "h:mm:ss", "m/d/yy h:mm": "m/d/yy h:mm"}


def _section(fmt: str, value) -> str:
    parts = _split(fmt)
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if len(parts) >= 2 and value < 0:
            return parts[1]
        if len(parts) >= 3 and value == 0:
            return parts[2]
    return parts[0]


def _split(fmt: str) -> list[str]:
    out, cur, q = [], "", False
    i = 0
    while i < len(fmt):
        ch = fmt[i]
        if ch == '"':
            q = not q
        if ch == "\\" and i + 1 < len(fmt):
            cur += fmt[i:i + 2]
            i += 2
            continue
        if ch == ";" and not q:
            out.append(cur)
            cur = ""
        else:
            cur += ch
        i += 1
    out.append(cur)
    return out


def _clean(sec: str) -> str:
    sec = re.sub(r"\[\$[^\]]*\]", "", sec)          # locale [$-409]
    sec = re.sub(r"\[(?:Red|Blue|Black|Green|White|Yellow|Magenta|Cyan|Color\d+)\]", "", sec, flags=re.I)
    sec = re.sub(r"_.", " ", sec)                     # padding _)
    sec = re.sub(r"\*.", "", sec)                     # fill *-
    return sec


def _tokens(sec: str):
    """Yield (kind, text): kind 'lit' for literals, 'code' otherwise."""
    i = 0
    while i < len(sec):
        ch = sec[i]
        if ch == '"':
            j = sec.index('"', i + 1) if '"' in sec[i + 1:] else len(sec)
            yield "lit", sec[i + 1:j]
            i = j + 1
        elif ch == "\\" and i + 1 < len(sec):
            yield "lit", sec[i + 1]
            i += 2
        else:
            yield "code", ch
            i += 1


def _format_date(value, sec: str) -> str | None:
    if isinstance(value, dt.date) and not isinstance(value, dt.datetime):
        value = dt.datetime.combine(value, dt.time())
    if isinstance(value, dt.time):
        value = dt.datetime.combine(dt.date(1900, 1, 1), value)
    if not isinstance(value, dt.datetime):
        return None
    ampm = bool(re.search(r"AM/PM|A/P", sec, re.I))
    sec = re.sub(r"AM/PM", "", sec, flags=re.I)
    sec = re.sub(r"A/P", "", sec, flags=re.I)
    # collapse into runs of the same letter
    runs: list[tuple[str, str]] = []
    for kind, t in _tokens(sec):
        if kind == "code" and runs and runs[-1][0] == "code" and runs[-1][1][-1].lower() == t.lower() and t.isalpha():
            runs[-1] = ("code", runs[-1][1] + t)
        else:
            runs.append((kind, t))
    out, prev_h = [], False
    for idx, (kind, t) in enumerate(runs):
        if kind == "lit":
            out.append(t)
            continue
        low = t.lower()
        nxt = next((r[1].lower() for r in runs[idx + 1:] if r[0] == "code" and r[1].isalpha()), "")
        if low.startswith("y"):
            out.append(f"{value.year:04d}" if len(low) > 2 else f"{value.year % 100:02d}")
        elif low.startswith("m") and low not in ("am",):
            minute = prev_h or nxt.startswith("s")
            if minute and len(low) <= 2:
                out.append(f"{value.minute:02d}" if len(low) == 2 else str(value.minute))
            elif len(low) == 1:
                out.append(str(value.month))
            elif len(low) == 2:
                out.append(f"{value.month:02d}")
            elif len(low) == 3:
                out.append(_MONTHS[value.month - 1][:3])
            elif len(low) == 5:
                out.append(_MONTHS[value.month - 1][0])
            else:
                out.append(_MONTHS[value.month - 1])
        elif low.startswith("d"):
            out.append([str(value.day), f"{value.day:02d}", _DAYS[value.weekday()][:3]][min(len(low), 4) - 1]
                       if len(low) < 4 else _DAYS[value.weekday()])
        elif low.startswith("h"):
            h = value.hour % 12 or 12 if ampm else value.hour
            out.append(f"{h:02d}" if len(low) >= 2 else str(h))
            prev_h = True
            continue
        elif low.startswith("s"):
            out.append(f"{value.second:02d}" if len(low) >= 2 else str(value.second))
        elif t in ("", ""):
            am = value.hour < 12
            out.append(("AM" if am else "PM") if t == "" else ("A" if am else "P"))
        elif t in "/-.:, " or not t.isalpha():
            if t != "@":
                out.append(t)
            continue  # separators keep the hour context for "h:mm"
        else:
            return None
        prev_h = False
    return "".join(out)


def _format_number(value: float, sec: str, has_neg_section: bool = False) -> str | None:
    if "@" in sec:
        return None
    percent = sec.count("%")
    body = "".join(t for k, t in _tokens(sec) if k == "code")
    if re.search(r"[^0#?.,%\sE+\-()]", body):
        return None
    if "E" in body.upper():
        return None
    v = value * (100 ** percent)
    num = re.sub(r"[^0#?.,]", "", body)
    if not num:
        return None
    # trailing commas scale by 1000
    while num.endswith(","):
        v /= 1000
        num = num[:-1]
    intpart, _, frac = num.partition(".")
    decimals = len(frac)
    thousands = "," in intpart
    min_int = intpart.replace(",", "").count("0")
    from decimal import ROUND_HALF_UP, Decimal
    q = Decimal(repr(abs(v))).quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_HALF_UP)
    s = f"{q:,.{decimals}f}" if thousands else f"{q:.{decimals}f}"
    ip, _, fp = s.partition(".")
    digits = ip.replace(",", "")
    if len(digits) < min_int:
        digits = digits.rjust(min_int, "0")
        ip = f"{int(digits):,}".rjust(len(digits), "0") if thousands else digits
    if min_int == 0 and digits == "0":
        ip = ""
    s = ip + ("." + fp if decimals else "")
    # literals around the number
    pre, post, seen = [], [], False
    for k, t in _tokens(sec):
        if k == "code" and t in "0#?.,":
            seen = True
            continue
        (post if seen else pre).append(t)
    sign = "-" if v < 0 and not has_neg_section else ""
    return sign + "".join(pre) + s + "".join(post)


def display(value, fmt: str | None) -> str | None:
    """Displayed text, or None if this format is not supported."""
    if not fmt or fmt == "General":
        return None
    fmt = _BUILTIN.get(fmt, fmt)
    sec = _clean(_section(fmt, value))
    if isinstance(value, str):
        # text section: '@' shows the text; other formats do not change text
        parts = _split(fmt)
        if len(parts) >= 4:
            return "".join(t if k == "lit" else (value if t == "@" else "") for k, t in _tokens(_clean(parts[3])))
        return value
    if isinstance(value, (dt.datetime, dt.date, dt.time)):
        return _format_date(value, sec)
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if re.search(r"[ymdhs]", re.sub(r'"[^"]*"', "", sec), re.I):
            return None  # date format on a serial number: openpyxl normally converts already
        return _format_number(value, sec, len(_split(fmt)) >= 2)
    return None

export function generateJarvisPythonScript(): string {
  return `#!/usr/bin/env python3
"""
J.A.R.V.I.S. Local Windows Edge Agent (Direct Profile Switcher)
---------------------------------------------------------------
Directly opens and switches between your real signed-in Microsoft Edge profiles
on Windows (--profile-directory=...), checks Rewards Dashboard, reloads Bing so
coins sync cleanly, types meaningful searches with irregular human timing,
pauses with doubts when needed, and speaks in Hindi/English.
"""

import base64
import ctypes
from ctypes import wintypes
import json
import os
import queue
import random
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zlib
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import pyttsx3
except ImportError:
    pyttsx3 = None

try:
    import comtypes
    from comtypes.client import CreateObject, GetModule
except ImportError:
    comtypes = None
    CreateObject = None
    GetModule = None


BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = 8765


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def get_edge_user_data_dir() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "Microsoft" / "Edge" / "User Data"
    return Path.home() / "AppData" / "Local" / "Microsoft" / "Edge" / "User Data"


def find_msedge_exe() -> str:
    candidates = [
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\\Program Files (x86)"))
        / "Microsoft"
        / "Edge"
        / "Application"
        / "msedge.exe",
        Path(os.environ.get("PROGRAMFILES", r"C:\\Program Files"))
        / "Microsoft"
        / "Edge"
        / "Application"
        / "msedge.exe",
        Path(os.environ.get("LOCALAPPDATA", ""))
        / "Microsoft"
        / "Edge"
        / "Application"
        / "msedge.exe",
    ]
    for path in candidates:
        if path.exists():
            return str(path)
    which_edge = shutil.which("msedge") or shutil.which("msedge.exe")
    if which_edge:
        return which_edge
    return "msedge.exe"


def discover_edge_profiles(limit: int = 30):
    user_data = get_edge_user_data_dir()
    local_state_path = user_data / "Local State"
    profiles = []

    if local_state_path.exists():
        try:
            data = json.loads(local_state_path.read_text(encoding="utf-8"))
            info_cache = data.get("profile", {}).get("info_cache", {})
            for folder_name, meta in info_cache.items():
                if folder_name.startswith("Guest") or folder_name == "System Profile":
                    continue
                display_name = meta.get("name") or folder_name
                email_hint = meta.get("user_name") or ""
                profiles.append({
                    "profileDir": folder_name,
                    "displayName": display_name,
                    "emailHint": email_hint,
                })
        except Exception as exc:
            print(f"[JARVIS] Could not parse Local State: {exc}")

    def sort_key(item):
        folder = item["profileDir"]
        if folder == "Default":
            return (0, 0, "")
        if folder.startswith("Profile "):
            suffix = folder.replace("Profile ", "", 1).strip()
            if suffix.isdigit():
                return (1, int(suffix), folder)
        return (2, 0, folder)

    profiles.sort(key=sort_key)
    return profiles[:limit]


# ---------------------------------------------------------------------------
# Native Windows Win32 + SendInput helpers (64-bit safe)
# ---------------------------------------------------------------------------
if sys.platform == "win32":
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    try:
        ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32.SetProcessDPIAware()
        except Exception:
            pass

    ULONG_PTR = ctypes.c_size_t
    INPUT_MOUSE = 0
    INPUT_KEYBOARD = 1
    KEYEVENTF_EXTENDEDKEY = 0x0001
    KEYEVENTF_KEYUP = 0x0002
    KEYEVENTF_UNICODE = 0x0004
    MOUSEEVENTF_LEFTDOWN = 0x0002
    MOUSEEVENTF_LEFTUP = 0x0004
    MOUSEEVENTF_WHEEL = 0x0800
    SW_SHOW = 5
    SW_MINIMIZE = 6
    SW_RESTORE = 9
    SW_MAXIMIZE = 3
    HWND_TOPMOST = -1
    HWND_NOTOPMOST = -2
    SWP_NOSIZE = 0x0001
    SWP_NOMOVE = 0x0002
    SWP_SHOWWINDOW = 0x0040
    WM_CLOSE = 0x0010
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

    VK_BACK = 0x08
    VK_RETURN = 0x0D
    VK_CONTROL = 0x11
    VK_MENU = 0x12
    VK_ESCAPE = 0x1B
    VK_HOME = 0x24
    VK_LEFT = 0x25
    VK_F5 = 0x74

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", ctypes.c_long),
            ("dy", ctypes.c_long),
            ("mouseData", ctypes.c_uint32),
            ("dwFlags", ctypes.c_uint32),
            ("time", ctypes.c_uint32),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", ctypes.c_uint16),
            ("wScan", ctypes.c_uint16),
            ("dwFlags", ctypes.c_uint32),
            ("time", ctypes.c_uint32),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ("uMsg", ctypes.c_uint32),
            ("wParamL", ctypes.c_uint16),
            ("wParamH", ctypes.c_uint16),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [
            ("mi", MOUSEINPUT),
            ("ki", KEYBDINPUT),
            ("hi", HARDWAREINPUT),
        ]

    class INPUT(ctypes.Structure):
        _fields_ = [
            ("type", ctypes.c_uint32),
            ("union", _INPUT_UNION),
        ]

    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _send_inputs(inputs):
        arr = (INPUT * len(inputs))(*inputs)
        user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))

    def _vk_down(vk: int) -> INPUT:
        inp = INPUT()
        inp.type = INPUT_KEYBOARD
        inp.union.ki = KEYBDINPUT(wVk=vk, wScan=0, dwFlags=0, time=0, dwExtraInfo=0)
        return inp

    def _vk_up(vk: int) -> INPUT:
        inp = INPUT()
        inp.type = INPUT_KEYBOARD
        inp.union.ki = KEYBDINPUT(wVk=vk, wScan=0, dwFlags=KEYEVENTF_KEYUP, time=0, dwExtraInfo=0)
        return inp

    def press_key(vk: int):
        _send_inputs([_vk_down(vk), _vk_up(vk)])

    def press_combo(mod_vk: int, vk: int):
        _send_inputs([_vk_down(mod_vk), _vk_down(vk), _vk_up(vk), _vk_up(mod_vk)])

    def type_unicode_char(ch: str):
        code = ord(ch)
        down = INPUT()
        down.type = INPUT_KEYBOARD
        down.union.ki = KEYBDINPUT(wVk=0, wScan=code, dwFlags=KEYEVENTF_UNICODE, time=0, dwExtraInfo=0)
        up = INPUT()
        up.type = INPUT_KEYBOARD
        up.union.ki = KEYBDINPUT(
            wVk=0, wScan=code, dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time=0, dwExtraInfo=0
        )
        _send_inputs([down, up])

    def type_text_human(text: str, min_ms: int = 35, max_ms: int = 95, stop_event=None, pause_event=None, target_hwnd: int = 0):
        for ch in text:
            if stop_event is not None and stop_event.is_set():
                return False
            if pause_event is not None and not pause_event.is_set():
                while not pause_event.is_set():
                    if stop_event is not None and stop_event.is_set():
                        return False
                    time.sleep(0.2)
                if target_hwnd and not ensure_edge_foreground(target_hwnd):
                    return False
            if target_hwnd and not is_foreground_edge(target_hwnd):
                if not ensure_edge_foreground(target_hwnd):
                    return False
            type_unicode_char(ch)
            if ch == " ":
                delay = random.uniform(0.09, 0.22)
            else:
                delay = random.uniform(min_ms / 1000.0, max_ms / 1000.0)
            if stop_event is not None:
                if stop_event.wait(delay):
                    return False
            else:
                time.sleep(delay)
            if random.random() < 0.05:
                pause = random.uniform(0.14, 0.34)
                if stop_event is not None:
                    if stop_event.wait(pause):
                        return False
                else:
                    time.sleep(pause)
        return True

    def click_at(x: int, y: int):
        user32.SetCursorPos(int(x), int(y))
        time.sleep(random.uniform(0.08, 0.18))
        down = INPUT()
        down.type = INPUT_MOUSE
        down.union.mi = MOUSEINPUT(dx=0, dy=0, mouseData=0, dwFlags=MOUSEEVENTF_LEFTDOWN, time=0, dwExtraInfo=0)
        up = INPUT()
        up.type = INPUT_MOUSE
        up.union.mi = MOUSEINPUT(dx=0, dy=0, mouseData=0, dwFlags=MOUSEEVENTF_LEFTUP, time=0, dwExtraInfo=0)
        _send_inputs([down, up])

    def scroll_wheel(delta_clicks: int):
        # Negative = scroll down, positive = scroll up (120 per notch)
        wheel = INPUT()
        wheel.type = INPUT_MOUSE
        wheel.union.mi = MOUSEINPUT(
            dx=0,
            dy=0,
            mouseData=ctypes.c_uint32(delta_clicks * 120).value,
            dwFlags=MOUSEEVENTF_WHEEL,
            time=0,
            dwExtraInfo=0,
        )
        _send_inputs([wheel])

    def _get_process_image_name(pid: int) -> str:
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(512)
            size = wintypes.DWORD(512)
            if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                return buf.value.lower()
            return ""
        finally:
            kernel32.CloseHandle(handle)

    def get_window_title(hwnd: int) -> str:
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return ""
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        return buf.value

    def get_window_rect(hwnd: int):
        rect = wintypes.RECT()
        if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return (int(rect.left), int(rect.top), int(rect.right - rect.left), int(rect.bottom - rect.top))
        return None

    def get_window_dpi_scale(hwnd: int) -> float:
        try:
            dpi = user32.GetDpiForWindow(hwnd)
            if dpi and dpi >= 72:
                return max(1.0, min(2.5, float(dpi) / 96.0))
        except Exception:
            pass
        return 1.0

    def get_render_hwnd_rect(hwnd: int):
        best = None
        best_area = 0

        def child_cb(ch, _lp):
            nonlocal best, best_area
            cls_buf = ctypes.create_unicode_buffer(128)
            user32.GetClassNameW(ch, cls_buf, 128)
            cname = cls_buf.value
            if cname in ("Chrome_RenderWidgetHostHWND", "Intermediate D3D Window"):
                r = wintypes.RECT()
                if user32.GetWindowRect(ch, ctypes.byref(r)):
                    w = int(r.right - r.left)
                    h = int(r.bottom - r.top)
                    area = w * h
                    if w > 300 and h > 200 and (cname == "Chrome_RenderWidgetHostHWND" or area > best_area):
                        best = (int(r.left), int(r.top), w, h)
                        best_area = area
                        if cname == "Chrome_RenderWidgetHostHWND":
                            return False
            return True

        try:
            user32.EnumChildWindows(hwnd, EnumWindowsProc(child_cb), 0)
        except Exception:
            pass
        return best

    def get_edge_hwnds() -> set:
        found = set()

        def callback(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            cls_buf = ctypes.create_unicode_buffer(128)
            user32.GetClassNameW(hwnd, cls_buf, 128)
            if cls_buf.value != "Chrome_WidgetWin_1":
                return True
            if user32.GetWindowTextLengthW(hwnd) <= 0:
                return True
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            exe_name = _get_process_image_name(pid.value)
            if exe_name.endswith("msedge.exe"):
                found.add(int(hwnd))
            return True

        user32.EnumWindows(EnumWindowsProc(callback), 0)
        return found

    def is_edge_hwnd_valid(hwnd: int) -> bool:
        if not hwnd or not user32.IsWindow(hwnd):
            return False
        try:
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            return _get_process_image_name(pid.value).endswith("msedge.exe")
        except Exception:
            return False

    def is_foreground_edge(hwnd: int = 0) -> bool:
        try:
            fg = int(user32.GetForegroundWindow() or 0)
            if not fg or not user32.IsWindow(fg):
                return False
            if hwnd:
                if fg == int(hwnd):
                    return is_edge_hwnd_valid(hwnd)
                return False
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(fg, ctypes.byref(pid))
            return _get_process_image_name(pid.value).endswith("msedge.exe")
        except Exception:
            return False

    def focus_and_maximize(hwnd: int) -> bool:
        if not is_edge_hwnd_valid(hwnd):
            return False
        try:
            try:
                user32.AllowSetForegroundWindow(-1)
            except Exception:
                pass
            for attempt in range(3):
                if user32.IsIconic(hwnd):
                    user32.ShowWindow(hwnd, SW_RESTORE)
                else:
                    user32.ShowWindow(hwnd, SW_SHOW)
                    user32.ShowWindow(hwnd, SW_MAXIMIZE)
                fg = user32.GetForegroundWindow()
                if fg != hwnd:
                    if attempt == 1:
                        # Extended ALT pulse bypasses Windows ForegroundLockTimeout when switching back from Chrome
                        _send_inputs([
                            INPUT(type=INPUT_KEYBOARD, union=_INPUT_UNION(ki=KEYBDINPUT(wVk=VK_MENU, wScan=0, dwFlags=KEYEVENTF_EXTENDEDKEY, time=0, dwExtraInfo=0))),
                            INPUT(type=INPUT_KEYBOARD, union=_INPUT_UNION(ki=KEYBDINPUT(wVk=VK_MENU, wScan=0, dwFlags=KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, time=0, dwExtraInfo=0))),
                        ])
                    elif attempt == 2:
                        # Cycle minimize -> maximize to reliably force Z-order above Chrome on Windows 11
                        user32.ShowWindow(hwnd, SW_MINIMIZE)
                        time.sleep(0.06)
                        user32.ShowWindow(hwnd, SW_MAXIMIZE)
                    cur_tid = kernel32.GetCurrentThreadId()
                    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
                    tgt_tid = user32.GetWindowThreadProcessId(hwnd, None)
                    if fg_tid:
                        user32.AttachThreadInput(cur_tid, fg_tid, True)
                    if tgt_tid:
                        user32.AttachThreadInput(cur_tid, tgt_tid, True)
                    try:
                        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
                        user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
                        user32.BringWindowToTop(hwnd)
                        user32.SetForegroundWindow(hwnd)
                        user32.SetFocus(hwnd)
                    finally:
                        if fg_tid:
                            user32.AttachThreadInput(cur_tid, fg_tid, False)
                        if tgt_tid:
                            user32.AttachThreadInput(cur_tid, tgt_tid, False)
                else:
                    user32.SetForegroundWindow(hwnd)
                time.sleep(0.20)
                if user32.GetForegroundWindow() == hwnd:
                    return True
            return user32.GetForegroundWindow() == hwnd
        except Exception:
            return False

    def ensure_edge_foreground(hwnd: int) -> bool:
        if is_foreground_edge(hwnd):
            return True
        return focus_and_maximize(hwnd)

    def close_edge_hwnd(hwnd: int):
        if is_edge_hwnd_valid(hwnd):
            user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)

    CF_UNICODETEXT = 13
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = wintypes.BOOL

    def read_clipboard_text() -> str:
        opened = False
        try:
            if not user32.OpenClipboard(None):
                return ""
            opened = True
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if not handle:
                return ""
            ptr = kernel32.GlobalLock(handle)
            if not ptr:
                return ""
            try:
                return ctypes.wstring_at(ptr) or ""
            finally:
                kernel32.GlobalUnlock(handle)
        except Exception:
            return ""
        finally:
            if opened:
                try:
                    user32.CloseClipboard()
                except Exception:
                    pass

    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = ctypes.c_void_p
    user32.ReleaseDC.argtypes = [wintypes.HWND, ctypes.c_void_p]
    user32.ReleaseDC.restype = ctypes.c_int

    gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
    gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
    gdi32.CreateCompatibleBitmap.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
    gdi32.CreateCompatibleBitmap.restype = ctypes.c_void_p
    gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    gdi32.SelectObject.restype = ctypes.c_void_p
    gdi32.SetStretchBltMode.argtypes = [ctypes.c_void_p, ctypes.c_int]
    gdi32.SetStretchBltMode.restype = ctypes.c_int
    gdi32.StretchBlt.argtypes = [
        ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.DWORD,
    ]
    gdi32.StretchBlt.restype = wintypes.BOOL
    gdi32.GetDIBits.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT, wintypes.UINT,
        ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT,
    ]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi32.DeleteObject.restype = wintypes.BOOL
    gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
    gdi32.DeleteDC.restype = wintypes.BOOL

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [
            ("biSize", wintypes.DWORD),
            ("biWidth", wintypes.LONG),
            ("biHeight", wintypes.LONG),
            ("biPlanes", wintypes.WORD),
            ("biBitCount", wintypes.WORD),
            ("biCompression", wintypes.DWORD),
            ("biSizeImage", wintypes.DWORD),
            ("biXPelsPerMeter", wintypes.LONG),
            ("biYPelsPerMeter", wintypes.LONG),
            ("biClrUsed", wintypes.DWORD),
            ("biClrImportant", wintypes.DWORD),
        ]

    class BITMAPINFO(ctypes.Structure):
        _fields_ = [
            ("bmiHeader", BITMAPINFOHEADER),
            ("bmiColors", wintypes.DWORD * 3),
        ]

    def encode_bgra_to_png(bgra_bytes: bytes, width: int, height: int) -> bytes:
        raw = bytearray()
        stride = width * 4
        alpha_row = bytes([255]) * width
        for y in range(height):
            off = y * stride
            row = bgra_bytes[off:off + stride]
            rgba = bytearray(stride)
            rgba[0::4] = row[2::4]
            rgba[1::4] = row[1::4]
            rgba[2::4] = row[0::4]
            rgba[3::4] = alpha_row
            raw.append(0)
            raw.extend(rgba)

        def _chunk(tag: bytes, data: bytes) -> bytes:
            crc = zlib.crc32(tag + data) & 0xFFFFFFFF
            return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

        ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
        idat = zlib.compress(bytes(raw), level=6)
        return (
            b"\\x89PNG\\r\\n\\x1a\\n"
            + _chunk(b"IHDR", ihdr)
            + _chunk(b"IDAT", idat)
            + _chunk(b"IEND", b"")
        )

    def capture_window_png_base64(hwnd: int, max_width: int = 960) -> str:
        if not hwnd or not user32.IsWindow(hwnd):
            return ""
        rect = get_window_rect(hwnd)
        if not rect:
            return ""
        wx, wy, ww, wh = rect
        if ww < 80 or wh < 80:
            return ""
        if ww > max_width:
            dst_w = max_width
            dst_h = max(1, int(wh * (max_width / float(ww))))
        else:
            dst_w = ww
            dst_h = wh

        hdc_screen = user32.GetDC(None)
        if not hdc_screen:
            return ""
        hdc_mem = None
        hbmp = None
        old_bmp = None
        try:
            hdc_mem = gdi32.CreateCompatibleDC(hdc_screen)
            hbmp = gdi32.CreateCompatibleBitmap(hdc_screen, dst_w, dst_h)
            if not hdc_mem or not hbmp:
                return ""
            old_bmp = gdi32.SelectObject(hdc_mem, hbmp)
            gdi32.SetStretchBltMode(hdc_mem, 4)
            # SRCCOPY | CAPTUREBLT
            gdi32.StretchBlt(
                hdc_mem, 0, 0, dst_w, dst_h,
                hdc_screen, wx, wy, ww, wh,
                0x00CC0020 | 0x40000000,
            )
            bmi = BITMAPINFO()
            bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
            bmi.bmiHeader.biWidth = dst_w
            bmi.bmiHeader.biHeight = -dst_h
            bmi.bmiHeader.biPlanes = 1
            bmi.bmiHeader.biBitCount = 32
            bmi.bmiHeader.biCompression = 0
            buf = ctypes.create_string_buffer(dst_w * dst_h * 4)
            rows = gdi32.GetDIBits(hdc_mem, hbmp, 0, dst_h, buf, ctypes.byref(bmi), 0)
            if rows <= 0:
                return ""
            png_bytes = encode_bgra_to_png(buf.raw, dst_w, dst_h)
            return base64.b64encode(png_bytes).decode("ascii")
        except Exception:
            return ""
        finally:
            if old_bmp and hdc_mem:
                try:
                    gdi32.SelectObject(hdc_mem, old_bmp)
                except Exception:
                    pass
            if hbmp:
                try:
                    gdi32.DeleteObject(hbmp)
                except Exception:
                    pass
            if hdc_mem:
                try:
                    gdi32.DeleteDC(hdc_mem)
                except Exception:
                    pass
            try:
                user32.ReleaseDC(None, hdc_screen)
            except Exception:
                pass
else:
    def get_edge_hwnds() -> set:
        return set()

    def get_window_title(hwnd: int) -> str:
        return ""

    def get_window_rect(hwnd: int):
        return None

    def get_window_dpi_scale(hwnd: int) -> float:
        return 1.0

    def get_render_hwnd_rect(hwnd: int):
        return None

    def is_edge_hwnd_valid(hwnd: int) -> bool:
        return False

    def is_foreground_edge(hwnd: int = 0) -> bool:
        return False

    def focus_and_maximize(hwnd: int) -> bool:
        return False

    def ensure_edge_foreground(hwnd: int) -> bool:
        return False

    def close_edge_hwnd(hwnd: int):
        pass

    def read_clipboard_text() -> str:
        return ""

    def capture_window_png_base64(hwnd: int, max_width: int = 960) -> str:
        return ""

    def press_key(vk: int):
        pass

    def press_combo(mod_vk: int, vk: int):
        pass

    def type_text_human(text: str, min_ms: int = 35, max_ms: int = 95, stop_event=None, pause_event=None, target_hwnd: int = 0):
        return True

    def click_at(x: int, y: int):
        pass

    VK_BACK = 0x08
    VK_RETURN = 0x0D
    VK_CONTROL = 0x11
    VK_MENU = 0x12
    VK_ESCAPE = 0x1B
    VK_HOME = 0x24
    VK_LEFT = 0x25
    VK_F5 = 0x74

    def scroll_wheel(delta_clicks: int):
        pass


def call_vision_eye(server_url: str, image_b64: str, goal: str = "find_search_box"):
    if not server_url or not image_b64:
        return None
    endpoint = f"{server_url.rstrip('/')}/api/jarvis/vision-locate"
    payload = json.dumps({
        "imageBase64": image_b64,
        "mimeType": "image/png",
        "goal": goal,
    }).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            ctype = str(resp.headers.get("Content-Type", "")).lower()
            raw = resp.read().decode("utf-8", errors="replace").strip()
            if "html" in ctype or raw.startswith("<"):
                return {"__html_proxy": True}
            return json.loads(raw)
    except urllib.error.HTTPError as he:
        if he.code in (401, 403, 302, 307):
            return {"__html_proxy": True}
        return {"__html_proxy": True}
    except Exception:
        return {"__html_proxy": True}


# ---------------------------------------------------------------------------
# Windows UI Automation helper (reads Edge URL, load status, Claim & Search)
# ---------------------------------------------------------------------------
class EdgeUIAController:
    UIA_CONTROL_TYPE_ID = 30003
    UIA_NAME_ID = 30005
    UIA_BOUNDING_RECT_ID = 30001
    UIA_IS_OFFSCREEN_ID = 30022
    UIA_VALUE_VALUE_ID = 30045
    TREE_SCOPE_DESCENDANTS = 4

    TYPE_BUTTON = 50000
    TYPE_COMBOBOX = 50003
    TYPE_EDIT = 50004
    TYPE_HYPERLINK = 50005
    TYPE_TABITEM = 50019
    TYPE_TEXT = 50020
    TYPE_GROUP = 50026
    TYPE_DOCUMENT = 50030
    TYPE_PANE = 50033

    def __init__(self):
        self.uia = None
        self.client = None
        if sys.platform == "win32" and comtypes is not None:
            try:
                comtypes.CoInitialize()
                self.client = GetModule("UIAutomationCore.dll")
                self.uia = CreateObject(
                    "{ff48dba4-60ef-4201-aa87-54103eef594e}",
                    interface=self.client.IUIAutomation,
                )
            except Exception as exc:
                print(f"[JARVIS] UIA optional init notice: {exc}")
                self.uia = None

    def close(self):
        if sys.platform == "win32" and comtypes is not None:
            try:
                comtypes.CoUninitialize()
            except Exception:
                pass

    def _root(self, hwnd: int):
        if not self.uia or not hwnd:
            return None
        try:
            return self.uia.ElementFromHandle(hwnd)
        except Exception:
            return None

    def _rect_center(self, elem):
        try:
            r = elem.CurrentBoundingRectangle
            left, top = int(r.left), int(r.top)
            width, height = int(r.right - r.left), int(r.bottom - r.top)
            if width <= 4 or height <= 4:
                return None
            return (int(left + width / 2), int(top + height / 2), width, height)
        except Exception:
            try:
                rect = elem.GetCurrentPropertyValue(self.UIA_BOUNDING_RECT_ID)
                if not rect or len(rect) < 4:
                    return None
                left, top, width, height = rect[0], rect[1], rect[2], rect[3]
                if width <= 4 or height <= 4:
                    return None
                return (int(left + width / 2), int(top + height / 2), width, height)
            except Exception:
                return None

    def detect_network_error(self, hwnd: int) -> str:
        title = (get_window_title(hwnd) or "").strip().lower()
        error_phrases = (
            "can't reach this page",
            "hmmm... can't reach this page",
            "this site can't be reached",
            "you're not connected",
            "no internet",
            "check your internet connection",
            "err_http2_protocol_error",
            "err_internet_disconnected",
            "err_name_not_resolved",
            "err_connection_timed_out",
            "err_timed_out",
            "err_connection_reset",
            "err_network_changed",
            "dns_probe_finished",
        )
        for phrase in error_phrases:
            if phrase in title:
                return phrase
        root = self._root(hwnd)
        if not root:
            return ""
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            for d_i in range(min(docs.Length, 2)):
                doc = docs.GetElement(d_i)
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 80)):
                    nm = (arr.GetElement(i).CurrentName or "").strip().lower()
                    if not nm:
                        continue
                    for phrase in error_phrases:
                        if phrase in nm:
                            return phrase
        except Exception:
            pass
        return ""

    def is_page_loading(self, hwnd: int):
        root = self._root(hwnd)
        if not root:
            return None
        wrect = get_window_rect(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        dpi = get_window_dpi_scale(hwnd)
        toolbar_max_y = (doc_rect[1] + int(12 * dpi)) if doc_rect else ((wrect[1] + int(170 * dpi)) if wrect else None)
        toolbar_max_x = (wrect[0] + int(340 * dpi)) if wrect else None
        try:
            cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_BUTTON)
            arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, cond)
            saw_refresh = False
            for i in range(min(arr.Length, 180)):
                btn = arr.GetElement(i)
                name = (btn.CurrentName or "").strip().lower()
                if not name:
                    continue
                if toolbar_max_y is not None:
                    c = self._rect_center(btn)
                    if c and c[1] > toolbar_max_y:
                        continue
                    if toolbar_max_x is not None and c and c[0] > toolbar_max_x:
                        if "stop loading" not in name and "stop refreshing" not in name and "refresh this page" not in name:
                            continue
                if (
                    name in ("stop", "stop loading", "stop loading this page", "stop refreshing", "stop refreshing this page")
                    or name.startswith("stop ")
                    or "stop loading" in name
                    or "stop refreshing" in name
                ):
                    if "close" not in name and "sharing" not in name:
                        return True
                if name in ("refresh", "reload", "refresh this page", "reload this page") or "refresh this page" in name:
                    saw_refresh = True
            return False if saw_refresh else None
        except Exception:
            return None

    def wait_for_load(
        self,
        hwnd: int,
        min_wait: float = 1.8,
        timeout: float = 20.0,
        stop_event=None,
        pause_event=None,
        slow_notice_cb=None,
    ) -> str:
        def _pause_guard():
            while pause_event is not None and not pause_event.is_set():
                if stop_event is not None and stop_event.is_set():
                    return True
                time.sleep(0.2)
            return stop_event is not None and stop_event.is_set()

        if _pause_guard():
            return "aborted"
        start_ts = time.time()
        if stop_event is not None:
            if stop_event.wait(min_wait):
                return "aborted"
        else:
            time.sleep(min_wait)
        if _pause_guard():
            return "aborted"
        if self.detect_network_error(hwnd):
            return "network_error"
        if not self.uia:
            if stop_event is not None:
                if stop_event.wait(2.8):
                    return "aborted"
            else:
                time.sleep(2.8)
            return "loaded"
        deadline = time.time() + timeout
        settled = 0
        none_settled = 0
        slow_notified = False
        while time.time() < deadline:
            if _pause_guard():
                return "aborted"
            if stop_event is not None and stop_event.is_set():
                return "aborted"
            if self.detect_network_error(hwnd):
                return "network_error"
            elapsed = time.time() - start_ts
            loading = self.is_page_loading(hwnd)
            if loading is False:
                settled += 1
                none_settled = 0
                if settled >= 2:
                    return "loaded"
            elif loading is True:
                settled = 0
                none_settled = 0
                if not slow_notified and elapsed >= 8.5:
                    slow_notified = True
                    if slow_notice_cb is not None:
                        try:
                            slow_notice_cb(elapsed)
                        except Exception:
                            pass
            else:
                settled = 0
                none_settled += 1
                if none_settled >= 8:
                    return "loaded"
            if stop_event is not None:
                if stop_event.wait(0.45):
                    return "aborted"
            else:
                time.sleep(0.45)

        if self.detect_network_error(hwnd):
            return "network_error"
        if self.is_page_loading(hwnd) is True:
            return "slow_timeout"
        return "loaded"

    def reload_and_wait(
        self,
        hwnd: int,
        min_wait: float = 1.8,
        timeout: float = 24.0,
        stop_event=None,
        pause_event=None,
        slow_notice_cb=None,
    ) -> str:
        while pause_event is not None and not pause_event.is_set():
            if stop_event is not None and stop_event.is_set():
                return "aborted"
            time.sleep(0.2)
        if ensure_edge_foreground(hwnd):
            press_key(VK_F5)
        if stop_event is not None:
            if stop_event.wait(0.55):
                return "aborted"
        else:
            time.sleep(0.55)
        return self.wait_for_load(
            hwnd,
            min_wait=min_wait,
            timeout=timeout,
            stop_event=stop_event,
            pause_event=pause_event,
            slow_notice_cb=slow_notice_cb,
        )

    def get_address_bar_url(self, hwnd: int) -> str:
        root = self._root(hwnd)
        if not root:
            return ""
        try:
            c_edit = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_EDIT)
            c_combo = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_COMBOBOX)
            cond = self.uia.CreateOrCondition(c_edit, c_combo)
            arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, cond)
            fallback_url = ""
            for i in range(min(arr.Length, 55)):
                el = arr.GetElement(i)
                name = (el.CurrentName or "").lower()
                aid = (el.CurrentAutomationId or "").lower()
                val = ""
                try:
                    val = str(el.GetCurrentPropertyValue(self.UIA_VALUE_VALUE_ID) or "").strip()
                except Exception:
                    val = ""
                if "address" in name or "search bar" in name or "omnibox" in aid:
                    if val:
                        return val.lower()
                if not fallback_url and (val.lower().startswith("http://") or val.lower().startswith("https://")):
                    fallback_url = val.lower()
            return fallback_url
        except Exception:
            pass
        return ""

    def read_ready_to_claim_points(self, hwnd: int):
        root = self._root(hwnd)
        if not root:
            return None
        chunks = []
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            for d_i in range(min(docs.Length, 5)):
                doc = docs.GetElement(d_i)
                t_cond = self.uia.CreateTrueCondition()
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 250)):
                    el = arr.GetElement(i)
                    nm = (el.CurrentName or "").strip()
                    if nm:
                        chunks.append(nm)
        except Exception:
            pass
        text = "\\n".join(chunks)
        m = re.search(r"ready\\s+to\\s+claim[\\s\\S]{0,60}?(\\d{1,5})", text, re.I)
        if m:
            try:
                return int(m.group(1))
            except Exception:
                pass
        return None

    def find_dashboard_claim_trigger_center(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            rtc_y = None
            rtc_x = None
            exact_candidates = []
            near_rtc_candidates = []
            clickable_under_rtc = []

            for d_i in range(min(docs.Length, 8)):
                doc = docs.GetElement(d_i)
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 850)):
                    el = arr.GetElement(i)
                    c = self._rect_center(el)
                    if not c or c[0] <= dx + int(dw * 0.45) or c[1] <= dy + int(60 * dpi) or c[1] >= dy + int(dh * 0.78):
                        continue
                    name = (el.CurrentName or "").strip().lower()
                    ctype = 0
                    try:
                        ctype = int(el.CurrentControlType or 0)
                    except Exception:
                        ctype = 0
                    if name and "ready to claim" in name:
                        rtc_x, rtc_y = c[0], c[1]
                    if ctype in (self.TYPE_BUTTON, self.TYPE_HYPERLINK) and c[2] >= 22 and c[3] >= 12:
                        if "redeem" not in name:
                            clickable_under_rtc.append((c[0], c[1], name))
                    if not name:
                        continue
                    if any(bad in name for bad in ("redeem", "claimed", "claiming", "about", "refer", "earn")):
                        continue
                    if name in ("claim", "claim >", "claim now", "claim points") or re.fullmatch(r"claim\\s*>?", name):
                        exact_candidates.append((c[0], c[1]))
                    elif re.search(r"\\bclaim\\b", name) and len(name) <= 42 and c[2] >= 18 and c[3] >= 10:
                        near_rtc_candidates.append((c[0], c[1]))

            if exact_candidates:
                if rtc_y is not None:
                    exact_candidates.sort(key=lambda pt: abs(pt[1] - (rtc_y + int(48 * dpi))) + abs(pt[0] - rtc_x))
                return exact_candidates[0]
            if near_rtc_candidates and rtc_y is not None:
                near_rtc_candidates.sort(key=lambda pt: abs(pt[1] - (rtc_y + int(48 * dpi))))
                return near_rtc_candidates[0]
            if rtc_y is not None and rtc_x is not None:
                nearby = [
                    (pt[0], pt[1])
                    for pt in clickable_under_rtc
                    if abs(pt[0] - rtc_x) <= int(95 * dpi) and rtc_y + int(10 * dpi) <= pt[1] <= rtc_y + int(115 * dpi)
                ]
                if nearby:
                    nearby.sort(key=lambda pt: abs(pt[1] - (rtc_y + int(56 * dpi))))
                    return nearby[0]
                ready_val = self.read_ready_to_claim_points(hwnd)
                if ready_val is not None and ready_val > 0:
                    return (rtc_x, rtc_y + int(62 * dpi))
        except Exception:
            pass
        return None

    def find_drawer_claim_points_button_center(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.52)
        min_y = dy + int(55 * dpi)
        max_y = dy + dh - int(25 * dpi)

        def _is_valid_claim_label(nm: str) -> bool:
            if not nm or len(nm) > 48:
                return False
            if any(bad in nm for bad in ("claiming", "claimed", "ready to claim", "redeem", "how it works", "earn more")):
                return False
            return ("claim points" in nm) or (nm in ("claim", "claim now"))

        pending_pts = []
        button_candidates = []
        wide_right_buttons = []

        # Fast Pass 1: Scan ALL TYPE_BUTTON / TYPE_HYPERLINK across entire Edge window (never misses React portals at end of body!)
        try:
            c_btn = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_BUTTON)
            c_lnk = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_HYPERLINK)
            btn_arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, self.uia.CreateOrCondition(c_btn, c_lnk))
            for i in range(min(btn_arr.Length, 450)):
                el = btn_arr.GetElement(i)
                c = self._rect_center(el)
                if not c or c[0] <= min_x or not (min_y <= c[1] <= max_y):
                    continue
                if c[2] < int(50 * dpi) or c[3] < int(16 * dpi):
                    continue
                nm = (el.CurrentName or "").strip().lower()
                ctype = 0
                try:
                    ctype = int(el.CurrentControlType or 0)
                except Exception:
                    ctype = 0
                if ctype == self.TYPE_BUTTON and c[2] >= int(140 * dpi) and int(18 * dpi) <= c[3] <= int(72 * dpi):
                    wide_right_buttons.append((c[0], c[1], c[2], c[3], nm))
                if _is_valid_claim_label(nm):
                    score = 100 if ctype == self.TYPE_BUTTON else 65
                    if nm == "claim points":
                        score += 45
                    if c[2] >= int(140 * dpi):
                        score += 35
                    if c[1] >= dy + int(dh * 0.16):
                        score += 20
                    button_candidates.append((score, c[0], c[1], c[2], c[3], nm, ctype))
        except Exception:
            pass

        # Pass 2: Scan document heads + tails (React portals sit at the END of document.body!) for Pending anchor & text nodes
        text_candidates = []
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            for d_i in range(min(docs.Length, 10)):
                doc = docs.GetElement(d_i)
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                total = int(arr.Length)
                if total <= 1400:
                    indices = range(total)
                else:
                    # Cover top section AND full end-of-body React portal drawer without hitting caps
                    indices = list(range(350)) + list(range(total - 1050, total))
                for i in indices:
                    el = arr.GetElement(i)
                    c = self._rect_center(el)
                    if not c or c[0] <= min_x or not (min_y <= c[1] <= max_y):
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if not nm:
                        continue
                    if nm == "pending" or nm.startswith("pending"):
                        pending_pts.append((c[0], c[1]))
                    if _is_valid_claim_label(nm) and c[2] >= int(36 * dpi) and c[3] >= int(14 * dpi):
                        ctype = 0
                        try:
                            ctype = int(el.CurrentControlType or 0)
                        except Exception:
                            ctype = 0
                        score = 100 if ctype == self.TYPE_BUTTON else (65 if ctype == self.TYPE_HYPERLINK else 10)
                        if nm == "claim points":
                            score += 40
                        if c[2] >= int(140 * dpi):
                            score += 35
                        text_candidates.append((score, c[0], c[1], c[2], c[3], nm, ctype))
        except Exception:
            pass

        all_candidates = button_candidates + text_candidates
        if all_candidates:
            # Disambiguate drawer heading ("Claim points" above "Pending") from the clickable button BELOW "Pending"
            if pending_pts:
                py = pending_pts[0][1]
                rescored = []
                for sc, cx, cy, cw, ch, nm, ct in all_candidates:
                    adj = sc
                    if cy > py + int(12 * dpi):
                        adj += 80
                    elif cy < py:
                        adj -= 90
                    rescored.append((adj, cy, cx, cw, ch, nm, ct))
                rescored.sort(key=lambda item: (item[0], item[1]), reverse=True)
                return (rescored[0][2], rescored[0][1])
            # Without Pending anchor: prefer TYPE_BUTTON + wide pill + lower Y (button sits below heading)
            all_candidates.sort(key=lambda item: (item[0], item[2]), reverse=True)
            return (all_candidates[0][1], all_candidates[0][2])

        # Pass 3: If "Pending" drawer badge is visible on right side, click the wide drawer button right below "Pending"
        if pending_pts:
            _px, py = pending_pts[0]
            below_wide = [
                wb for wb in wide_right_buttons
                if py + int(15 * dpi) <= wb[1] <= py + int(95 * dpi)
            ]
            if below_wide:
                below_wide.sort(key=lambda wb: wb[2], reverse=True)
                return (below_wide[0][0], below_wide[0][1])
            # Clean geometric position directly beneath Pending row inside right drawer
            return (dx + dw - int(190 * dpi), py + int(48 * dpi))
        return None

    def has_successfully_claimed_text(self, hwnd: int) -> bool:
        root = self._root(hwnd)
        if not root:
            return False
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            for d_i in range(min(docs.Length, 6)):
                doc = docs.GetElement(d_i)
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                total = int(arr.Length)
                if total <= 1200:
                    indices = range(total)
                else:
                    indices = list(range(300)) + list(range(total - 900, total))
                for i in indices:
                    nm = (arr.GetElement(i).CurrentName or "").strip().lower()
                    if "successfully claimed" in nm:
                        return True
        except Exception:
            pass
        return False

    def click_claim_points_if_present(self, hwnd: int) -> bool:
        pt = self.find_drawer_claim_points_button_center(hwnd)
        if pt:
            click_at(pt[0], pt[1])
            return True
        return False

    def count_edge_tabs(self, hwnd: int) -> int:
        root = self._root(hwnd)
        if not root:
            return 1
        try:
            cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_TABITEM)
            arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, cond)
            return max(1, int(arr.Length))
        except Exception:
            return 1

    def _is_offscreen(self, el) -> bool:
        try:
            return bool(el.CurrentIsOffscreen)
        except Exception:
            return False

    def is_rewards_flyout_loaded(self, hwnd: int) -> bool:
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return False
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.62)
        panel_min_y = dy + int(115 * dpi)
        panel_max_y = dy + dh - int(12 * dpi)
        # Strict flyout-only tokens below header (NEVER match header badge "Microsoft Rewards - Silver Member"!)
        strict_tokens = (
            "view on dashboard",
            "search with bing",
            "keep earning",
            "your perks",
            "daily streaks",
            "bing search streak",
            "new wallpaper every day",
            "unclaimed points",
            "overwatch digital code",
        )
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            for d_i in range(min(docs.Length, 10)):
                doc = docs.GetElement(d_i)
                if self._is_offscreen(doc):
                    continue
                dc = self._rect_center(doc)
                if dc and d_i > 0 and dc[0] >= min_x and 220 <= dc[2] <= int(dw * 0.52) and dc[3] >= 220:
                    arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                    for i in range(min(arr.Length, 160)):
                        el = arr.GetElement(i)
                        if self._is_offscreen(el):
                            continue
                        c = self._rect_center(el)
                        if not c or c[0] < min_x or c[1] < panel_min_y or c[1] > panel_max_y or c[2] < 12 or c[3] < 10:
                            continue
                        nm = (el.CurrentName or "").strip().lower()
                        if any(tok in nm for tok in strict_tokens):
                            return True
            for d_i in range(min(docs.Length, 6)):
                doc = docs.GetElement(d_i)
                if self._is_offscreen(doc):
                    continue
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 320)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] < panel_min_y or c[1] > panel_max_y or c[2] < 12 or c[3] < 10:
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if any(tok in nm for tok in strict_tokens):
                        return True
        except Exception:
            pass
        return False

    def get_rewards_flyout_scroll_point(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        dpi = get_window_dpi_scale(hwnd)
        if root and doc_rect:
            dx, dy, dw, dh = doc_rect
            min_x = dx + int(dw * 0.64)
            try:
                doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                for d_i in range(1, min(docs.Length, 10)):
                    doc = docs.GetElement(d_i)
                    if self._is_offscreen(doc):
                        continue
                    dc = self._rect_center(doc)
                    if dc and dc[0] >= min_x and 220 <= dc[2] <= int(dw * 0.45) and dc[3] >= 260:
                        return (dc[0], max(dy + int(200 * dpi), min(dc[1], dy + int(dh * 0.58))))
            except Exception:
                pass
            return (dx + dw - int(190 * dpi), dy + int(min(dh * 0.50, 360 * dpi)))
        wrect = get_window_rect(hwnd)
        if wrect:
            wx, wy, ww, _ = wrect
            return (wx + ww - int(190 * dpi), wy + int(360 * dpi))
        return None

    def scroll_document_to_top(self, hwnd: int):
        focus_and_maximize(hwnd)
        root = self._root(hwnd)
        if root:
            try:
                doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                doc = root.FindFirst(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                if doc:
                    doc.SetFocus()
                    time.sleep(0.06)
            except Exception:
                pass
        press_combo(VK_CONTROL, VK_HOME)
        time.sleep(0.14)

    def _ordered_flyout_docs(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return [], doc_rect
        dx, dy, dw, dh = doc_rect
        min_x = dx + int(dw * 0.52)
        doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
        docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
        narrow_right = []
        others = []
        for d_i in range(min(docs.Length, 12)):
            doc = docs.GetElement(d_i)
            if self._is_offscreen(doc):
                continue
            dc = self._rect_center(doc)
            if dc and dc[0] >= min_x and dc[2] <= int(dw * 0.52) and dc[3] >= 180:
                narrow_right.append((doc, dc))
            else:
                others.append((doc, dc))
        return narrow_right + others, doc_rect

    def has_flyout_unclaimed_points(self, hwnd: int) -> bool:
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return False
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.54)
        max_y = dy + int(min(dh * 0.65, 520 * dpi))
        t_cond = self.uia.CreateTrueCondition()
        try:
            for doc, _dc in ordered_docs:
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 950)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] > max_y or c[1] < dy + 10:
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if "unclaimed" in nm and not re.search(r"\\b0\\s+unclaimed\\b", nm):
                        return True
        except Exception:
            pass
        return False

    def has_pending_keep_earning_plus_text(self, hwnd: int) -> bool:
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return False
        dx, dy, dw, dh = doc_rect
        min_x = dx + int(dw * 0.60)
        t_cond = self.uia.CreateTrueCondition()
        try:
            for doc, _dc in ordered_docs:
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 950)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] < dy + int(dh * 0.16):
                        continue
                    nm = (el.CurrentName or "").strip()
                    if re.search(r"(?:^|\\s)\\+\\s*(?:5|10|15|20|25|30|50)\\b", nm):
                        return True
        except Exception:
            pass
        return False

    def find_flyout_unclaimed_claim_button(self, hwnd: int):
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.54)
        max_y = dy + int(min(dh * 0.65, 540 * dpi))
        t_cond = self.uia.CreateTrueCondition()
        try:
            unclaimed_rects = []
            redeem_rects = []
            flyout_doc_boxes = []
            named_claims = []
            row_clickables = []

            for doc, dc in ordered_docs:
                if dc and dc[0] >= min_x and dc[2] <= int(dw * 0.52) and dc[3] >= 180:
                    flyout_doc_boxes.append((dc[0] - dc[2] // 2, dc[1] - dc[3] // 2, dc[2], dc[3]))
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 950)):
                    el = arr.GetElement(i)
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] > max_y or c[1] < dy + 10:
                        continue
                    ctype = 0
                    try:
                        ctype = int(el.CurrentControlType or 0)
                    except Exception:
                        ctype = 0
                    nm = (el.CurrentName or "").strip().lower()
                    if ctype in (self.TYPE_BUTTON, self.TYPE_HYPERLINK) and 22 <= c[2] <= 180 and 12 <= c[3] <= 60:
                        if "redeem" not in nm and "view on dashboard" not in nm:
                            row_clickables.append((c[0], c[1], c[2], c[3], nm))
                    if not nm:
                        continue
                    if "unclaimed" in nm and not re.search(r"\\b0\\s+unclaimed\\b", nm):
                        unclaimed_rects.append(c)
                    if nm in ("redeem", "redeem >", "redeem points") and c[2] >= 28 and c[3] >= 12:
                        redeem_rects.append(c)
                    if any(bad in nm for bad in ("redeem", "claimed", "claiming", "view on dashboard")):
                        continue
                    # Match standalone word 'claim' (so '3 unclaimed points' NEVER false-matches, while 'Claim' or 'Claim 3 unclaimed points' DOES match!)
                    if re.search(r"\\bclaim\\b", nm) and len(nm) <= 44 and c[2] >= 18 and c[3] >= 10:
                        score = 0
                        if ctype in (self.TYPE_BUTTON, self.TYPE_HYPERLINK):
                            score += 40
                        if nm in ("claim", "claim >", "claim now", "claim points"):
                            score += 35
                        elif re.fullmatch(r"claim\\s*>?", nm):
                            score += 30
                        score += min(25, c[2] // 4)
                        named_claims.append((score, c[0], c[1], c[2], c[3], nm))

            if named_claims:
                if unclaimed_rects:
                    ux, uy = unclaimed_rects[0][0], unclaimed_rects[0][1]
                    aligned = [item for item in named_claims if abs(item[2] - uy) <= int(38 * dpi)]
                    if aligned:
                        aligned.sort(key=lambda item: (item[0] + (20 if item[1] >= ux else 0)), reverse=True)
                        return (aligned[0][1], aligned[0][2])
                if redeem_rects:
                    rx, ry = redeem_rects[0][0], redeem_rects[0][1]
                    below_redeem = [
                        item
                        for item in named_claims
                        if ry + int(12 * dpi) <= item[2] <= ry + int(115 * dpi) and abs(item[1] - rx) <= int(95 * dpi)
                    ]
                    if below_redeem:
                        below_redeem.sort(key=lambda item: item[0], reverse=True)
                        return (below_redeem[0][1], below_redeem[0][2])
                if unclaimed_rects or any(item[5] in ("claim", "claim points", "claim now") for item in named_claims):
                    named_claims.sort(key=lambda item: item[0], reverse=True)
                    return (named_claims[0][1], named_claims[0][2])

            # Fast fallback across root TYPE_BUTTON / TYPE_HYPERLINK in case Rewards flyout sits outside TYPE_DOCUMENT
            root = self._root(hwnd)
            if root:
                c_btn = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_BUTTON)
                c_lnk = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_HYPERLINK)
                btn_arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, self.uia.CreateOrCondition(c_btn, c_lnk))
                root_claims = []
                for bi in range(min(btn_arr.Length, 220)):
                    el = btn_arr.GetElement(bi)
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] > max_y or c[1] < dy + 10:
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if any(bad in nm for bad in ("redeem", "claimed", "claiming", "view on dashboard")):
                        continue
                    if re.search(r"\\bclaim\\b", nm) and len(nm) <= 44 and c[2] >= 18 and c[3] >= 10:
                        root_claims.append((c[0], c[1], nm))
                if root_claims:
                    return (root_claims[0][0], root_claims[0][1])

            # Geometric / same-row clickable UIA fallback when 'X unclaimed points' text is visible
            if unclaimed_rects:
                ux, uy, _uw, _uh = unclaimed_rects[0]
                same_row = [
                    rc
                    for rc in row_clickables
                    if abs(rc[1] - uy) <= int(30 * dpi) and rc[0] > ux + int(30 * dpi)
                ]
                if same_row:
                    same_row.sort(key=lambda rc: rc[0], reverse=True)
                    return (same_row[0][0], same_row[0][1])
                if redeem_rects:
                    rx = redeem_rects[0][0]
                    if rx > ux + int(30 * dpi):
                        return (rx, uy)
                if flyout_doc_boxes:
                    fx, _fy, fw, _fh = flyout_doc_boxes[0]
                    return (fx + fw - int(58 * dpi), uy)
                return (dx + dw - int(72 * dpi), uy)
        except Exception:
            pass
        return None

    def read_keep_earning_meter(self, hwnd: int):
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.60)
        t_cond = self.uia.CreateTrueCondition()
        chunks = []
        try:
            for doc, _dc in ordered_docs:
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 900)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] < dy + int(115 * dpi) or c[1] > dy + dh - 10:
                        continue
                    nm = (el.CurrentName or "").strip()
                    if nm:
                        chunks.append(nm)
        except Exception:
            pass
        text = "\\n".join(chunks)
        m_ke = re.search(r"keep\\s+earning[\\s\\S]{0,120}?(\\d{1,3})\\s*(?:/|of)\\s*(\\d{1,3})", text, re.I)
        if m_ke:
            try:
                e_val = int(m_ke.group(1))
                m_val = int(m_ke.group(2))
                return (e_val, m_val, f"{e_val}/{m_val}")
            except Exception:
                pass
        return None

    def has_reached_flyout_footer(self, hwnd: int) -> bool:
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return False
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.60)
        t_cond = self.uia.CreateTrueCondition()
        try:
            for doc, _dc in ordered_docs:
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 950)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or not (dy + int(dh * 0.35) <= c[1] <= dy + dh - int(95 * dpi)):
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if nm in ("order history", "faq", "membership benefits"):
                        return True
        except Exception:
            pass
        return False

    def find_flyout_show_more_button(self, hwnd: int):
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.60)
        c_btn = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_BUTTON)
        c_lnk = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_HYPERLINK)
        try:
            for doc, _dc in ordered_docs:
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, self.uia.CreateOrCondition(c_btn, c_lnk))
                for i in range(min(arr.Length, 240)):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or not (dy + int(115 * dpi) <= c[1] <= dy + dh - 18):
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if nm.startswith("show more") and c[2] >= 45 and c[3] >= 16:
                        return (c[0], c[1])
        except Exception:
            pass
        return None

    def find_keep_earning_card_uia(self, hwnd: int, tried_titles: set):
        ordered_docs, doc_rect = self._ordered_flyout_docs(hwnd)
        if not ordered_docs or not doc_rect:
            return None
        dx, dy, dw, dh = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.56)
        skip_words = (
            "bing search streak",
            "bing app streak",
            "visual search streak",
            "new wallpaper",
            "make the new year yours",
            "create a custom",
            "image creator",
            "set as wallpaper",
            "download now",
            "discord nitro",
            "turn referrals",
            "referral",
            "your epl",
            "completed",
            "redeem",
            "refer and earn",
            "membership benefits",
            "order history",
            "faq",
            "view on dashboard",
            "choose a gift card",
            "set as goal",
            "learn more",
            "privacy",
            "terms",
            "show more",
            "show less",
            "search with bing",
            "trending searches",
            "daily streaks",
            "your activity",
            "available points",
            "unclaimed points",
            "keep earning",
        )
        t_cond = self.uia.CreateTrueCondition()

        def _boxes_overlap(box_a, box_b) -> bool:
            return not (box_a[2] <= box_b[0] or box_b[2] <= box_a[0] or box_a[3] <= box_b[1] or box_b[3] <= box_a[1])

        try:
            preferred = []
            puzzles = []
            for doc, _dc in ordered_docs:
                if self._is_offscreen(doc):
                    continue
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                limit = min(arr.Length, 1150)
                completed_boxes = []
                plus_badges = []
                raw_num_badges = []
                card_links = []
                nodes = []
                ke_header_y = None
                footer_y = None
                for i in range(limit):
                    el = arr.GetElement(i)
                    if self._is_offscreen(el):
                        continue
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] < dy + int(115 * dpi) or c[1] > dy + dh - int(18 * dpi):
                        continue
                    ctype = 0
                    try:
                        ctype = int(el.CurrentControlType or 0)
                    except Exception:
                        ctype = 0
                    box = (c[0] - c[2] // 2, c[1] - c[3] // 2, c[0] + c[2] // 2, c[1] + c[3] // 2)
                    nm = (el.CurrentName or "").strip()
                    low = nm.lower()
                    if low == "keep earning" or low.startswith("keep earning "):
                        if ke_header_y is None or c[1] < ke_header_y:
                            ke_header_y = c[1]
                    if low in ("order history", "faq", "membership benefits", "refer and earn") or low.startswith("turn referrals"):
                        if footer_y is None or c[1] < footer_y:
                            footer_y = c[1]
                    if ctype in (self.TYPE_HYPERLINK, self.TYPE_BUTTON) and c[2] >= int(110 * dpi) and c[3] >= int(52 * dpi):
                        if not any(sw in low for sw in ("redeem", "download now", "order history", "refer and earn", "membership benefits", "faq")):
                            card_links.append((c[0], c[1], c[2], c[3], box, nm))
                    if not nm:
                        continue
                    if low == "completed" or low.startswith("completed ") or "✓" in nm:
                        completed_boxes.append((c[0], c[1], box))
                    # Exact "+5", "+10", "+15", "+30" badge OR combined UIA card text containing "+5" / "+10"
                    m_exact = re.fullmatch(r"[^\\da-zA-Z]*\\+?\\s*(5|10|15|25|30)(?:\\s*pts?)?", low) if ("+" in low) else None
                    m_comb = None if m_exact else re.search(r"(?:^|\\s)\\+\\s*(5|10|15|25|30)(?:\\s*pts?)?(?:\\s|$)", low)
                    m_num = re.fullmatch(r"(5|10|15|25|30)", low)
                    if m_exact and c[2] <= int(115 * dpi) and c[3] <= int(54 * dpi):
                        plus_badges.append((int(m_exact.group(1)), c[0], c[1], box, nm))
                    elif m_comb and c[2] >= int(110 * dpi) and c[3] >= int(50 * dpi) and not any(sw in low for sw in skip_words):
                        plus_badges.append((int(m_comb.group(1)), c[0], c[1], box, nm))
                    elif m_num and c[2] <= int(85 * dpi) and c[3] <= int(48 * dpi):
                        raw_num_badges.append((int(m_num.group(1)), c[0], c[1], box, nm))
                    nodes.append((el, nm, low, c, box))

                if not plus_badges and ke_header_y is not None and raw_num_badges:
                    plus_badges = [
                        b for b in raw_num_badges
                        if b[2] > ke_header_y + int(10 * dpi) and (footer_y is None or b[2] < footer_y - int(8 * dpi))
                    ]

                if not plus_badges:
                    continue

                for pts_val, px, py, pbox, pnm in plus_badges:
                    if ke_header_y is not None and py < ke_header_y + int(6 * dpi):
                        continue
                    if footer_y is not None and py > footer_y - int(6 * dpi):
                        continue
                    if any(
                        _boxes_overlap(pbox, cb[2])
                        or (abs(cb[1] - py) <= int(42 * dpi) and abs(cb[0] - px) <= int(190 * dpi))
                        for cb in completed_boxes
                    ):
                        continue

                    # Locate crisp title for this +N flashcard
                    title_candidates = []
                    for _el, nm, low, c, _box in nodes:
                        if py - int(102 * dpi) <= c[1] <= py + int(18 * dpi) and c[0] >= min_x:
                            if len(nm) < 6 or re.fullmatch(r"[\\+✓]?\\d+", low):
                                continue
                            if any(sw in low for sw in skip_words):
                                continue
                            if low.startswith("create a custom ") or low.startswith("see how you score") or low.startswith("arrange the tiles"):
                                continue
                            title_candidates.append((len(nm), c[1], nm, c[0]))

                    card_title = f"keep_earning_+{pts_val}"
                    click_x = min(px + int(45 * dpi), dx + dw - int(145 * dpi))
                    click_y = max(dy + int(105 * dpi), py - int(28 * dpi))
                    if title_candidates:
                        title_candidates.sort(key=lambda t: (t[1], t[0]))
                        chosen = title_candidates[0]
                        card_title = chosen[2][:54]
                        click_x = chosen[3]
                        click_y = max(chosen[1] + int(8 * dpi), py - int(24 * dpi))

                    # Prefer the exact enclosing <a href> / button center when UIA exposes the flashcard link box
                    enclosing = [
                        lk for lk in card_links
                        if lk[4][0] - 8 <= click_x <= lk[4][2] + 8 and lk[4][1] - 8 <= py <= lk[4][3] + 8
                    ]
                    if enclosing:
                        enclosing.sort(key=lambda lk: lk[2] * lk[3])
                        click_x, click_y = enclosing[0][0], enclosing[0][1]

                    key = card_title.lower()[:48]
                    if key in tried_titles:
                        continue
                    low_t = card_title.lower()
                    if any(sw in low_t for sw in skip_words):
                        continue
                    if "puzzle" in low_t:
                        puzzles.append((click_x, click_y, card_title))
                    else:
                        preferred.append((click_x, click_y, card_title))

            if preferred:
                return preferred[0]
            if puzzles:
                return puzzles[0]
        except Exception:
            pass
        return None

    def detect_bing_signed_out(self, hwnd: int) -> bool:
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return False
        if self.read_bing_header_coins(hwnd) is not None:
            return False
        dx, dy, dw, _ = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.62)
        max_y = dy + int(155 * dpi)
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            for d_i in range(min(docs.Length, 3)):
                doc = docs.GetElement(d_i)
                t_cond = self.uia.CreateTrueCondition()
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 120)):
                    el = arr.GetElement(i)
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] > max_y or c[1] < dy:
                        continue
                    nm = (el.CurrentName or "").strip().lower()
                    if nm in ("sign in", "sign in to rewards"):
                        return True
        except Exception:
            pass
        return False

    def detect_signin_prompt(self, hwnd: int) -> bool:
        url = self.get_address_bar_url(hwnd)
        if any(k in url for k in ("login.live.com", "login.microsoftonline.com", "oauth20_authorize")):
            return True
        title = get_window_title(hwnd).lower()
        if "sign in to your microsoft account" in title or "sign in to your account" in title:
            return True
        if "bing.com" in url and self.detect_bing_signed_out(hwnd):
            return True
        return False

    def detect_captcha(self, hwnd: int) -> bool:
        title = get_window_title(hwnd).lower()
        if any(k in title for k in ("verify you are human", "unusual traffic", "robot check")):
            return True
        return False

    def get_address_bar_rect(self, hwnd: int):
        root = self._root(hwnd)
        if not root:
            return None
        try:
            cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_EDIT)
            arr = root.FindAll(self.TREE_SCOPE_DESCENDANTS, cond)
            for i in range(min(arr.Length, 25)):
                el = arr.GetElement(i)
                name = (el.CurrentName or "").lower()
                if "address" in name or "search bar" in name:
                    center = self._rect_center(el)
                    if center:
                        cx, cy, w, h = center
                        return (cx - w // 2, cy - h // 2, w, h)
        except Exception:
            pass
        return None

    def get_document_rect(self, hwnd: int):
        root = self._root(hwnd)
        if root:
            try:
                doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                best = None
                best_area = 0
                for d_i in range(min(docs.Length, 8)):
                    c = self._rect_center(docs.GetElement(d_i))
                    if c and c[2] > 300 and c[3] > 200:
                        area = c[2] * c[3]
                        if area > best_area:
                            best_area = area
                            cx, cy, w, h = c
                            best = (cx - w // 2, cy - h // 2, w, h)
                if best:
                    return best
            except Exception:
                pass
        return get_render_hwnd_rect(hwnd)

    def get_focused_info(self):
        if not self.uia:
            return ("", "", 0)
        try:
            el = self.uia.GetFocusedElement()
            if not el:
                return ("", "", 0)
            name = (el.CurrentName or "").strip().lower()
            auto_id = (el.CurrentAutomationId or "").strip().lower()
            ctype = int(el.CurrentControlType or 0)
            return (name, auto_id, ctype)
        except Exception:
            return ("", "", 0)

    def is_ai_mode_url(self, url: str) -> bool:
        u = (url or "").lower()
        return any(
            tok in u
            for tok in ("copilotsearch", "bing.com/chat", "showconv=1", "/aimode", "tbm=ai")
        )

    def is_bing_search_or_home_url(self, url: str) -> bool:
        u = (url or "").lower()
        if not u or "bing.com" not in u:
            return False
        if "rewards.bing.com" in u or self.is_ai_mode_url(u):
            return False
        return True

    def is_bing_search_title(self, hwnd: int) -> bool:
        t = get_window_title(hwnd).lower()
        return " - bing" in t or t.startswith("bing") or "bing - search" in t

    def find_bing_search_box_center(self, hwnd: int):
        addr_rect = self.get_address_bar_rect(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        addr_bottom = doc_rect[1] if doc_rect else ((addr_rect[1] + addr_rect[3]) if addr_rect else 90)
        cur_url = self.get_address_bar_url(hwnd)
        dpi = get_window_dpi_scale(hwnd)

        forbidden = (
            "address",
            "url",
            "copilot",
            "ai mode",
            "ask ",
            "ask me",
            "ask copilot",
            "chat",
            "assistant",
            "voice",
            "camera",
            "image search",
            "filter",
            "microphone",
        )

        root = self._root(hwnd)
        if root:
            try:
                doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                scopes = [docs.GetElement(i) for i in range(min(docs.Length, 6))]

                c_edit = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_EDIT)
                c_combo = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_COMBOBOX)
                or_cond = self.uia.CreateOrCondition(c_edit, c_combo)

                for scope in scopes:
                    arr = scope.FindAll(self.TREE_SCOPE_DESCENDANTS, or_cond)
                    for i in range(min(arr.Length, 100)):
                        el = arr.GetElement(i)
                        name = (el.CurrentName or "").lower()
                        auto_id = (el.CurrentAutomationId or "").lower()
                        if any(bad in name for bad in forbidden) or any(bad in auto_id for bad in forbidden):
                            continue
                        center = self._rect_center(el)
                        if not center or center[2] < 160:
                            continue
                        cx, cy, w, h = center
                        left = cx - w // 2
                        if cy < addr_bottom + int(10 * dpi) or cy > addr_bottom + int(460 * dpi):
                            continue
                        if auto_id == "sb_form_q" or any(
                            k in name for k in ("enter your search", "search the web", "bing")
                        ):
                            # Click safely inside text area away from right-side Voice/Lens/Copilot icons
                            safe_x = left + min(max(90, int(w * 0.34)), max(95, w - 155))
                            return (safe_x, cy)
            except Exception:
                pass

        # Exact webpage-viewport geometry (handles Favorites Bar & Info Bars accurately at any DPI)
        if doc_rect:
            dx, dy, dw, dh = doc_rect
            if "/search" in cur_url:
                return (dx + min(int(dw * 0.28), int(340 * dpi)), dy + int(46 * dpi))
            return (dx + int(dw * 0.35), dy + max(int(128 * dpi), int(dh * 0.255)))

        wrect = get_window_rect(hwnd)
        if addr_rect and "/search" in cur_url:
            ax, ay, aw, ah = addr_rect
            return (ax + max(180, int(aw * 0.24)), ay + ah + int(48 * dpi))
        if wrect:
            wx, wy, ww, wh = wrect
            if "/search" in cur_url:
                return (wx + int(ww * 0.25), wy + addr_bottom + int(48 * dpi))
            return (wx + int(ww * 0.36), wy + addr_bottom + max(int(128 * dpi), int((wh - addr_bottom) * 0.255)))
        return None

    def find_result_link_center(self, hwnd: int):
        root = self._root(hwnd)
        if not root:
            return None
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            doc = root.FindFirst(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            if not doc:
                return None
            link_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_HYPERLINK)
            arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, link_cond)
            candidates = []
            for i in range(min(arr.Length, 120)):
                el = arr.GetElement(i)
                name = (el.CurrentName or "").strip()
                if len(name) < 18 or "bing.com" in name.lower() or "microsoft" in name.lower():
                    continue
                center = self._rect_center(el)
                if center and 240 <= center[1] <= 760 and 120 <= center[0] <= 900:
                    candidates.append((center[0], center[1]))
                    if len(candidates) >= 5:
                        break
            if candidates:
                return random.choice(candidates)
        except Exception:
            pass
        return None

    def read_bing_header_coins(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not root or not doc_rect:
            return None
        dx, dy, dw, _ = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.56)
        max_y = dy + int(165 * dpi)
        reject_tokens = (
            "sign in",
            "sign out",
            "account",
            "profile",
            "avatar",
            "weather",
            "°",
            "chat",
            "copilot",
            "hamburger",
            "menu",
            "settings",
            "mobile",
            "notifications",
            "unread",
            "temperature",
            "aqi",
        )
        try:
            doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
            docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
            t_cond = self.uia.CreateTrueCondition()
            best = None  # (score, val)
            for d_i in range(min(docs.Length, 4)):
                doc = docs.GetElement(d_i)
                arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                for i in range(min(arr.Length, 450)):
                    el = arr.GetElement(i)
                    c = self._rect_center(el)
                    if not c or c[0] < min_x or c[1] > max_y or c[1] < dy:
                        continue
                    nm = (el.CurrentName or "").strip()
                    low = nm.lower()
                    aid = (el.CurrentAutomationId or "").strip().lower()
                    if any(bad in low for bad in reject_tokens) or any(bad in aid for bad in ("id_n", "id_p", "id_l", "id_s", "weather")):
                        continue
                    is_id_match = ("id_rc" in aid or "rh_rwm" in aid or "id_rh" in aid or "rewards" in aid)
                    if not nm and not is_id_match:
                        continue
                    m = re.search(r"\\b(\\d[\\d,]{0,7})\\b", nm)
                    if not m:
                        continue
                    try:
                        val = int(m.group(1).replace(",", ""))
                    except Exception:
                        continue
                    is_reward_label = ("reward" in low or "point" in low or "pts" in low)
                    is_badge_digits = bool(re.fullmatch(r"[\\d,]{2,8}", nm)) and c[2] >= 18 and c[3] >= 14
                    if is_id_match or is_reward_label or is_badge_digits:
                        score = 0
                        if "id_rc" in aid or "rh_rwm" in aid or "id_rh" in aid:
                            score += 100
                        if is_reward_label:
                            score += 40
                        if val >= 50 or re.fullmatch(r"[\\d,]{3,8}", nm):
                            score += 20
                        if best is None or score > best[0]:
                            best = (score, val)
            if best is not None:
                return best[1]
        except Exception:
            pass
        return None

    def find_bing_rewards_badge_center(self, hwnd: int):
        root = self._root(hwnd)
        doc_rect = self.get_document_rect(hwnd)
        if not doc_rect:
            return None
        dx, dy, dw, _ = doc_rect
        dpi = get_window_dpi_scale(hwnd)
        min_x = dx + int(dw * 0.56)
        min_y = dy + int(6 * dpi)
        max_y = dy + int(120 * dpi)
        reject_tokens = (
            "sign in",
            "sign out",
            "account",
            "profile",
            "avatar",
            "weather",
            "°",
            "chat",
            "copilot",
            "hamburger",
            "menu",
            "settings",
            "mobile",
            "notifications",
            "filter",
        )
        if root:
            try:
                doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                for d_i in range(min(docs.Length, 4)):
                    doc = docs.GetElement(d_i)
                    t_cond = self.uia.CreateTrueCondition()
                    arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                    for i in range(min(arr.Length, 140)):
                        el = arr.GetElement(i)
                        c = self._rect_center(el)
                        if not c or c[0] < min_x or c[1] > max_y or c[1] < min_y:
                            continue
                        nm = (el.CurrentName or "").strip()
                        low = nm.lower()
                        aid = (el.CurrentAutomationId or "").strip().lower()
                        if any(bad in low for bad in reject_tokens) or any(bad in aid for bad in ("id_n", "id_p", "id_l", "id_s", "weather")):
                            continue
                        if (
                            "id_rh" in aid
                            or "id_rc" in aid
                            or "rh_rwm" in aid
                            or "rewards" in low
                            or (re.fullmatch(r"[\\d,]{2,8}", nm) and c[2] >= 20 and c[3] >= 16)
                        ):
                            return (c[0], c[1])
            except Exception:
                pass
        return None

    def read_rewards_snapshot(self, hwnd: int, stop_event=None, allow_clipboard: bool = True) -> dict:
        chunks = []
        ordered_docs, _doc_rect = self._ordered_flyout_docs(hwnd)
        t_cond = self.uia.CreateTrueCondition() if self.uia else None
        if ordered_docs and t_cond:
            try:
                for doc, _dc in ordered_docs:
                    arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                    for i in range(min(arr.Length, 950)):
                        el = arr.GetElement(i)
                        nm = (el.CurrentName or "").strip()
                        if nm:
                            chunks.append(nm)
            except Exception:
                pass
        elif self.uia:
            root = self._root(hwnd)
            if root:
                try:
                    doc_cond = self.uia.CreatePropertyCondition(self.UIA_CONTROL_TYPE_ID, self.TYPE_DOCUMENT)
                    docs = root.FindAll(self.TREE_SCOPE_DESCENDANTS, doc_cond)
                    for d_i in range(min(docs.Length, 10)):
                        doc = docs.GetElement(d_i)
                        arr = doc.FindAll(self.TREE_SCOPE_DESCENDANTS, t_cond)
                        for i in range(min(arr.Length, 950)):
                            el = arr.GetElement(i)
                            nm = (el.CurrentName or "").strip()
                            if nm:
                                chunks.append(nm)
                except Exception:
                    pass

        text = "\\n".join(chunks)
        if allow_clipboard and len(text) < 40:
            doc_rect = self.get_document_rect(hwnd)
            if doc_rect:
                click_at(doc_rect[0] + 24, doc_rect[1] + 18)
                if stop_event is not None:
                    stop_event.wait(0.12)
                else:
                    time.sleep(0.12)
            press_combo(VK_CONTROL, ord("A"))
            if stop_event is not None:
                stop_event.wait(0.1)
            else:
                time.sleep(0.1)
            press_combo(VK_CONTROL, ord("C"))
            if stop_event is not None:
                stop_event.wait(0.18)
            else:
                time.sleep(0.18)
            clip = read_clipboard_text()
            if clip:
                text = clip
            if doc_rect:
                click_at(doc_rect[0] + 24, doc_rect[1] + 18)

        avail_pts = None
        pc_earned = None
        pc_max = None
        m_pts = re.search(r"(?:available\\s+points|your\\s+points)[\\s\\S]{0,70}?([\\d,]{1,9})", text, re.I)
        if not m_pts:
            m_pts = re.search(r"\\b(\\d[\\d,]{1,8})\\s*pts\\b", text, re.I)
        if m_pts:
            try:
                avail_pts = int(m_pts.group(1).replace(",", ""))
            except Exception:
                pass
        m_pc = re.search(
            r"(?:search\\s+with\\s+bing|pc\\s+search|daily\\s+search|bing\\s+search)[\\s\\S]{0,240}?(\\d{1,3})\\s*(?:/|of)\\s*(\\d{1,3})",
            text,
            re.I,
        )
        if m_pc:
            try:
                pc_earned = int(m_pc.group(1))
                pc_max = int(m_pc.group(2))
            except Exception:
                pass

        meter = f"{pc_earned}/{pc_max}" if (pc_earned is not None and pc_max is not None) else ""
        return {
            "availablePoints": avail_pts,
            "pcEarned": pc_earned,
            "pcMax": pc_max,
            "searchMeter": meter,
        }


# ---------------------------------------------------------------------------
# Voice Engine
# ---------------------------------------------------------------------------
class VoiceEngine:
    def __init__(self):
        self.q = queue.Queue()
        self.enabled = True
        self.language = "hi-IN"
        self.has_hindi_voice = False
        self._thread = threading.Thread(target=self._worker, daemon=True)
        self._thread.start()

    def _worker(self):
        engine = None
        hindi_voice_id = None
        english_voice_id = None
        if pyttsx3 is not None:
            try:
                engine = pyttsx3.init()
                engine.setProperty("rate", 170)
                voices = engine.getProperty("voices") or []
                for v in voices:
                    name = (v.name or "").lower()
                    if any(k in name for k in ("hemant", "kalpana", "swara", "madhur", "hindi")):
                        hindi_voice_id = v.id
                    elif any(k in name for k in ("george", "daniel", "david", "ravi", "english")):
                        if english_voice_id is None:
                            english_voice_id = v.id
                self.has_hindi_voice = hindi_voice_id is not None
            except Exception as exc:
                print(f"[JARVIS] TTS init notice: {exc}")
                engine = None

        while True:
            item = self.q.get()
            if item is None:
                break
            hindi_text, english_or_roman = item
            print(f"\\n[J.A.R.V.I.S.] {english_or_roman}")
            if self.enabled:
                speak_text = hindi_text if (self.language == "hi-IN" and self.has_hindi_voice) else english_or_roman
                spoke = False
                if engine is not None:
                    try:
                        if self.language == "hi-IN" and hindi_voice_id:
                            engine.setProperty("voice", hindi_voice_id)
                        elif english_voice_id:
                            engine.setProperty("voice", english_voice_id)
                        engine.say(speak_text)
                        engine.runAndWait()
                        spoke = True
                    except Exception:
                        spoke = False
                if not spoke and sys.platform == "win32":
                    try:
                        safe_text = speak_text.replace("'", "''")
                        ps_cmd = (
                            "Add-Type -AssemblyName System.Speech; "
                            f"(New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak('{safe_text}')"
                        )
                        subprocess.run(
                            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_cmd],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            check=False,
                        )
                    except Exception:
                        pass
            self.q.task_done()

    def speak(self, text: str, roman_fallback=None):
        if text:
            self.q.put((text, roman_fallback or text))

    def clear(self):
        while not self.q.empty():
            try:
                self.q.get_nowait()
                self.q.task_done()
            except Exception:
                break


# ---------------------------------------------------------------------------
# Mission Controller
# ---------------------------------------------------------------------------
class JarvisMissionController:
    def __init__(self):
        self.voice = VoiceEngine()
        self.lock = threading.Lock()
        self.mission_thread = None
        self.doubt_event = threading.Event()
        self.stop_event = threading.Event()
        self.pause_event = threading.Event()
        self.pause_event.set()
        self.doubt_resolution = None
        self.stop_requested = False
        self.active_hwnd = 0
        self.vision_event = threading.Event()
        self.vision_results = {}
        self.direct_vision_blocked = False
        self.vision_relay_cooldown_until = 0.0
        self.last_search_submit_ts = 0.0
        self.active_prof_id = 0
        self.active_display_name = "Edge Profile"
        self.skip_current_profile = False
        self.consecutive_slow_loads = 0
        self.last_slow_voice_ts = 0.0

        self.state = {
            "agentRunning": True,
            "missionState": "idle",  # idle | running | paused_user | paused_doubt | completed | aborted
            "activeProfileIndex": None,
            "activeQuery": None,
            "doubt": None,
            "pendingVisionRequest": None,
            "aiCheckIn": None,
            "aiCheckInHistory": [],
            "profiles": [],
            "savedCheckpoint": None,
            "auditEvents": [],
            "evidenceFrames": [],
            "logs": [],
            "lastUpdate": now_iso(),
        }
        self.state["savedCheckpoint"] = self._build_checkpoint_summary()

    def submit_vision_result(self, req_id: str, ok: bool, result=None, error: str = ""):
        err_low = str(error or "").lower()
        if not ok and ("html" in err_low or "session" in err_low or "refresh" in err_low):
            self.vision_relay_cooldown_until = time.time() + 180.0
        with self.lock:
            self.vision_results[req_id] = result if ok and isinstance(result, dict) else None
            cur = self.state.get("pendingVisionRequest")
            if isinstance(cur, dict) and cur.get("id") == req_id:
                self.state["pendingVisionRequest"] = None
                self.state["lastUpdate"] = now_iso()
            self.vision_event.set()

    def _vision_locate(self, image_b64: str, goal: str, server_url: str = ""):
        if not image_b64 or self.stop_event.is_set():
            return None

        # Fast path only if direct server API accepts unauthenticated JSON
        if server_url and not self.direct_vision_blocked:
            direct = call_vision_eye(server_url, image_b64, goal=goal)
            if isinstance(direct, dict):
                if direct.get("__html_proxy"):
                    self.direct_vision_blocked = True
                else:
                    return direct

        if time.time() < self.vision_relay_cooldown_until:
            return None

        # Authenticated Chrome HUD relay (works seamlessly when Chrome tab is active/fresh)
        req_id = str(uuid.uuid4())
        with self.lock:
            self.vision_results.pop(req_id, None)
            self.vision_event.clear()
            self.state["pendingVisionRequest"] = {
                "id": req_id,
                "imageBase64": image_b64,
                "mimeType": "image/png",
                "goal": goal,
            }
            self.state["lastUpdate"] = now_iso()

        deadline = time.time() + 11.0
        while time.time() < deadline:
            if self.stop_event.is_set():
                break
            with self.lock:
                if req_id in self.vision_results:
                    return self.vision_results.pop(req_id, None)
            self.vision_event.wait(timeout=0.3)

        # Avoid stalling 11s again if Chrome tab didn't answer promptly (e.g. backgrounded/stale tab)
        self.vision_relay_cooldown_until = time.time() + 90.0
        with self.lock:
            cur = self.state.get("pendingVisionRequest")
            if isinstance(cur, dict) and cur.get("id") == req_id:
                self.state["pendingVisionRequest"] = None
            return self.vision_results.pop(req_id, None)

    def _checkpoint_path(self) -> Path:
        return Path.home() / ".jarvis_mission_checkpoint.json"

    def _load_checkpoint(self):
        try:
            p = self._checkpoint_path()
            if p.exists():
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return None

    def _build_checkpoint_summary(self):
        cp = self._load_checkpoint()
        if not cp or cp.get("completedAll"):
            return None
        profs = cp.get("profiles", [])
        if not profs:
            return None
        total_done = 0
        total_target = 0
        next_name = ""
        next_search = 0
        has_work_left = False
        for p in profs:
            if not p.get("enabled", True):
                continue
            tgt = int(p.get("targetSearches", 10))
            done = min(tgt, int(p.get("completedSearches", 0)))
            total_target += tgt
            st = p.get("status", "idle")
            if st == "completed":
                total_done += tgt
            elif st != "skipped":
                total_done += done
                if done < tgt and not next_name:
                    next_name = p.get("displayName", p.get("profileDir", "Profile"))
                    next_search = done + 1
                    has_work_left = True
        if not has_work_left or total_done <= 0:
            return None
        return {
            "hasResumable": True,
            "totalCompletedSearches": total_done,
            "totalTargetSearches": total_target,
            "nextProfileName": next_name,
            "nextSearchIndex": next_search,
            "updatedAt": cp.get("updatedAt", now_iso()),
        }

    def _save_checkpoint(self, completed_all: bool = False):
        try:
            with self.lock:
                snapshot_profiles = [
                    {
                        "id": p.get("id"),
                        "profileDir": p.get("profileDir"),
                        "displayName": p.get("displayName"),
                        "enabled": p.get("status") != "skipped" or bool(p.get("completedSearches", 0)),
                        "completedSearches": int(p.get("completedSearches", 0)),
                        "targetSearches": int(p.get("targetSearches", 10)),
                        "status": p.get("status", "idle"),
                        "searchMeter": p.get("searchMeter", ""),
                        "coinsBefore": p.get("coinsBefore"),
                        "coinsAfter": p.get("coinsAfter"),
                        "lastNote": p.get("lastNote", ""),
                    }
                    for p in self.state["profiles"]
                ]
            payload = {
                "completedAll": bool(completed_all),
                "updatedAt": now_iso(),
                "profiles": snapshot_profiles,
            }
            self._checkpoint_path().write_text(json.dumps(payload), encoding="utf-8")
            summary = None if completed_all else self._build_checkpoint_summary()
            with self.lock:
                self.state["savedCheckpoint"] = summary
        except Exception:
            pass

    def set_voice_preferences(self, voice_enabled: bool, voice_language: str, voice_source: str):
        with self.lock:
            self.voice.language = voice_language or "hi-IN"
            # Never double-speak: only speak from terminal when voiceSource == "terminal"
            self.voice.enabled = bool(voice_enabled) and (voice_source == "terminal")
            if not self.voice.enabled:
                self.voice.clear()

    def _record_audit(self, profile_id, profile_name: str, ev_type: str, detail: str, url: str = ""):
        with self.lock:
            self.state["auditEvents"].append({
                "time": now_iso(),
                "profileId": profile_id,
                "profileName": profile_name,
                "type": ev_type,
                "detail": detail,
                "url": (url or "")[:140],
            })
            self.state["auditEvents"] = self.state["auditEvents"][-80:]
            self.state["lastUpdate"] = now_iso()

    def _save_evidence_frame(self, profile_id: int, profile_name: str, label: str, image_b64: str, page_url: str = ""):
        if not image_b64:
            return
        frame = {
            "profileId": profile_id,
            "profileName": profile_name,
            "label": label,
            "capturedAt": now_iso(),
            "pageUrl": (page_url or "")[:160],
            "dataUrl": f"data:image/png;base64,{image_b64}",
        }
        with self.lock:
            frames = [f for f in self.state["evidenceFrames"] if f.get("profileId") != profile_id]
            frames.append(frame)
            self.state["evidenceFrames"] = frames[-8:]
            self.state["lastUpdate"] = now_iso()

    def _live_ai_checkin(
        self,
        stage: str,
        status: str,
        profile_name: str,
        insight: str,
        coins=None,
        search_progress: str = "",
        keep_earning_progress: str = "",
        active_card: str = "",
        verifier: str = "Hybrid UIA + Gemini Vision AI",
        confidence: int = 92,
    ):
        ts = now_iso()
        with self.lock:
            prev = self.state.get("aiCheckIn") or {}
            entry = {
                "stage": stage,
                "status": status,
                "profileName": profile_name,
                "coins": coins if coins is not None else prev.get("coins"),
                "searchProgress": search_progress or prev.get("searchProgress", ""),
                "keepEarningProgress": keep_earning_progress or prev.get("keepEarningProgress", ""),
                "activeCard": active_card,
                "verifier": verifier,
                "confidence": int(confidence),
                "lastInsight": insight,
                "updatedAt": ts,
            }
            self.state["aiCheckIn"] = entry
            hist = self.state.get("aiCheckInHistory") or []
            hist.append({
                "time": ts,
                "stage": stage,
                "status": status,
                "profileName": profile_name,
                "insight": insight,
                "confidence": int(confidence),
            })
            self.state["aiCheckInHistory"] = hist[-14:]
            self.state["lastUpdate"] = ts

    def log(self, message: str):
        print(f"[{datetime.now().strftime('%H:%M:%S')}] {message}")
        with self.lock:
            self.state["logs"].append({"time": now_iso(), "text": message})
            self.state["logs"] = self.state["logs"][-60:]
            self.state["lastUpdate"] = now_iso()

    def get_snapshot(self):
        with self.lock:
            return json.loads(json.dumps(self.state))

    def ask_doubt(
        self,
        profile_id: int,
        profile_name: str,
        question: str,
        reason: str,
        options: list,
        spoken_question=None,
    ) -> str:
        doubt_obj = {
            "id": str(uuid.uuid4()),
            "profileId": profile_id,
            "profileName": profile_name,
            "question": question,
            "spokenQuestion": spoken_question or question,
            "reason": reason,
            "options": options,
            "createdAt": now_iso(),
        }
        with self.lock:
            self.state["missionState"] = "paused_doubt"
            self.state["doubt"] = doubt_obj
            self.state["lastUpdate"] = now_iso()
            self.doubt_resolution = None
            self.doubt_event.clear()

        self.voice.speak(spoken_question or question, question)
        self.log(f"DOUBT ({profile_name}): {question}")
        self.log("Waiting for your answer in the J.A.R.V.I.S. Web HUD (or press Enter here to continue)...")

        self.doubt_event.wait()

        with self.lock:
            action = self.doubt_resolution or "continue"
            self.state["doubt"] = None
            if not self.stop_requested:
                self.state["missionState"] = "running"
            self.state["lastUpdate"] = now_iso()
        return action

    def resolve_doubt(self, action: str):
        with self.lock:
            self.doubt_resolution = action
            self.state["doubt"] = None
            if action == "abort":
                self.stop_requested = True
                self.state["missionState"] = "aborted"
            else:
                self.state["missionState"] = "running"
            self.state["lastUpdate"] = now_iso()
            self.doubt_event.set()

    def start_mission(self, payload: dict):
        old_thread = None
        with self.lock:
            if self.state["missionState"] in ("running", "paused_user", "paused_doubt"):
                return False, "A mission is already in progress."
            if self.mission_thread is not None and self.mission_thread.is_alive():
                old_thread = self.mission_thread

        if old_thread is not None:
            self.stop_event.set()
            self.pause_event.set()
            old_thread.join(timeout=2.5)

        profiles = payload.get("profiles", [])
        settings = payload.get("settings", {})
        resume_flag = bool(payload.get("resumeFromCheckpoint", False))
        saved_cp = self._load_checkpoint() if resume_flag else None
        saved_map_dir = {}
        saved_map_id = {}
        if saved_cp and not saved_cp.get("completedAll"):
            for sp in saved_cp.get("profiles", []):
                if sp.get("profileDir"):
                    saved_map_dir[sp["profileDir"]] = sp
                if sp.get("id") is not None:
                    saved_map_id[sp["id"]] = sp

        with self.lock:
            voice_source = settings.get("voiceSource", "hud")
            self.voice.enabled = bool(settings.get("voiceEnabled", True)) and (voice_source == "terminal")
            self.voice.language = settings.get("voiceLanguage", "hi-IN")
            if not self.voice.enabled:
                self.voice.clear()
            self.stop_requested = False
            self.stop_event.clear()
            self.pause_event.set()
            self.doubt_event.clear()
            self.vision_event.clear()
            self.vision_results.clear()
            self.direct_vision_blocked = False
            self.vision_relay_cooldown_until = 0.0
            self.last_search_submit_ts = 0.0
            self.active_prof_id = 0
            self.active_display_name = "Edge Profile"
            self.skip_current_profile = False
            self.consecutive_slow_loads = 0
            self.last_slow_voice_ts = 0.0
            self.active_hwnd = 0
            self.state["missionState"] = "running"
            self.state["doubt"] = None
            self.state["pendingVisionRequest"] = None
            self.state["aiCheckIn"] = None
            self.state["aiCheckInHistory"] = []
            self.state["activeProfileIndex"] = None
            self.state["activeQuery"] = None
            self.state["auditEvents"] = []
            self.state["evidenceFrames"] = []

            init_profiles = []
            for p in profiles:
                matched = None
                if resume_flag:
                    matched = saved_map_dir.get(p.get("profileDir")) or saved_map_id.get(p.get("id"))
                tgt = int(p.get("targetSearches", 10))
                restored_done = min(tgt, int(matched.get("completedSearches", 0))) if matched else 0
                restored_status = matched.get("status", "idle") if matched else "idle"
                if not p.get("enabled", True):
                    restored_status = "skipped"
                elif restored_status not in ("completed", "skipped"):
                    restored_status = "idle"
                init_profiles.append({
                    "id": p["id"],
                    "profileDir": p["profileDir"],
                    "displayName": p["displayName"],
                    "completedSearches": tgt if restored_status == "completed" else restored_done,
                    "targetSearches": tgt,
                    "claimedPoints": 0,
                    "searchBoxCount": 0,
                    "urlFallbackCount": 0,
                    "aiModeCount": 0,
                    "coinsBefore": matched.get("coinsBefore") if matched else None,
                    "coinsAfter": matched.get("coinsAfter") if matched else None,
                    "searchMeter": matched.get("searchMeter", "") if matched else "",
                    "coinsVerified": True if restored_status == "completed" else None,
                    "lastNote": matched.get("lastNote", "") if matched else "",
                    "status": restored_status,
                })
            self.state["profiles"] = init_profiles
            self.state["lastUpdate"] = now_iso()

        self.mission_thread = threading.Thread(
            target=self._run_mission, args=(profiles, settings, resume_flag), daemon=True
        )
        self.mission_thread.start()
        return True, "Resuming saved mission." if resume_flag else "Mission initiated."

    def pause_mission(self):
        with self.lock:
            if self.state["missionState"] != "running":
                return False, "No active mission to pause."
            self.pause_event.clear()
            self.state["missionState"] = "paused_user"
            self.state["lastUpdate"] = now_iso()
        self._save_checkpoint(completed_all=False)
        self.voice.speak(
            "सर, काम यहीं रोक दिया है। Resume दबाते ही यहीं से आगे बढ़ूँगा।",
            "Mission paused right here, Sir. Click Resume anytime to continue from this exact step.",
        )
        self.log("MISSION PAUSED by user. Checkpoint saved.")
        return True, "Paused"

    def resume_mission(self):
        hwnd_to_focus = 0
        with self.lock:
            if self.state["missionState"] != "paused_user":
                return False, "Mission is not paused."
            self.state["missionState"] = "running"
            self.pause_event.set()
            hwnd_to_focus = self.active_hwnd
            self.state["lastUpdate"] = now_iso()
        if hwnd_to_focus and is_edge_hwnd_valid(hwnd_to_focus):
            threading.Thread(target=focus_and_maximize, args=(hwnd_to_focus,), daemon=True).start()
        self.voice.speak(
            "जी सर, जहाँ रोका था वहीं से आगे बढ़ रहा हूँ।",
            "Ji Sir, jahan roka tha wahin se aage badh raha hoon.",
        )
        self.log("MISSION RESUMED from exact paused step.")
        return True, "Resumed"

    def abort_mission(self):
        hwnd_to_close = 0
        self._save_checkpoint(completed_all=False)
        with self.lock:
            self.stop_requested = True
            self.stop_event.set()
            self.pause_event.set()
            self.doubt_resolution = "abort"
            self.doubt_event.set()
            self.vision_event.set()
            hwnd_to_close = self.active_hwnd
            self.active_hwnd = 0
            self.state["missionState"] = "aborted"
            self.state["doubt"] = None
            self.state["pendingVisionRequest"] = None
            self.state["activeProfileIndex"] = None
            self.state["activeQuery"] = None
            self.state["lastUpdate"] = now_iso()
        if hwnd_to_close:
            close_edge_hwnd(hwnd_to_close)
        self.voice.clear()
        self.voice.speak("जी सर, मिशन रोक दिया गया है। आप बाद में यहीं से Resume कर सकते हैं।", "Mission stopped and checkpoint saved, Sir.")
        self.log("MISSION STOPPED by user command (checkpoint saved for resume).")

    def _wait_if_paused(self) -> bool:
        was_paused = False
        while not self.pause_event.is_set():
            was_paused = True
            if self.stop_event.is_set():
                return True
            time.sleep(0.25)
        if was_paused and not self.stop_event.is_set():
            hwnd = self.active_hwnd
            if hwnd and is_edge_hwnd_valid(hwnd):
                focus_and_maximize(hwnd)
        return self.stop_event.is_set()

    def _sleep(self, seconds: float) -> bool:
        """Interruptible & pause-aware sleep; returns True if mission should abort."""
        if seconds <= 0:
            return self._wait_if_paused()
        remaining = float(seconds)
        while remaining > 0:
            if self._wait_if_paused():
                return True
            chunk = min(0.4, remaining)
            if self.stop_event.wait(timeout=chunk):
                return True
            if self.pause_event.is_set():
                remaining -= chunk
        return self.stop_event.is_set()

    def _ensure_profile_edge_window(
        self,
        hwnd: int,
        uia: EdgeUIAController,
        profile_dir: str,
        display_name: str,
        msedge_exe: str,
        start_url: str = "https://www.bing.com/?FORM=QBLH",
    ) -> int:
        if self.stop_event.is_set():
            return hwnd
        if hwnd and is_edge_hwnd_valid(hwnd):
            ensure_edge_foreground(hwnd)
            return hwnd
        self.log(f"[{display_name}] Edge window closed or missing on resume — reopening profile '{profile_dir}' cleanly...")
        before_hwnds = get_edge_hwnds()
        subprocess.Popen([
            msedge_exe,
            f"--profile-directory={profile_dir}",
            "--new-window",
            "--force-renderer-accessibility",
            start_url,
        ])
        new_hwnd = 0
        deadline = time.time() + 14.0
        while time.time() < deadline:
            if self.stop_event.is_set():
                break
            diff = get_edge_hwnds() - before_hwnds
            if diff:
                new_hwnd = sorted(diff)[-1]
                break
            if self._sleep(0.35):
                break
        if new_hwnd:
            with self.lock:
                self.active_hwnd = new_hwnd
            focus_and_maximize(new_hwnd)
            self._wait_for_load_and_check_internet(
                new_hwnd, uia, target_url=start_url, min_wait=1.8, timeout=20.0
            )
            return new_hwnd
        return hwnd

    def _wait_for_load_and_check_internet(
        self,
        hwnd: int,
        uia: EdgeUIAController,
        target_url: str = "",
        min_wait: float = 1.8,
        timeout: float = 22.0,
        allow_auto_reload: bool = True,
    ) -> str:
        prof_id = self.active_prof_id
        display_name = self.active_display_name or "Edge Profile"

        def _on_slow(elapsed_s: float):
            self.log(f"[{display_name}] Internet is slow ({elapsed_s:.1f}s) — waiting for tab to finish loading before continuing...")
            self._live_ai_checkin(
                stage="network_check",
                status="healing",
                profile_name=display_name,
                insight=f"Edge tab still loading after {elapsed_s:.0f}s (slow internet) — waiting cleanly before next action.",
                verifier="Local UIA Network Guard",
                confidence=92,
            )

        start_ts = time.time()
        status = uia.wait_for_load(
            hwnd,
            min_wait=min_wait,
            timeout=timeout,
            stop_event=self.stop_event,
            pause_event=self.pause_event,
            slow_notice_cb=_on_slow,
        )
        if status == "aborted" or self.stop_event.is_set():
            return "aborted"

        net_err = uia.detect_network_error(hwnd)
        if net_err:
            status = "network_error"

        if status == "loaded":
            elapsed = time.time() - start_ts
            if elapsed >= 11.5:
                self.consecutive_slow_loads += 1
                self.log(f"[{display_name}] Slow internet: page finished loading in {elapsed:.1f}s (slow streak={self.consecutive_slow_loads}).")
                if self.consecutive_slow_loads >= 3 and (time.time() - self.last_slow_voice_ts) > 50.0:
                    self.last_slow_voice_ts = time.time()
                    self.voice.speak(
                        "सर, आपका इंटरनेट थोड़ा स्लो चल रहा है, इसलिए मैं हर पेज लोड होने का इंतज़ार करके ही अगली सर्च कर रहा हूँ।",
                        "Sir, aapka internet thoda slow chal raha hai, isliye main har page load hone ka intezaar karke search kar raha hoon.",
                    )
            else:
                self.consecutive_slow_loads = 0
            return "loaded"

        if allow_auto_reload and not self.stop_event.is_set() and not self._wait_if_paused():
            self.log(
                f"[{display_name}] Tab still loading or hit '{net_err or status}' — retrying page load once before pausing..."
            )
            if target_url and target_url.startswith("http") and ensure_edge_foreground(hwnd):
                press_combo(VK_CONTROL, ord("L"))
                if not self._sleep(0.2):
                    press_combo(VK_CONTROL, ord("A"))
                    press_key(VK_BACK)
                    if type_text_human(
                        target_url,
                        min_ms=6,
                        max_ms=14,
                        stop_event=self.stop_event,
                        pause_event=self.pause_event,
                        target_hwnd=hwnd,
                    ) and ensure_edge_foreground(hwnd):
                        press_key(VK_RETURN)
                status = uia.wait_for_load(
                    hwnd,
                    min_wait=2.0,
                    timeout=18.0,
                    stop_event=self.stop_event,
                    pause_event=self.pause_event,
                    slow_notice_cb=_on_slow,
                )
            else:
                status = uia.reload_and_wait(
                    hwnd,
                    min_wait=2.0,
                    timeout=18.0,
                    stop_event=self.stop_event,
                    pause_event=self.pause_event,
                    slow_notice_cb=_on_slow,
                )
            if status == "aborted" or self.stop_event.is_set():
                return "aborted"
            net_err = uia.detect_network_error(hwnd)
            if net_err:
                status = "network_error"
            if status == "loaded":
                self.consecutive_slow_loads += 1
                return "loaded"

        # Still spinning after timeout or stuck on network error -> pause & tell the user clearly!
        while not self.stop_event.is_set():
            snap_b64 = capture_window_png_base64(hwnd)
            if snap_b64:
                self._save_evidence_frame(
                    prof_id,
                    display_name,
                    f"Slow Internet / Network Screen ({net_err or status})",
                    snap_b64,
                    uia.get_address_bar_url(hwnd) or target_url,
                )
            reason_desc = f" ({net_err})" if net_err else " (tab still loading/reloading)"
            self._record_audit(
                prof_id,
                display_name,
                "slow_internet_detected",
                f"Internet is very slow or unreachable{reason_desc}; paused searches to notify user.",
                uia.get_address_bar_url(hwnd) or target_url,
            )
            self._live_ai_checkin(
                stage="network_check",
                status="healing",
                profile_name=display_name,
                insight="Aapka internet bahut slow hai — Edge tab load nahi ho paya. Searches paused until user checks connection.",
                verifier="Edge UIA Network Guard",
                confidence=96,
            )
            action = self.ask_doubt(
                profile_id=prof_id,
                profile_name=display_name,
                question=(
                    f"Sir, aapka internet bahut slow hai ya connection ruk gaya hai — {display_name} par Edge tab abhi bhi reload/load ho raha hai"
                    f"{reason_desc}. Kripya internet check karein, phir 'Reload & Retry' dabayein."
                ),
                spoken_question=(
                    f"सर, आपका इंटरनेट बहुत स्लो है — {display_name} पर पेज अभी भी लोड हो रहा है या खुल नहीं पाया। कृपया अपना इंटरनेट चेक करें, फिर रीलोड और रिट्राई दबाएं।"
                    if self.voice.language == "hi-IN"
                    else None
                ),
                reason="slow_internet",
                options=[
                    {"action": "retry", "label": "Reload & Retry"},
                    {"action": "continue", "label": "Wait & Continue"},
                    {"action": "skip_profile", "label": "Skip This Profile"},
                    {"action": "abort", "label": "Abort Mission"},
                ],
            )
            if action == "abort" or self.stop_event.is_set():
                return "aborted"
            if action == "skip_profile":
                self.skip_current_profile = True
                return "skip"

            # Retry / Continue: reload cleanly and verify page finishes loading
            if target_url and target_url.startswith("http") and ensure_edge_foreground(hwnd):
                press_combo(VK_CONTROL, ord("L"))
                if not self._sleep(0.2):
                    press_combo(VK_CONTROL, ord("A"))
                    press_key(VK_BACK)
                    if type_text_human(
                        target_url,
                        min_ms=6,
                        max_ms=14,
                        stop_event=self.stop_event,
                        pause_event=self.pause_event,
                        target_hwnd=hwnd,
                    ) and ensure_edge_foreground(hwnd):
                        press_key(VK_RETURN)
                status = uia.wait_for_load(
                    hwnd,
                    min_wait=2.0,
                    timeout=20.0,
                    stop_event=self.stop_event,
                    pause_event=self.pause_event,
                    slow_notice_cb=_on_slow,
                )
            else:
                status = uia.reload_and_wait(
                    hwnd,
                    min_wait=2.0,
                    timeout=20.0,
                    stop_event=self.stop_event,
                    pause_event=self.pause_event,
                    slow_notice_cb=_on_slow,
                )
            if status == "aborted" or self.stop_event.is_set():
                return "aborted"
            net_err = uia.detect_network_error(hwnd)
            if net_err:
                status = "network_error"
            if status == "loaded" or action == "continue":
                if not net_err:
                    self.consecutive_slow_loads = 0
                    return "loaded"
        return "aborted"

    def _update_profile_state(self, idx: int, **kwargs):
        with self.lock:
            if 0 <= idx < len(self.state["profiles"]):
                self.state["profiles"][idx].update(kwargs)
                self.state["lastUpdate"] = now_iso()

    def _human_irregular_delay(self, min_s: float, max_s: float) -> float:
        span = max(1.0, max_s - min_s)
        roll = random.random()
        if roll < 0.32:
            wait_s = random.uniform(min_s, min_s + span * 0.25)
        elif roll < 0.76:
            wait_s = random.uniform(min_s + span * 0.25, min_s + span * 0.65)
        else:
            wait_s = random.uniform(min_s + span * 0.65, max_s)
        return round(max(1.2, wait_s), 2)

    def _navigate_address_bar(self, hwnd: int, uia: EdgeUIAController, url: str) -> str:
        if self._wait_if_paused():
            return "aborted"
        if not ensure_edge_foreground(hwnd):
            self._sleep(0.25)
            if not ensure_edge_foreground(hwnd):
                self.log("[JARVIS] Skipped URL navigation because Edge was not foreground (blocked Chrome leak).")
                return "aborted"
        press_combo(VK_CONTROL, ord("L"))
        if self._sleep(0.25):
            return "aborted"
        if not ensure_edge_foreground(hwnd):
            return "aborted"
        press_combo(VK_CONTROL, ord("A"))
        if self._sleep(0.08):
            return "aborted"
        press_key(VK_BACK)
        if self._sleep(0.12):
            return "aborted"
        if not type_text_human(url, min_ms=6, max_ms=14, stop_event=self.stop_event, pause_event=self.pause_event, target_hwnd=hwnd):
            return "aborted"
        if self._sleep(0.15):
            return "aborted"
        if not ensure_edge_foreground(hwnd):
            return "aborted"
        press_key(VK_RETURN)
        return self._wait_for_load_and_check_internet(
            hwnd, uia, target_url=url, min_wait=1.8, timeout=22.0
        )

    def _history_path(self) -> Path:
        return Path.home() / ".jarvis_search_history.json"

    def _load_history(self) -> list:
        try:
            p = self._history_path()
            if p.exists():
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return [str(x).strip() for x in data if str(x).strip()][-600:]
        except Exception:
            pass
        return []

    def _save_history(self, items: list):
        try:
            self._history_path().write_text(json.dumps(items[-600:]), encoding="utf-8")
        except Exception:
            pass

    def _ensure_unique_query(self, raw_query: str, seen_lower: set) -> str:
        q = raw_query.strip()
        if not q:
            return q
        if q.lower() not in seen_lower:
            seen_lower.add(q.lower())
            return q
        modifiers = [
            "explained clearly",
            "latest updates 2026",
            "step by step guide",
            "benefits and uses",
            "how it works today",
            "complete overview",
            "practical examples",
            "key facts summary",
        ]
        random.shuffle(modifiers)
        for mod in modifiers:
            candidate = f"{q} {mod}"
            if candidate.lower() not in seen_lower:
                seen_lower.add(candidate.lower())
                return candidate
        fallback = f"{q} {random.randint(10, 99)}"
        seen_lower.add(fallback.lower())
        return fallback

    def _ensure_on_bing_page(self, hwnd: int, uia: EdgeUIAController, query_hint: str = ""):
        if self.stop_event.is_set():
            return
        cur_url = uia.get_address_bar_url(hwnd)
        if uia.is_bing_search_or_home_url(cur_url):
            return
        if not cur_url and uia.is_bing_search_title(hwnd):
            return
        if cur_url:
            self.log(f"[JARVIS] Left Bing ({cur_url[:70]}); restoring classic Bing Search...")
        target = (
            f"https://www.bing.com/search?q={urllib.parse.quote_plus(query_hint)}&FORM=QBLH"
            if query_hint
            else "https://www.bing.com/?FORM=QBLH"
        )
        self._navigate_address_bar(hwnd, uia, target)

    def _scroll_page_to_top(self, hwnd: int, uia: EdgeUIAController = None):
        if self.stop_event.is_set():
            return
        if uia is not None:
            uia.scroll_document_to_top(hwnd)
        else:
            focus_and_maximize(hwnd)
            press_combo(VK_CONTROL, VK_HOME)
            self._sleep(0.14)

    def _wait_for_flyout_loaded(self, opened_hwnd: int, uia: EdgeUIAController, timeout: float = 4.2) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.stop_event.is_set():
                return False
            if uia.is_rewards_flyout_loaded(opened_hwnd):
                return True
            if self._sleep(0.35):
                return False
        return uia.is_rewards_flyout_loaded(opened_hwnd)

    def _inspect_bing_rewards_panel(
        self,
        opened_hwnd: int,
        uia: EdgeUIAController,
        prof_id: int,
        display_name: str,
        server_url: str,
        label: str = "Search with Bing Flyout Proof",
        fallback_to_pointsbreakdown: bool = True,
        query_hint: str = "",
        auto_claim_flyout: bool = False,
        keep_flyout_open: bool = False,
    ) -> dict:
        # Always ensure we are on www.bing.com (never stuck on an external site like techcompare.app)
        self._ensure_on_bing_page(opened_hwnd, uia, query_hint=query_hint)
        if self.stop_event.is_set():
            return {"availablePoints": None, "pcEarned": None, "pcMax": None, "searchMeter": ""}

        self._scroll_page_to_top(opened_hwnd, uia)
        # Wait briefly if top-right Bing Rewards badge is still hydrating from "Sign in" -> points
        avail_pts = uia.read_bing_header_coins(opened_hwnd)
        if avail_pts is None:
            for _ in range(4):
                if self._sleep(0.45):
                    return {"availablePoints": None, "pcEarned": None, "pcMax": None, "searchMeter": ""}
                avail_pts = uia.read_bing_header_coins(opened_hwnd)
                if avail_pts is not None:
                    break

        pc_earned = None
        pc_max = None
        search_meter = ""
        proof_b64 = ""

        # Step 1: Open Bing's top-right Microsoft Rewards flyout drawer ("Search with Bing X/30")
        badge_pt = uia.find_bing_rewards_badge_center(opened_hwnd)
        if not badge_pt:
            hdr_b64 = capture_window_png_base64(opened_hwnd)
            if hdr_b64:
                vis_hdr = self._vision_locate(hdr_b64, "find_rewards_badge", server_url)
                if vis_hdr:
                    if avail_pts is None and vis_hdr.get("availablePoints") is not None:
                        avail_pts = int(vis_hdr["availablePoints"])
                    if vis_hdr.get("rewardBadgeVisible"):
                        wrect = get_window_rect(opened_hwnd)
                        if wrect:
                            wx, wy, ww, wh = wrect
                            bx = wx + int((float(vis_hdr.get("rewardBadgeXNorm", 900)) / 1000.0) * ww)
                            by = wy + int((float(vis_hdr.get("rewardBadgeYNorm", 115)) / 1000.0) * wh)
                            badge_pt = (bx, by)

        flyout_claimed_delta = 0
        if badge_pt and not self.stop_event.is_set():
            flyout_ok = False
            for open_try in range(2):
                focus_and_maximize(opened_hwnd)
                click_at(badge_pt[0], badge_pt[1])
                if self._wait_for_flyout_loaded(opened_hwnd, uia, timeout=4.2):
                    flyout_ok = True
                    break
                press_key(VK_ESCAPE)
                if self._sleep(0.45):
                    break
                self._scroll_page_to_top(opened_hwnd, uia)
                if open_try == 0:
                    badge_pt = uia.find_bing_rewards_badge_center(opened_hwnd) or badge_pt

            if flyout_ok and not self.stop_event.is_set():
                # Claim any immediate top-of-flyout "X unclaimed points -> Claim" button (locally & reliably!)
                if auto_claim_flyout:
                    pts_pre = uia.read_bing_header_coins(opened_hwnd) or avail_pts
                    for claim_try in range(2):
                        top_claim_btn = uia.find_flyout_unclaimed_claim_button(opened_hwnd)
                        if not top_claim_btn and claim_try == 0 and uia.has_flyout_unclaimed_points(opened_hwnd):
                            top_fly_b64 = capture_window_png_base64(opened_hwnd)
                            if top_fly_b64:
                                vis_top_c = self._vision_locate(top_fly_b64, "find_keep_earning", server_url)
                                if vis_top_c and vis_top_c.get("drawerClaimVisible"):
                                    wrect = get_window_rect(opened_hwnd)
                                    if wrect:
                                        wx, wy, ww, wh = wrect
                                        top_claim_btn = (
                                            wx + int((float(vis_top_c.get("drawerClaimXNorm", 925)) / 1000.0) * ww),
                                            wy + int((float(vis_top_c.get("drawerClaimYNorm", 240)) / 1000.0) * wh),
                                        )
                        if not top_claim_btn:
                            break
                        focus_and_maximize(opened_hwnd)
                        click_at(top_claim_btn[0], top_claim_btn[1])
                        self.log(f"[{display_name}] Clicked flyout unclaimed points 'Claim' button at ({top_claim_btn[0]}, {top_claim_btn[1]}).")
                        if self._sleep(2.1):
                            break
                        pts_now = uia.read_bing_header_coins(opened_hwnd)
                        if pts_now is not None:
                            avail_pts = pts_now
                            if pts_pre is not None and pts_now > pts_pre:
                                flyout_claimed_delta += pts_now - pts_pre
                                pts_pre = pts_now
                        if not uia.has_flyout_unclaimed_points(opened_hwnd):
                            break
                    if flyout_claimed_delta > 0:
                        self._record_audit(
                            prof_id,
                            display_name,
                            "points_claimed",
                            f"Claimed +{flyout_claimed_delta} unclaimed points inside Bing Rewards flyout.",
                            uia.get_address_bar_url(opened_hwnd),
                        )

                # Read Search with Bing meter FIRST before scrolling (usually already in flyout DOM!), then scroll only if needed
                fly_snap0 = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
                avail_pts = fly_snap0.get("availablePoints") or avail_pts
                pc_earned = fly_snap0.get("pcEarned")
                pc_max = fly_snap0.get("pcMax")
                search_meter = fly_snap0.get("searchMeter", "")

                fly_pt = uia.get_rewards_flyout_scroll_point(opened_hwnd)
                if pc_earned is None and fly_pt and not self.stop_event.is_set():
                    user32.SetCursorPos(fly_pt[0], fly_pt[1])
                    scroll_wheel(-6)
                    self._sleep(0.5)
                    fly_snap = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
                    avail_pts = fly_snap.get("availablePoints") or avail_pts
                    pc_earned = fly_snap.get("pcEarned")
                    pc_max = fly_snap.get("pcMax")
                    search_meter = fly_snap.get("searchMeter", "")

                # If Search with Bing is slightly lower inside confirmed flyout, scroll once more and re-read
                if pc_earned is None and fly_pt and not self.stop_event.is_set():
                    user32.SetCursorPos(fly_pt[0], fly_pt[1])
                    scroll_wheel(-6)
                    self._sleep(0.55)
                    fly_snap2 = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
                    avail_pts = fly_snap2.get("availablePoints") or avail_pts
                    pc_earned = fly_snap2.get("pcEarned")
                    pc_max = fly_snap2.get("pcMax")
                    search_meter = fly_snap2.get("searchMeter", "")

                proof_b64 = capture_window_png_base64(opened_hwnd)
                if proof_b64:
                    self._save_evidence_frame(
                        prof_id,
                        display_name,
                        label,
                        proof_b64,
                        uia.get_address_bar_url(opened_hwnd),
                    )
                    if pc_earned is None or avail_pts is None:
                        vis_fly = self._vision_locate(proof_b64, "read_rewards", server_url)
                        if vis_fly:
                            if avail_pts is None and vis_fly.get("availablePoints") is not None:
                                avail_pts = int(vis_fly["availablePoints"])
                            m_vis = re.search(r"(\\d{1,3})\\s*/\\s*(\\d{1,3})", str(vis_fly.get("searchMeter", "")))
                            if pc_earned is None and m_vis:
                                pc_earned = int(m_vis.group(1))
                                pc_max = int(m_vis.group(2))
                                search_meter = f"{pc_earned}/{pc_max}"
            should_keep_open = (
                keep_flyout_open
                and flyout_ok
                and pc_earned is not None
                and pc_max is not None
                and pc_max > 0
                and pc_earned >= pc_max
            )
            if not should_keep_open:
                press_key(VK_ESCAPE)
                self._sleep(0.35)
                self._scroll_page_to_top(opened_hwnd, uia)

        # Step 2: Only if flyout still didn't reveal X/Y, check rewards.bing.com/earn & scroll down cleanly to Search with Bing
        if pc_earned is None and fallback_to_pointsbreakdown and not self.stop_event.is_set():
            self._navigate_address_bar(opened_hwnd, uia, "https://rewards.bing.com/earn")
            if not self._sleep(1.5):
                doc_r = uia.get_document_rect(opened_hwnd)
                if doc_r:
                    user32.SetCursorPos(doc_r[0] + doc_r[2] // 2, doc_r[1] + doc_r[3] // 2)
                    scroll_wheel(-6)
                    self._sleep(0.5)
                bd_snap = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
                avail_pts = bd_snap.get("availablePoints") or avail_pts
                pc_earned = bd_snap.get("pcEarned")
                pc_max = bd_snap.get("pcMax")
                search_meter = bd_snap.get("searchMeter", "")
                bd_b64 = capture_window_png_base64(opened_hwnd)
                if bd_b64:
                    proof_b64 = bd_b64
                    self._save_evidence_frame(
                        prof_id,
                        display_name,
                        label,
                        bd_b64,
                        uia.get_address_bar_url(opened_hwnd) or "https://rewards.bing.com/earn",
                    )
                    if pc_earned is None or avail_pts is None:
                        vis_bd = self._vision_locate(bd_b64, "read_rewards", server_url)
                        if vis_bd:
                            if avail_pts is None and vis_bd.get("availablePoints") is not None:
                                avail_pts = int(vis_bd["availablePoints"])
                            m_vis = re.search(r"(\\d{1,3})\\s*/\\s*(\\d{1,3})", str(vis_bd.get("searchMeter", "")))
                            if pc_earned is None and m_vis:
                                pc_earned = int(m_vis.group(1))
                                pc_max = int(m_vis.group(2))
                                search_meter = f"{pc_earned}/{pc_max}"

        return {
            "availablePoints": avail_pts,
            "pcEarned": pc_earned,
            "pcMax": pc_max,
            "searchMeter": search_meter,
            "claimedDelta": flyout_claimed_delta,
        }

    def _claim_pending_rewards_flow(
        self,
        opened_hwnd: int,
        uia: EdgeUIAController,
        prof_id: int,
        display_name: str,
        server_url: str,
    ) -> dict:
        if self.stop_event.is_set():
            return {"claimed": False, "claimedDelta": 0, "availablePoints": None}

        self.log(f"[{display_name}] Initial searches done — opening Rewards Dashboard to claim 'Ready to claim' coins...")
        self.voice.speak(
            f"सर, शुरुआती सर्च हो गई हैं। अब {display_name} पर Ready to Claim कॉइन चेक करके क्लेम कर रहा हूँ।",
            f"Initial searches done, checking Rewards Dashboard to claim Ready to Claim coins on {display_name}.",
        )
        self._navigate_address_bar(opened_hwnd, uia, "https://rewards.bing.com/dashboard")
        if self._sleep(2.1):
            return {"claimed": False, "claimedDelta": 0, "availablePoints": None}

        # Wait extra if dashboard is showing login redirect briefly
        if uia.detect_signin_prompt(opened_hwnd):
            self._sleep(2.8)
            uia.wait_for_load(opened_hwnd, min_wait=1.2, timeout=14.0, stop_event=self.stop_event)

        self._scroll_page_to_top(opened_hwnd, uia)
        dash_snap = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
        pts_before = dash_snap.get("availablePoints")
        ready_pts = uia.read_ready_to_claim_points(opened_hwnd)
        self._live_ai_checkin(
            stage="dashboard_claim",
            status="verifying",
            profile_name=display_name,
            coins=pts_before,
            insight="Inspecting Rewards Dashboard for Ready-to-Claim bonus points...",
            verifier="Hybrid UIA + Gemini Vision",
            confidence=88,
        )

        # Locate Step-1 trigger: "Claim >" inside the "Ready to claim" card (via UIA + authenticated HUD Vision Relay!)
        trigger_pt = uia.find_dashboard_claim_trigger_center(opened_hwnd)
        if ready_pts is None or (ready_pts > 0 and not trigger_pt):
            dash_b64 = capture_window_png_base64(opened_hwnd)
            if dash_b64:
                vis_claim = self._vision_locate(dash_b64, "claim_rewards", server_url)
                if vis_claim:
                    if pts_before is None and vis_claim.get("availablePoints") is not None:
                        pts_before = int(vis_claim["availablePoints"])
                    if ready_pts is None and vis_claim.get("readyToClaimPoints") is not None:
                        ready_pts = int(vis_claim["readyToClaimPoints"])
                    if vis_claim.get("claimActionVisible") and (ready_pts is None or ready_pts > 0):
                        wrect = get_window_rect(opened_hwnd)
                        if wrect:
                            wx, wy, ww, wh = wrect
                            cx = wx + int((float(vis_claim.get("claimActionXNorm", 815)) / 1000.0) * ww)
                            cy = wy + int((float(vis_claim.get("claimActionYNorm", 350)) / 1000.0) * wh)
                            trigger_pt = (cx, cy)

        if ready_pts == 0:
            self.log(f"[{display_name}] Ready to claim is 0 — no pending daily bonus to claim.")
            self._record_audit(
                prof_id,
                display_name,
                "points_claim_checked",
                f"Checked Rewards dashboard after initial searches: Ready to claim=0 (Available points={pts_before}).",
                "https://rewards.bing.com/dashboard",
            )
            self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
            uia.reload_and_wait(opened_hwnd, min_wait=1.8, timeout=22.0, stop_event=self.stop_event)
            return {"claimed": False, "claimedDelta": 0, "availablePoints": pts_before}

        claimed_ok = False
        pts_after = pts_before
        if trigger_pt and not self.stop_event.is_set():
            focus_and_maximize(opened_hwnd)
            click_at(trigger_pt[0], trigger_pt[1])
            # Poll up to ~3.2s for right-side "Claim points" drawer button to appear after clicking "Claim >"
            btn_pt = None
            for _poll in range(5):
                if self._sleep(0.65):
                    return {"claimed": False, "claimedDelta": 0, "availablePoints": pts_after}
                btn_pt = uia.find_drawer_claim_points_button_center(opened_hwnd)
                if btn_pt:
                    break
            if not btn_pt and not self.stop_event.is_set():
                drawer_b64 = capture_window_png_base64(opened_hwnd)
                if drawer_b64:
                    vis_btn = self._vision_locate(drawer_b64, "claim_rewards", server_url)
                    if vis_btn and (vis_btn.get("claimActionVisible") or vis_btn.get("drawerClaimVisible")):
                        wrect = get_window_rect(opened_hwnd)
                        if wrect:
                            wx, wy, ww, wh = wrect
                            if vis_btn.get("claimActionVisible"):
                                bx = wx + int((float(vis_btn.get("claimActionXNorm", 870)) / 1000.0) * ww)
                                by = wy + int((float(vis_btn.get("claimActionYNorm", 240)) / 1000.0) * wh)
                            else:
                                bx = wx + int((float(vis_btn.get("drawerClaimXNorm", 870)) / 1000.0) * ww)
                                by = wy + int((float(vis_btn.get("drawerClaimYNorm", 240)) / 1000.0) * wh)
                            btn_pt = (bx, by)

            if btn_pt and not self.stop_event.is_set():
                focus_and_maximize(opened_hwnd)
                click_at(btn_pt[0], btn_pt[1])
                self.log(f"[{display_name}] Clicked 'Claim points' button at ({btn_pt[0]}, {btn_pt[1]}).")
                claimed_banner = False
                for _wait_i in range(6):
                    if self._sleep(0.65):
                        break
                    if uia.has_successfully_claimed_text(opened_hwnd):
                        claimed_banner = True
                        break
                    # Retry click once around ~2s if the Claim points button is still idle/unclicked
                    if _wait_i == 2:
                        still_btn = uia.find_drawer_claim_points_button_center(opened_hwnd)
                        if still_btn and not uia.has_successfully_claimed_text(opened_hwnd):
                            click_at(still_btn[0], still_btn[1])
                after_snap = uia.read_rewards_snapshot(opened_hwnd, stop_event=self.stop_event, allow_clipboard=False)
                pts_after = after_snap.get("availablePoints") or pts_after
                ready_after = uia.read_ready_to_claim_points(opened_hwnd)
                proof_b64 = capture_window_png_base64(opened_hwnd)
                if proof_b64:
                    self._save_evidence_frame(
                        prof_id,
                        display_name,
                        "Ready-to-Claim Points Claimed",
                        proof_b64,
                        "https://rewards.bing.com/dashboard",
                    )
                claimed_ok = bool(
                    claimed_banner
                    or (pts_before is not None and pts_after is not None and pts_after > pts_before)
                    or (ready_pts is not None and ready_pts > 0 and ready_after == 0)
                )
                delta = (
                    max(ready_pts or 0, pts_after - pts_before)
                    if (pts_before is not None and pts_after is not None and pts_after > pts_before)
                    else ((ready_pts or 3) if claimed_ok else 0)
                )
                if claimed_ok and delta > 0:
                    self.log(
                        f"[{display_name}] Claimed +{delta} Ready-to-Claim coins ({pts_before} -> {pts_after})!"
                    )
                    self._live_ai_checkin(
                        stage="dashboard_claim",
                        status="confirmed",
                        profile_name=display_name,
                        coins=pts_after,
                        insight=f"Claimed +{delta} Ready-to-Claim points ({pts_before} -> {pts_after}).",
                        verifier="Hybrid UIA + Gemini Vision",
                        confidence=97,
                    )
                    self._record_audit(
                        prof_id,
                        display_name,
                        "points_claimed",
                        f"Claimed +{delta} Ready-to-Claim points on Rewards dashboard ({pts_before} -> {pts_after}).",
                        "https://rewards.bing.com/dashboard",
                    )
                    self.voice.speak(
                        f"सर, {display_name} पर {delta} Ready to Claim कॉइन क्लेम हो गए हैं। अब आगे की सर्च शुरू कर रहा हूँ।",
                        f"Claimed {delta} Ready to Claim coins on {display_name}. Continuing searches.",
                    )
                else:
                    self.log(
                        f"[{display_name}] Checked Claim points drawer (points {pts_before} -> {pts_after}); returning to Bing."
                    )
                    self._record_audit(
                        prof_id,
                        display_name,
                        "points_claim_checked",
                        f"Opened Claim points drawer after initial searches (points {pts_before} -> {pts_after}).",
                        "https://rewards.bing.com/dashboard",
                    )
                self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                uia.reload_and_wait(opened_hwnd, min_wait=1.8, timeout=22.0, stop_event=self.stop_event)
                return {"claimed": claimed_ok, "claimedDelta": delta, "availablePoints": pts_after}
            else:
                self.log(f"[{display_name}] Opened Claim points drawer but Claim button was not detected; returning to Bing.")

        # Fallback return cleanly to Bing and reload before next search
        self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
        uia.reload_and_wait(opened_hwnd, min_wait=1.8, timeout=22.0, stop_event=self.stop_event)
        return {"claimed": False, "claimedDelta": 0, "availablePoints": pts_after}

    def _close_extra_tab_safely(
        self,
        opened_hwnd: int,
        uia: EdgeUIAController,
        before_hwnds: set,
        prev_tab_count: int,
        prev_url: str,
    ):
        extra_hwnds = get_edge_hwnds() - before_hwnds
        if extra_hwnds:
            for eh in extra_hwnds:
                if eh != opened_hwnd:
                    close_edge_hwnd(eh)
            focus_and_maximize(opened_hwnd)
            self._sleep(0.5)
            return

        now_tabs = uia.count_edge_tabs(opened_hwnd)
        if now_tabs > prev_tab_count:
            if ensure_edge_foreground(opened_hwnd):
                press_combo(VK_CONTROL, ord("W"))
            self._sleep(0.65)
            ensure_edge_foreground(opened_hwnd)
            return

        cur_u = uia.get_address_bar_url(opened_hwnd)
        if cur_u and prev_url and cur_u != prev_url:
            if ensure_edge_foreground(opened_hwnd):
                press_combo(VK_MENU, VK_LEFT)
                uia.wait_for_load(opened_hwnd, min_wait=1.2, timeout=10.0, stop_event=self.stop_event, pause_event=self.pause_event)
        self._ensure_on_bing_page(opened_hwnd, uia)

    def _open_bing_rewards_flyout(self, opened_hwnd: int, uia: EdgeUIAController, server_url: str) -> bool:
        if self.stop_event.is_set():
            return False
        # NEVER click the top badge if the Rewards flyout drawer is already open (that would toggle it CLOSED!)
        if uia.is_rewards_flyout_loaded(opened_hwnd):
            return True
        self._ensure_on_bing_page(opened_hwnd, uia)
        if self.stop_event.is_set():
            return False
        if uia.is_rewards_flyout_loaded(opened_hwnd):
            return True
        self._scroll_page_to_top(opened_hwnd, uia)
        badge_pt = uia.find_bing_rewards_badge_center(opened_hwnd)
        if not badge_pt:
            hdr_b64 = capture_window_png_base64(opened_hwnd)
            if hdr_b64:
                vis_hdr = self._vision_locate(hdr_b64, "find_rewards_badge", server_url)
                if vis_hdr and vis_hdr.get("rewardBadgeVisible"):
                    wrect = get_window_rect(opened_hwnd)
                    if wrect:
                        wx, wy, ww, wh = wrect
                        badge_pt = (
                            wx + int((float(vis_hdr.get("rewardBadgeXNorm", 900)) / 1000.0) * ww),
                            wy + int((float(vis_hdr.get("rewardBadgeYNorm", 115)) / 1000.0) * wh),
                        )
        if not badge_pt:
            return False
        for attempt in range(2):
            if uia.is_rewards_flyout_loaded(opened_hwnd):
                return True
            focus_and_maximize(opened_hwnd)
            click_at(badge_pt[0], badge_pt[1])
            if self._wait_for_flyout_loaded(opened_hwnd, uia, timeout=4.2):
                return True
            if self._sleep(0.55):
                return False
            if uia.is_rewards_flyout_loaded(opened_hwnd):
                return True
            press_key(VK_ESCAPE)
            if self._sleep(0.4):
                return False
            self._scroll_page_to_top(opened_hwnd, uia)
            if attempt == 0:
                badge_pt = uia.find_bing_rewards_badge_center(opened_hwnd) or badge_pt
        return False

    def _interact_with_bonus_card_tab(self, target_hwnd: int, uia: EdgeUIAController, card_title: str):
        if self.stop_event.is_set():
            return
        cur_url = (uia.get_address_bar_url(target_hwnd) or "").lower()
        low_title = (card_title or "").lower()
        root = uia._root(target_hwnd)
        # If this bonus card opened a Bing quiz or poll, click up to 3 quiz/start/answer options cleanly
        if root and ("quiz" in low_title or "poll" in low_title or "quiz" in cur_url or "rnoreward" in cur_url or "ml12" in cur_url):
            c_btn = uia.uia.CreatePropertyCondition(uia.UIA_CONTROL_TYPE_ID, uia.TYPE_BUTTON)
            c_lnk = uia.uia.CreatePropertyCondition(uia.UIA_CONTROL_TYPE_ID, uia.TYPE_HYPERLINK)
            cond = uia.uia.CreateOrCondition(c_btn, c_lnk)
            for _step in range(3):
                if self.stop_event.is_set():
                    break
                clicked_quiz = False
                try:
                    arr = root.FindAll(uia.TREE_SCOPE_DESCENDANTS, cond)
                    for i in range(min(arr.Length, 220)):
                        el = arr.GetElement(i)
                        nm = (el.CurrentName or "").strip().lower()
                        if not nm or len(nm) > 70:
                            continue
                        if any(tok in nm for tok in ("start playing", "start quiz", "begin quiz", "next question", "get started")):
                            c = uia._rect_center(el)
                            if c and c[2] >= 30 and c[3] >= 16:
                                focus_and_maximize(target_hwnd)
                                click_at(c[0], c[1])
                                clicked_quiz = True
                                break
                except Exception:
                    pass
                if not clicked_quiz:
                    break
                if self._sleep(1.3):
                    break
        doc_r = uia.get_document_rect(target_hwnd)
        if doc_r:
            user32.SetCursorPos(doc_r[0] + doc_r[2] // 2, doc_r[1] + doc_r[3] // 2)
            scroll_wheel(-3)
            self._sleep(0.55)
            scroll_wheel(3)

    def _complete_keep_earning_and_final_claim(
        self,
        opened_hwnd: int,
        uia: EdgeUIAController,
        prof_id: int,
        display_name: str,
        server_url: str,
    ) -> dict:
        if self.stop_event.is_set():
            return {"cardsCompleted": 0, "unclaimedClaimed": 0, "availablePoints": None}

        self.log(f"[{display_name}] Final bonus stage: opening Bing Rewards flyout for Keep Earning flashcards & unclaimed Claim...")
        self.voice.speak(
            f"सर, {display_name} की सभी सर्च पूरी हो गई हैं। अब Keep Earning के फ्लैशकार्ड और बचे हुए कॉइन क्लेम कर रहा हूँ।",
            f"All searches done on {display_name}. Now redeeming Keep Earning flashcards and unclaimed coins.",
        )

        cards_done = 0
        tried_titles = set()
        flyout_opened = self._open_bing_rewards_flyout(opened_hwnd, uia, server_url)
        if not flyout_opened:
            return {"cardsCompleted": 0, "unclaimedClaimed": 0, "availablePoints": uia.read_bing_header_coins(opened_hwnd)}

        wrect = get_window_rect(opened_hwnd)

        # Step 1: Claim any immediate top-of-flyout "X unclaimed points -> Claim" before scrolling down
        unclaimed_claimed = 0
        pts_before_fly_claim = uia.read_bing_header_coins(opened_hwnd)
        if not self.stop_event.is_set() and uia.is_rewards_flyout_loaded(opened_hwnd):
            top_btn0 = uia.find_flyout_unclaimed_claim_button(opened_hwnd)
            if top_btn0:
                focus_and_maximize(opened_hwnd)
                click_at(top_btn0[0], top_btn0[1])
                self.log(f"[{display_name}] Clicked flyout unclaimed points 'Claim' button.")
                if not self._sleep(2.1):
                    unclaimed_claimed += 1

        ke_before_info = uia.read_keep_earning_meter(opened_hwnd)
        ke_meter_txt = ke_before_info[2] if ke_before_info else ""
        self._live_ai_checkin(
            stage="keep_earning_flashcard",
            status="verifying",
            profile_name=display_name,
            insight=f"Opened Bing Rewards flyout — scanning Keep Earning flashcards ({ke_meter_txt or 'reading meter'}).",
            coins=pts_before_fly_claim,
            keep_earning_progress=ke_meter_txt,
            verifier="Hybrid UIA + Gemini Vision AI",
            confidence=90,
        )

        if ke_before_info and ke_before_info[1] > 0 and ke_before_info[0] >= ke_before_info[1]:
            self.log(f"[{display_name}] Keep Earning already complete ({ke_before_info[2]}) — skipping cards.")
            self._live_ai_checkin(
                stage="keep_earning_flashcard",
                status="confirmed",
                profile_name=display_name,
                insight=f"Keep Earning meter already full ({ke_before_info[2]}).",
                coins=pts_before_fly_claim,
                keep_earning_progress=ke_before_info[2],
                confidence=98,
            )
        else:
            # Exact video flow: scroll gently to Keep Earning, open quick flashcards (+5/+10), click Show more when needed, return & verify!
            show_more_clicked = 0
            for _ in range(10):
                if self.stop_event.is_set() or self._wait_if_paused():
                    break
                if not uia.is_rewards_flyout_loaded(opened_hwnd):
                    if not self._open_bing_rewards_flyout(opened_hwnd, uia, server_url):
                        break

                cur_ke = uia.read_keep_earning_meter(opened_hwnd)
                if cur_ke:
                    ke_meter_txt = cur_ke[2]
                    if cur_ke[1] > 0 and cur_ke[0] >= cur_ke[1]:
                        self.log(f"[{display_name}] Keep Earning reached {cur_ke[2]}!")
                        break

                # Check current viewport FIRST (returning from a card tab leaves flyout scrolled right at Keep earning!)
                target_card = uia.find_keep_earning_card_uia(opened_hwnd, tried_titles)
                fly_pt = uia.get_rewards_flyout_scroll_point(opened_hwnd)

                # Click "Show more v" just like the video if visible before scrolling past Keep Earning
                if not target_card and show_more_clicked < 2 and uia.is_rewards_flyout_loaded(opened_hwnd):
                    show_more_pt = uia.find_flyout_show_more_button(opened_hwnd)
                    if show_more_pt:
                        focus_and_maximize(opened_hwnd)
                        click_at(show_more_pt[0], show_more_pt[1])
                        show_more_clicked += 1
                        self.log(f"[{display_name}] Clicked 'Show more' inside Keep Earning to reveal remaining flashcards.")
                        self._live_ai_checkin(
                            stage="keep_earning_flashcard",
                            status="verifying",
                            profile_name=display_name,
                            insight="Expanded Keep Earning ('Show more') to reveal more flashcards.",
                            keep_earning_progress=ke_meter_txt,
                            verifier="Local UIA Sensor",
                            confidence=91,
                        )
                        if not self._sleep(0.9):
                            target_card = uia.find_keep_earning_card_uia(opened_hwnd, tried_titles)

                # Gentle stepped scroll INSIDE the confirmed Rewards flyout (stops at footer so we never overshoot!)
                if not target_card and not self.stop_event.is_set():
                    if not uia.is_rewards_flyout_loaded(opened_hwnd):
                        if not self._open_bing_rewards_flyout(opened_hwnd, uia, server_url):
                            break
                        fly_pt = uia.get_rewards_flyout_scroll_point(opened_hwnd)
                    if fly_pt and uia.is_rewards_flyout_loaded(opened_hwnd):
                        for _sc in range(5):
                            if uia.has_reached_flyout_footer(opened_hwnd):
                                break
                            user32.SetCursorPos(fly_pt[0], fly_pt[1])
                            scroll_wheel(-4)
                            if self._sleep(0.45):
                                break
                            if not cur_ke:
                                cur_ke = uia.read_keep_earning_meter(opened_hwnd)
                                if cur_ke:
                                    ke_meter_txt = cur_ke[2]
                            target_card = uia.find_keep_earning_card_uia(opened_hwnd, tried_titles)
                            if target_card:
                                break
                            if show_more_clicked < 2:
                                sm_pt = uia.find_flyout_show_more_button(opened_hwnd)
                                if sm_pt:
                                    focus_and_maximize(opened_hwnd)
                                    click_at(sm_pt[0], sm_pt[1])
                                    show_more_clicked += 1
                                    self.log(f"[{display_name}] Clicked 'Show more' after gentle scroll inside Keep Earning.")
                                    if not self._sleep(0.95):
                                        target_card = uia.find_keep_earning_card_uia(opened_hwnd, tried_titles)
                                        if target_card:
                                            break

                expanded_vis_here = False
                needs_ke_vision = (
                    uia.has_pending_keep_earning_plus_text(opened_hwnd)
                    or not cur_ke
                    or (cur_ke[1] > 0 and cur_ke[0] < cur_ke[1])
                )
                if not target_card and wrect and uia.is_rewards_flyout_loaded(opened_hwnd) and not self.stop_event.is_set() and needs_ke_vision:
                    if not self.stop_event.is_set():
                        fly_b64 = capture_window_png_base64(opened_hwnd)
                        if fly_b64:
                            vis_ke = self._vision_locate(fly_b64, "find_keep_earning", server_url)
                            if vis_ke:
                                if vis_ke.get("keepEarningMeter"):
                                    ke_meter_txt = str(vis_ke["keepEarningMeter"])
                                if vis_ke.get("showMoreVisible") and show_more_clicked < 2:
                                    wx, wy, ww, wh = wrect
                                    sx = wx + int((float(vis_ke.get("showMoreXNorm", 840)) / 1000.0) * ww)
                                    sy = wy + int((float(vis_ke.get("showMoreYNorm", 690)) / 1000.0) * wh)
                                    focus_and_maximize(opened_hwnd)
                                    click_at(sx, sy)
                                    show_more_clicked += 1
                                    expanded_vis_here = True
                                    self._live_ai_checkin(
                                        stage="keep_earning_flashcard",
                                        status="healing",
                                        profile_name=display_name,
                                        insight="Gemini Vision located & clicked 'Show more' inside Keep Earning.",
                                        keep_earning_progress=ke_meter_txt,
                                        verifier="Gemini Vision AI",
                                        confidence=94,
                                    )
                                    if not self._sleep(0.95):
                                        target_card = uia.find_keep_earning_card_uia(opened_hwnd, tried_titles)
                                if not target_card and vis_ke.get("keepEarningVisible"):
                                    title_txt = str(vis_ke.get("keepEarningTitle") or "keep_earning_offer").strip()
                                    key = title_txt.lower()[:48]
                                    if key not in tried_titles and not any(
                                        sw in key for sw in ("order history", "faq", "refer and earn", "membership", "wallpaper", "new year", "discord", "referral", "epl")
                                    ):
                                        wx, wy, ww, wh = wrect
                                        kx = wx + int((float(vis_ke.get("keepEarningXNorm", 870)) / 1000.0) * ww)
                                        ky = wy + int((float(vis_ke.get("keepEarningYNorm", 620)) / 1000.0) * wh)
                                        target_card = (kx, ky, title_txt)

                if not target_card:
                    if expanded_vis_here:
                        continue
                    break

                cx, cy, card_title = target_card
                tried_titles.add(card_title.lower()[:48])
                prev_tabs = uia.count_edge_tabs(opened_hwnd)
                before_hwnds = get_edge_hwnds()
                prev_url = uia.get_address_bar_url(opened_hwnd)

                self.log(f"[{display_name}] Opening Keep Earning flashcard: {card_title}")
                self._live_ai_checkin(
                    stage="keep_earning_flashcard",
                    status="verifying",
                    profile_name=display_name,
                    insight=f"Opening flashcard: {card_title}",
                    keep_earning_progress=ke_meter_txt,
                    active_card=card_title,
                    verifier="Hybrid UIA + Gemini Vision AI",
                    confidence=93,
                )
                focus_and_maximize(opened_hwnd)
                click_at(cx, cy)
                if self._sleep(1.7):
                    break

                # Wait cleanly for opened flashcard tab to load (just like video 00:15 / 00:23 / 00:30), then close & return to flyout tab
                new_hwnds = get_edge_hwnds() - before_hwnds
                active_target_hwnd = sorted(new_hwnds)[-1] if new_hwnds else opened_hwnd
                focus_and_maximize(active_target_hwnd)
                uia.wait_for_load(active_target_hwnd, min_wait=2.2, timeout=18.0, stop_event=self.stop_event)
                self._interact_with_bonus_card_tab(active_target_hwnd, uia, card_title)
                if self._sleep(random.uniform(0.9, 1.4)):
                    break

                self._close_extra_tab_safely(opened_hwnd, uia, before_hwnds, prev_tabs, prev_url)
                cards_done += 1

                # Ensure Rewards flyout is visible without toggling an already-open flyout closed, and verify meter progress!
                if not self._open_bing_rewards_flyout(opened_hwnd, uia, server_url):
                    break
                if self._sleep(0.55):
                    break
                post_ke = uia.read_keep_earning_meter(opened_hwnd)
                if post_ke:
                    ke_meter_txt = post_ke[2]
                self._live_ai_checkin(
                    stage="keep_earning_flashcard",
                    status="confirmed",
                    profile_name=display_name,
                    insight=f"Visited & closed flashcard '{card_title}' (Keep earning: {ke_meter_txt or 'checked'}).",
                    keep_earning_progress=ke_meter_txt,
                    active_card=card_title,
                    verifier="Hybrid UIA + Gemini Vision AI",
                    confidence=95,
                )

        # Scroll cleanly back UP to the top of the Bing Rewards flyout (video 00:38 -> 00:40) & claim any unlocked points
        if not self.stop_event.is_set() and uia.is_rewards_flyout_loaded(opened_hwnd):
            fly_pt = uia.get_rewards_flyout_scroll_point(opened_hwnd)
            if fly_pt:
                user32.SetCursorPos(fly_pt[0], fly_pt[1])
                scroll_wheel(20)
            if not self._sleep(0.75):
                for _c_try in range(2):
                    claim_btn = uia.find_flyout_unclaimed_claim_button(opened_hwnd)
                    if not claim_btn and _c_try == 0 and wrect and uia.has_flyout_unclaimed_points(opened_hwnd):
                        top_b64 = capture_window_png_base64(opened_hwnd)
                        if top_b64:
                            vis_top = self._vision_locate(top_b64, "find_keep_earning", server_url)
                            if vis_top:
                                if pts_before_fly_claim is None and vis_top.get("availablePoints") is not None:
                                    pts_before_fly_claim = int(vis_top["availablePoints"])
                                if vis_top.get("drawerClaimVisible"):
                                    wx, wy, ww, wh = wrect
                                    claim_btn = (
                                        wx + int((float(vis_top.get("drawerClaimXNorm", 925)) / 1000.0) * ww),
                                        wy + int((float(vis_top.get("drawerClaimYNorm", 240)) / 1000.0) * wh),
                                    )
                    if not claim_btn or self.stop_event.is_set():
                        break
                    focus_and_maximize(opened_hwnd)
                    click_at(claim_btn[0], claim_btn[1])
                    self.log(f"[{display_name}] Clicked final flyout unclaimed 'Claim' button at ({claim_btn[0]}, {claim_btn[1]}).")
                    if self._sleep(2.2):
                        break
                    unclaimed_claimed += 1
                    if not uia.has_flyout_unclaimed_points(opened_hwnd):
                        break

        pts_final = uia.read_bing_header_coins(opened_hwnd) or pts_before_fly_claim
        if pts_before_fly_claim is not None and pts_final is not None and pts_final > pts_before_fly_claim:
            unclaimed_claimed = pts_final - pts_before_fly_claim

        final_proof_b64 = capture_window_png_base64(opened_hwnd)
        if final_proof_b64:
            self._save_evidence_frame(
                prof_id,
                display_name,
                f"Final Flashcards & Unclaimed Proof ({ke_meter_txt or 'Verified'})",
                final_proof_b64,
                uia.get_address_bar_url(opened_hwnd),
            )
            # Only call Gemini Vision if UIA could not confirm points or Keep Earning meter (saves Free Tier quota)
            if (pts_final is None or not ke_meter_txt) and server_url and not self.stop_event.is_set():
                vis_final = self._vision_locate(final_proof_b64, "inspect_live", server_url)
                if vis_final:
                    if vis_final.get("availablePoints") is not None:
                        pts_final = int(vis_final["availablePoints"])
                    if vis_final.get("keepEarningMeter"):
                        ke_meter_txt = str(vis_final["keepEarningMeter"])
                    self._live_ai_checkin(
                        stage="final_claim",
                        status="confirmed",
                        profile_name=display_name,
                        insight=vis_final.get("summary") or f"Verified flashcards={cards_done}, unclaimedClaimed={unclaimed_claimed}.",
                        coins=pts_final,
                        search_progress=vis_final.get("searchMeter", ""),
                        keep_earning_progress=ke_meter_txt,
                        verifier="Gemini Vision AI",
                        confidence=97,
                    )
            else:
                self._live_ai_checkin(
                    stage="final_claim",
                    status="confirmed",
                    profile_name=display_name,
                    insight=f"UIA verified flashcards={cards_done}, unclaimedClaimed={unclaimed_claimed}, Keep Earning={ke_meter_txt or 'checked'}.",
                    coins=pts_final,
                    keep_earning_progress=ke_meter_txt,
                    verifier="Local UIA Sensor",
                    confidence=95,
                )

        press_key(VK_ESCAPE)
        self._sleep(0.25)
        self._scroll_page_to_top(opened_hwnd, uia)

        if cards_done > 0 or unclaimed_claimed > 0:
            self.log(
                f"[{display_name}] Keep Earning & final flyout claim finished (cards={cards_done}, extraClaimed={unclaimed_claimed}, keMeter={ke_meter_txt}, finalCoins={pts_final})."
            )
            self._record_audit(
                prof_id,
                display_name,
                "keep_earning_completed",
                f"Completed {cards_done} Keep Earning flashcard(s) (meter={ke_meter_txt or 'checked'}) and claimed final unclaimed rewards (+{unclaimed_claimed} pts, total={pts_final}).",
                uia.get_address_bar_url(opened_hwnd),
            )
            self.voice.speak(
                f"सर, {display_name} के {cards_done} Keep Earning फ्लैशकार्ड और बोनस कॉइन क्लेम हो गए हैं।",
                f"Completed {cards_done} Keep Earning flashcards and final unclaimed bonus on {display_name}.",
            )
        else:
            self.log(f"[{display_name}] No pending Keep Earning flashcards or unclaimed flyout points left.")

        return {
            "cardsCompleted": cards_done,
            "unclaimedClaimed": unclaimed_claimed,
            "availablePoints": pts_final,
            "keepEarningMeter": ke_meter_txt,
        }

    def _run_mission(self, profiles: list, settings: dict, resume_flag: bool = False):
        min_delay = max(4, int(settings.get("minDelaySec", 6)))
        max_delay = max(min_delay + 2, int(settings.get("maxDelaySec", 11)))
        check_rewards = bool(settings.get("checkRewardsDashboard", True))
        auto_claim = bool(settings.get("autoClaimPoints", True))
        click_first = bool(settings.get("clickFirstResult", False))
        server_url = str(settings.get("serverUrl", "") or "").strip().rstrip("/")

        history_list = self._load_history()
        seen_queries = {q.lower() for q in history_list}

        msedge_exe = find_msedge_exe()
        uia = EdgeUIAController()

        if resume_flag:
            self.voice.speak(
                "जी सर, जहाँ मिशन रुका था वहीं से आगे का काम शुरू कर रहा हूँ।",
                "Ji Sir, jahan mission ruka tha wahin se aage ka kaam shuru kar raha hoon.",
            )
        else:
            self.voice.speak(
                "जी सर, सभी चुने हुए प्रोफ़ाइल पर सीधे स्विच करके नए अर्थपूर्ण सर्च शुरू कर रहा हूँ।",
                "Ji Sir, sabhi chune hue profiles par direct switch karke naye meaningful searches shuru kar raha hoon.",
            )

        try:
            for idx, prof in enumerate(profiles):
                if self.stop_requested:
                    break
                if not prof.get("enabled", True):
                    self._update_profile_state(idx, status="skipped")
                    continue

                saved_prof_state = self.state["profiles"][idx] if idx < len(self.state["profiles"]) else {}
                resume_start_idx = int(saved_prof_state.get("completedSearches", 0)) if resume_flag else 0
                if resume_flag and saved_prof_state.get("status") == "completed":
                    self.log(f"[{prof.get('displayName', f'Profile {idx + 1}')}] Already completed in checkpoint — moving to next ID.")
                    continue

                profile_dir = prof.get("profileDir", "Default")
                display_name = prof.get("displayName", f"Profile {idx + 1}")
                email_hint = prof.get("emailHint", "")
                raw_queries = list(prof.get("queries", [])[: int(prof.get("targetSearches", 10))])
                if not resume_flag:
                    random.shuffle(raw_queries)
                queries = [self._ensure_unique_query(q, seen_queries) for q in raw_queries]
                history_list.extend(queries)
                self._save_history(history_list)

                if resume_flag and resume_start_idx >= len(queries):
                    self._update_profile_state(idx, status="completed", completedSearches=len(queries))
                    self._save_checkpoint(completed_all=False)
                    continue

                with self.lock:
                    self.state["activeProfileIndex"] = idx
                    self.state["activeQuery"] = None
                self.active_prof_id = prof["id"]
                self.active_display_name = display_name
                self.skip_current_profile = False
                self.consecutive_slow_loads = 0
                self._update_profile_state(idx, status="running", completedSearches=resume_start_idx)
                self.voice.speak(
                    f"सर, अब प्रोफ़ाइल {display_name} खोल रहा हूँ।"
                    if resume_start_idx == 0
                    else f"सर, प्रोफ़ाइल {display_name} को सर्च {resume_start_idx + 1} से फिर शुरू कर रहा हूँ।",
                    f"Sir, ab profile {display_name} khol raha hoon.",
                )
                self.log(f"[{display_name}] Switching directly to Edge profile '{profile_dir}' ({email_hint}) [start search {resume_start_idx + 1}/{len(queries)}]...")

                opened_hwnd = 0
                try:
                    # Open classic Bing Search directly (avoids rewards.bing.com/dashboard login bounce on synced profiles)
                    start_url = "https://www.bing.com/?FORM=QBLH"
                    before_hwnds = get_edge_hwnds()

                    subprocess.Popen([
                        msedge_exe,
                        f"--profile-directory={profile_dir}",
                        "--new-window",
                        "--force-renderer-accessibility",
                        start_url,
                    ])

                    deadline = time.time() + 14.0
                    while time.time() < deadline:
                        if self.stop_event.is_set():
                            break
                        diff = get_edge_hwnds() - before_hwnds
                        if diff:
                            opened_hwnd = sorted(diff)[-1]
                            break
                        if self._sleep(0.35):
                            break

                    if self.stop_event.is_set():
                        break

                    if not opened_hwnd:
                        raise RuntimeError("Could not detect new Edge window for this profile.")

                    with self.lock:
                        self.active_hwnd = opened_hwnd

                    focus_and_maximize(opened_hwnd)
                    self.log(f"[{display_name}] Edge window ready. Waiting for Bing & Rewards sync...")
                    load_init = self._wait_for_load_and_check_internet(
                        opened_hwnd, uia, target_url=start_url, min_wait=2.4, timeout=22.0
                    )
                    if load_init == "skip":
                        self._update_profile_state(idx, status="skipped", lastNote="Skipped on slow internet")
                        continue
                    if load_init == "aborted" or self.stop_event.is_set():
                        break

                    # Reload Bing once cleanly & wait until reload finishes 100% before starting searches
                    if ensure_edge_foreground(opened_hwnd):
                        press_key(VK_F5)
                        if not self._sleep(0.55):
                            load_re = self._wait_for_load_and_check_internet(
                                opened_hwnd, uia, target_url=start_url, min_wait=1.8, timeout=22.0
                            )
                            if load_re == "skip":
                                self._update_profile_state(idx, status="skipped", lastNote="Skipped on slow internet")
                                continue
                            if load_re == "aborted" or self.stop_event.is_set():
                                break
                    if self._sleep(random.uniform(1.0, 1.5)):
                        break

                    if check_rewards:
                        if uia.detect_signin_prompt(opened_hwnd):
                            if self._sleep(3.5):
                                break
                            uia.wait_for_load(opened_hwnd, min_wait=1.0, timeout=12.0, stop_event=self.stop_event)

                        if self.stop_event.is_set():
                            break

                        if uia.detect_signin_prompt(opened_hwnd):
                            acct_note = f" ({email_hint})" if email_hint else ""
                            blocker_b64 = capture_window_png_base64(opened_hwnd)
                            if blocker_b64:
                                self._save_evidence_frame(
                                    prof["id"],
                                    display_name,
                                    "Sign-In / Verification Screen",
                                    blocker_b64,
                                    uia.get_address_bar_url(opened_hwnd),
                                )
                            action = self.ask_doubt(
                                profile_id=prof["id"],
                                profile_name=display_name,
                                question=(
                                    f"Sir, Edge profile {display_name}{acct_note} needs Microsoft sign-in verification. "
                                    "Please finish signing in inside the Edge window, then click Continue."
                                ),
                                spoken_question=(
                                    f"सर, प्रोफ़ाइल {display_name} पर लॉगिन वेरिफिकेशन बाकी है। कृपया Edge विंडो में पूरा करें और Continue दबाएं।"
                                    if self.voice.language == "hi-IN"
                                    else None
                                ),
                                reason="login_required",
                                options=[
                                    {"action": "continue", "label": "I Signed In, Continue"},
                                    {"action": "skip_profile", "label": "Skip This Profile"},
                                    {"action": "abort", "label": "Abort Mission"},
                                ],
                            )
                            if action == "abort" or self.stop_event.is_set():
                                break
                            if action == "skip_profile":
                                self._update_profile_state(idx, status="skipped")
                                continue
                            self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                            uia.reload_and_wait(opened_hwnd, min_wait=1.8, timeout=22.0, stop_event=self.stop_event)

                        # Read baseline coins + Search with Bing X/Y directly from Bing's Rewards flyout
                        start_snap = self._inspect_bing_rewards_panel(
                            opened_hwnd,
                            uia,
                            prof["id"],
                            display_name,
                            server_url,
                            label="Baseline Search with Bing Proof",
                            fallback_to_pointsbreakdown=False,
                            auto_claim_flyout=auto_claim,
                        )
                        coins_before = start_snap.get("availablePoints")
                        start_pc_earned = start_snap.get("pcEarned")
                        pc_max_target = start_snap.get("pcMax")
                        start_meter = start_snap.get("searchMeter", "")
                        baseline_claimed_delta = int(start_snap.get("claimedDelta") or 0)
                        self._update_profile_state(
                            idx,
                            coinsBefore=coins_before,
                            claimedPoints=(int(saved_prof_state.get("claimedPoints", 0)) if resume_flag else 0) + baseline_claimed_delta,
                            searchMeter=start_meter,
                        )
                        if coins_before is not None or start_meter:
                            pts_lbl = coins_before if coins_before is not None else "?"
                            self.log(
                                f"[{display_name}] Baseline Rewards: {pts_lbl} pts · Search meter {start_meter or 'checking'}"
                            )
                        self._live_ai_checkin(
                            stage="profile_launch",
                            status="confirmed",
                            profile_name=display_name,
                            insight=f"Profile baseline ready ({coins_before or '?'} pts, Search meter: {start_meter or 'checking'}).",
                            coins=coins_before,
                            search_progress=start_meter,
                            verifier="Hybrid UIA + Gemini Vision AI",
                            confidence=94,
                        )
                        self._ensure_on_bing_page(opened_hwnd, uia)
                    else:
                        coins_before = None
                        start_pc_earned = None
                        pc_max_target = None
                        baseline_claimed_delta = 0

                    # If Rewards check shows this ID already completed today (e.g. 30/30), still claim Keep Earning / unclaimed points then skip searches
                    if (
                        check_rewards
                        and start_pc_earned is not None
                        and pc_max_target is not None
                        and pc_max_target > 0
                        and start_pc_earned >= pc_max_target
                    ):
                        ke_claimed_extra = baseline_claimed_delta
                        coins_end_skip = coins_before
                        if auto_claim and not self.stop_event.is_set():
                            ke_skip_res = self._complete_keep_earning_and_final_claim(
                                opened_hwnd,
                                uia,
                                prof["id"],
                                display_name,
                                server_url,
                            )
                            if ke_skip_res.get("unclaimedClaimed"):
                                ke_claimed_extra += int(ke_skip_res["unclaimedClaimed"])
                            if ke_skip_res.get("availablePoints") is not None:
                                coins_end_skip = ke_skip_res["availablePoints"]
                        done_note = f"Already completed today ({start_pc_earned}/{pc_max_target}) · skipped repeated searches"
                        self.log(f"[{display_name}] {done_note}")
                        self._update_profile_state(
                            idx,
                            status="completed",
                            completedSearches=len(queries),
                            coinsBefore=coins_before,
                            coinsAfter=coins_end_skip,
                            claimedPoints=(int(saved_prof_state.get("claimedPoints", 0)) if resume_flag else 0) + ke_claimed_extra,
                            searchMeter=start_meter,
                            coinsVerified=True,
                            lastNote=done_note,
                        )
                        self._save_checkpoint(completed_all=False)
                        self._record_audit(
                            prof["id"],
                            display_name,
                            "already_completed_skipped",
                            done_note,
                            uia.get_address_bar_url(opened_hwnd) or "https://www.bing.com/?FORM=QBLH",
                        )
                        self.voice.speak(
                            f"सर, प्रोफ़ाइल {display_name} आज पहले से पूरा है ({start_pc_earned}/{pc_max_target})। अगले प्रोफ़ाइल पर जा रहा हूँ।",
                            f"Profile {display_name} already completed today ({start_pc_earned}/{pc_max_target}), skipping to next ID.",
                        )
                        continue

                    search_box_count = 0
                    url_fallback_count = 0
                    ai_mode_count = 0
                    claimed_points_total = (int(saved_prof_state.get("claimedPoints", 0)) if resume_flag else 0) + baseline_claimed_delta
                    claimed_after_warmup = False
                    warmup_claim_trigger_idx = 1 if len(queries) >= 2 else 0
                    coin_baseline_loop = uia.read_bing_header_coins(opened_hwnd) or coins_before
                    coins_after_loop = coin_baseline_loop
                    stagnant_searches = 0
                    last_flyout_check_q = -99
                    last_observed_pc_earned = start_pc_earned
                    stagnant_panel_checks = 0
                    early_completed_via_meter = False

                    for q_idx in range(resume_start_idx, len(queries)):
                        query = queries[q_idx]
                        if self.stop_event.is_set():
                            break
                        if self._wait_if_paused():
                            break
                        opened_hwnd = self._ensure_profile_edge_window(
                            opened_hwnd, uia, profile_dir, display_name, msedge_exe
                        )
                        if not opened_hwnd or self.stop_event.is_set():
                            break

                        # Guarantee current Bing page finished loading BEFORE typing the next search (wait if slow, pause & tell user if stuck)
                        load_pre = self._wait_for_load_and_check_internet(
                            opened_hwnd, uia, target_url="https://www.bing.com/?FORM=QBLH", min_wait=0.6, timeout=22.0
                        )
                        if load_pre == "skip" or self.skip_current_profile:
                            self._update_profile_state(idx, status="skipped", lastNote="Skipped on slow internet")
                            break
                        if load_pre == "aborted" or self._wait_if_paused() or self.stop_event.is_set():
                            break

                        with self.lock:
                            self.state["activeQuery"] = query
                        self.log(f"[{display_name}] Search {q_idx + 1}/{len(queries)}: {query}")

                        # Strictly guarantee classic www.bing.com BEFORE clicking anywhere (never AI Mode, never external site!)
                        cur_url = uia.get_address_bar_url(opened_hwnd)
                        if cur_url and uia.is_ai_mode_url(cur_url):
                            ai_mode_count += 1
                            self._record_audit(
                                prof["id"],
                                display_name,
                                "ai_mode_blocked",
                                "Edge entered Bing AI Mode / Copilot; restoring classic Bing Search.",
                                cur_url,
                            )
                            self.log(f"[{display_name}] AI Mode detected; returning to classic Bing Search...")
                            self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                        else:
                            self._ensure_on_bing_page(opened_hwnd, uia)

                        if self.stop_event.is_set():
                            break

                        if uia.detect_captcha(opened_hwnd):
                            self._record_audit(prof["id"], display_name, "captcha_detected", "Captcha verification prompt shown.")
                            action = self.ask_doubt(
                                profile_id=prof["id"],
                                profile_name=display_name,
                                question=(
                                    f"Sir, Bing asked for human verification on profile {display_name}. "
                                    "Please solve it inside Edge and tell me to continue."
                                ),
                                spoken_question=(
                                    f"सर, प्रोफ़ाइल {display_name} पर Bing ने कैप्चा पूछा है। कृपया उसे हल करें और Continue दबाएं।"
                                    if self.voice.language == "hi-IN"
                                    else None
                                ),
                                reason="captcha",
                                options=[
                                    {"action": "continue", "label": "Solved, Continue"},
                                    {"action": "skip_profile", "label": "Skip Profile"},
                                    {"action": "abort", "label": "Abort Mission"},
                                ],
                            )
                            if action == "abort" or self.stop_event.is_set():
                                break
                            if action == "skip_profile":
                                self._update_profile_state(idx, status="skipped", lastNote="Skipped at captcha prompt")
                                break

                        # Scroll back to top of Bing so #sb_form_q is always in its fixed header position
                        self._scroll_page_to_top(opened_hwnd, uia)
                        if self.stop_event.is_set():
                            break

                        prev_url = uia.get_address_bar_url(opened_hwnd)
                        used_url_fallback = False
                        box_focused = False

                        for attempt in range(2):
                            box_center = uia.find_bing_search_box_center(opened_hwnd)
                            if not box_center:
                                break
                            click_at(box_center[0], box_center[1])
                            if self._sleep(0.32):
                                break
                            # Guard against accidentally clicking an organic link off bing.com
                            post_click_url = uia.get_address_bar_url(opened_hwnd)
                            if post_click_url and not uia.is_bing_search_or_home_url(post_click_url):
                                self.log(f"[{display_name}] Click left Bing ({post_click_url[:60]}); restoring Bing...")
                                self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                                continue
                            fname, fid, ftype = uia.get_focused_info()
                            hit_address = ("address" in fname or "search bar" in fname)
                            hit_ai = any(t in fname or t in fid for t in ("copilot", "ai mode", "ask", "chat"))
                            is_real_input = (
                                ftype in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX)
                                or fid == "sb_form_q"
                                or "enter your search" in fname
                                or "search the web" in fname
                            )
                            if hit_address or hit_ai or not is_real_input:
                                press_key(VK_ESCAPE)
                                if self._sleep(0.18):
                                    break
                                if hit_ai:
                                    ai_mode_count += 1
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "ai_mode_blocked",
                                        f"Click landed on AI/Copilot widget ({fname or fid}); retrying #sb_form_q.",
                                        prev_url,
                                    )
                                elif hit_address:
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "search_box_missed",
                                        "Click hit Edge address bar instead of #sb_form_q; adjusting into webpage viewport.",
                                        prev_url,
                                    )
                                continue
                            box_focused = True
                            break

                        if not box_focused and not self.stop_event.is_set():
                            eye_b64 = capture_window_png_base64(opened_hwnd)
                            if eye_b64:
                                vis_box = self._vision_locate(eye_b64, "find_search_box", server_url)
                                if vis_box:
                                    page_type = vis_box.get("pageType")
                                    if page_type == "ai_mode":
                                        ai_mode_count += 1
                                        self._record_audit(
                                            prof["id"],
                                            display_name,
                                            "ai_mode_blocked",
                                            "Inspector Eyes spotted AI Mode / Copilot page; returning to classic Bing Search.",
                                            prev_url,
                                        )
                                        self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                                        bx_retry = uia.find_bing_search_box_center(opened_hwnd)
                                        if bx_retry:
                                            click_at(bx_retry[0], bx_retry[1])
                                            if not self._sleep(0.32):
                                                fname, fid, ftype = uia.get_focused_info()
                                                if "address" not in fname and "copilot" not in fname and (
                                                    ftype in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX) or fid == "sb_form_q"
                                                ):
                                                    box_focused = True
                                    elif page_type not in ("bing_home", "bing_serp"):
                                        self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                                        bx_retry = uia.find_bing_search_box_center(opened_hwnd)
                                        if bx_retry:
                                            click_at(bx_retry[0], bx_retry[1])
                                            if not self._sleep(0.32):
                                                fname, fid, ftype = uia.get_focused_info()
                                                if "address" not in fname and "copilot" not in fname and (
                                                    ftype in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX) or fid == "sb_form_q"
                                                ):
                                                    box_focused = True
                                    elif vis_box.get("searchBoxVisible"):
                                        wrect = get_window_rect(opened_hwnd)
                                        if wrect:
                                            wx, wy, ww, wh = wrect
                                            xn = max(20, min(960, float(vis_box.get("searchBoxXNorm", 350))))
                                            yn = max(40, min(420, float(vis_box.get("searchBoxYNorm", 250))))
                                            vx = wx + int((xn / 1000.0) * ww)
                                            vy = wy + int((yn / 1000.0) * wh)
                                            click_at(vx, vy)
                                            if not self._sleep(0.32):
                                                fname, fid, ftype = uia.get_focused_info()
                                                hit_addr = ("address" in fname or "search bar" in fname)
                                                hit_ai = any(t in fname or t in fid for t in ("copilot", "ai mode", "ask", "chat"))
                                                is_real_input = (
                                                    ftype in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX)
                                                    or fid == "sb_form_q"
                                                    or "enter your search" in fname
                                                    or "search the web" in fname
                                                )
                                                if not hit_addr and not hit_ai and is_real_input:
                                                    box_focused = True
                                                    self.log(f"[{display_name}] Inspector Eyes located classic Bing search box visually!")
                                                    self._record_audit(
                                                        prof["id"],
                                                        display_name,
                                                        "vision_search_box_located",
                                                        "Inspector Eyes visually located & focused classic Bing search box.",
                                                        prev_url,
                                                    )
                                                else:
                                                    press_key(VK_ESCAPE)

                        if self.stop_event.is_set():
                            break

                        if box_focused:
                            if check_rewards and self.last_search_submit_ts > 0:
                                min_spacing = max(6.4, float(min_delay))
                                since_last = time.time() - self.last_search_submit_ts
                                if since_last < min_spacing:
                                    if self._sleep(min_spacing - since_last):
                                        break
                            # Re-verify Edge exists & owns foreground RIGHT BEFORE typing (prevents Pause/Resume typing into Google Chrome!)
                            opened_hwnd = self._ensure_profile_edge_window(
                                opened_hwnd, uia, profile_dir, display_name, msedge_exe
                            )
                            had_fg = ensure_edge_foreground(opened_hwnd)
                            if not had_fg:
                                box_focused = False
                            else:
                                fname, fid, ftype = uia.get_focused_info()
                                still_sb = (
                                    "address" not in fname
                                    and not any(t in fname or t in fid for t in ("copilot", "ai mode", "ask", "chat"))
                                    and (
                                        fid == "sb_form_q"
                                        or ftype in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX)
                                        or "enter your search" in fname
                                        or "search the web" in fname
                                    )
                                )
                                if not still_sb:
                                    bx_re = uia.find_bing_search_box_center(opened_hwnd)
                                    if bx_re:
                                        click_at(bx_re[0], bx_re[1])
                                        if self._sleep(0.28):
                                            break
                                        fname2, fid2, ftype2 = uia.get_focused_info()
                                        still_sb = (
                                            "address" not in fname2
                                            and not any(t in fname2 or t in fid2 for t in ("copilot", "ai mode", "ask", "chat"))
                                            and (fid2 == "sb_form_q" or ftype2 in (uia.TYPE_EDIT, uia.TYPE_COMBOBOX))
                                        )
                                    box_focused = still_sb

                        if box_focused:
                            if not ensure_edge_foreground(opened_hwnd):
                                box_focused = False
                            else:
                                press_combo(VK_CONTROL, ord("A"))
                                if self._sleep(0.08):
                                    break
                                if not ensure_edge_foreground(opened_hwnd):
                                    break
                                press_key(VK_BACK)
                                if self._sleep(0.12):
                                    break
                                if not type_text_human(
                                    query,
                                    min_ms=32,
                                    max_ms=95,
                                    stop_event=self.stop_event,
                                    pause_event=self.pause_event,
                                    target_hwnd=opened_hwnd,
                                ):
                                    if self.stop_event.is_set():
                                        break
                                    continue
                                if self._sleep(random.uniform(0.25, 0.55)):
                                    break
                                if not ensure_edge_foreground(opened_hwnd):
                                    continue
                                press_key(VK_RETURN)
                                self.last_search_submit_ts = time.time()
                                if self._sleep(0.55):
                                    break
                                search_url_expected = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(query) + "&FORM=QBLH"
                                load_post = self._wait_for_load_and_check_internet(
                                    opened_hwnd, uia, target_url=search_url_expected, min_wait=2.4, timeout=24.0
                                )
                                if load_post == "skip" or self.skip_current_profile:
                                    self._update_profile_state(idx, status="skipped", lastNote="Skipped on slow internet")
                                    break
                                if load_post == "aborted" or self.stop_event.is_set():
                                    break
                                if self._sleep(0.75):
                                    break

                            after_url = uia.get_address_bar_url(opened_hwnd)
                            if after_url and uia.is_ai_mode_url(after_url):
                                ai_mode_count += 1
                                used_url_fallback = True
                                self._record_audit(
                                    prof["id"],
                                    display_name,
                                    "ai_mode_blocked",
                                    "Search navigated to AI Mode; forcing classic Bing SERP.",
                                    after_url,
                                )
                                self.log(f"[{display_name}] Search entered AI Mode; switching back to classic Bing All results...")
                                search_url = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(query) + "&FORM=QBLH"
                                self._navigate_address_bar(opened_hwnd, uia, search_url)
                            elif after_url and not uia.is_bing_search_or_home_url(after_url):
                                used_url_fallback = True
                                search_url = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(query) + "&FORM=QBLH"
                                self._navigate_address_bar(opened_hwnd, uia, search_url)
                            elif after_url and after_url == prev_url and not self.stop_event.is_set():
                                self._record_audit(
                                    prof["id"],
                                    display_name,
                                    "search_box_missed",
                                    "Search box submit did not change URL; loading classic Bing search fallback.",
                                    after_url,
                                )
                                used_url_fallback = True
                                search_url = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(query) + "&FORM=QBLH"
                                self._navigate_address_bar(opened_hwnd, uia, search_url)
                            else:
                                search_box_count += 1
                        else:
                            used_url_fallback = True
                            self._record_audit(
                                prof["id"],
                                display_name,
                                "url_bar_fallback",
                                "Could not safely focus Bing search box; used classic Bing search URL.",
                                prev_url,
                            )
                            search_url = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(query) + "&FORM=QBLH"
                            self._navigate_address_bar(opened_hwnd, uia, search_url)

                        if self.skip_current_profile:
                            self._update_profile_state(idx, status="skipped", lastNote="Skipped on slow internet")
                            break

                        if q_idx == len(queries) - 1 and not self.stop_event.is_set():
                            serp_b64 = capture_window_png_base64(opened_hwnd)
                            if serp_b64:
                                self._save_evidence_frame(
                                    prof["id"],
                                    display_name,
                                    f"Search {q_idx + 1}/{len(queries)} Proof",
                                    serp_b64,
                                    uia.get_address_bar_url(opened_hwnd),
                                )

                        if used_url_fallback:
                            url_fallback_count += 1

                        self._update_profile_state(
                            idx,
                            searchBoxCount=search_box_count,
                            urlFallbackCount=url_fallback_count,
                            aiModeCount=ai_mode_count,
                        )

                        if self.stop_event.is_set():
                            break

                        # Clean settle pause so Bing credits the search
                        if self._sleep(random.uniform(1.1, 1.7)):
                            break

                        # Brief optional micro-scroll on half of searches
                        focus_and_maximize(opened_hwnd)
                        if not self.stop_event.is_set() and random.random() < 0.4:
                            scroll_wheel(-random.randint(2, 3))
                            if self._sleep(0.35):
                                break

                        if self.stop_event.is_set():
                            break

                        # Only open external websites if user explicitly enabled clickFirstResult, and ALWAYS return safely to Bing
                        if click_first and random.random() < 0.22:
                            link_pt = uia.find_result_link_center(opened_hwnd)
                            if link_pt:
                                click_at(link_pt[0], link_pt[1])
                                uia.wait_for_load(opened_hwnd, min_wait=1.5, timeout=9.0, stop_event=self.stop_event)
                                if self._sleep(random.uniform(1.0, 1.6)):
                                    break
                                focus_and_maximize(opened_hwnd)
                                press_combo(VK_MENU, VK_LEFT)
                                uia.wait_for_load(opened_hwnd, min_wait=1.0, timeout=7.0, stop_event=self.stop_event)
                                self._ensure_on_bing_page(opened_hwnd, uia, query_hint=query)

                        if self.stop_event.is_set():
                            break

                        self._update_profile_state(idx, completedSearches=q_idx + 1)
                        self._save_checkpoint(completed_all=False)

                        # After first 1-2 Bing searches, open rewards.bing.com/dashboard -> Ready to claim -> Claim points (just like user video)
                        if (
                            auto_claim
                            and not claimed_after_warmup
                            and not self.stop_event.is_set()
                            and q_idx >= warmup_claim_trigger_idx
                        ):
                            claimed_after_warmup = True
                            claim_res = self._claim_pending_rewards_flow(
                                opened_hwnd,
                                uia,
                                prof["id"],
                                display_name,
                                server_url,
                            )
                            if claim_res.get("claimedDelta"):
                                claimed_points_total += int(claim_res["claimedDelta"])
                                self._update_profile_state(idx, claimedPoints=claimed_points_total)
                            if claim_res.get("availablePoints") is not None:
                                coins_after_loop = claim_res["availablePoints"]
                                coin_baseline_loop = claim_res["availablePoints"]
                                stagnant_searches = 0

                        # Smart coin-watch: whenever coins stop rising for 2 searches at ANY point, check WHY (30/30 complete, sign-out, or cooldown)!
                        if check_rewards and not self.stop_event.is_set():
                            live_hdr_coins = uia.read_bing_header_coins(opened_hwnd)
                            if coin_baseline_loop is None and live_hdr_coins is not None:
                                coin_baseline_loop = live_hdr_coins
                                coins_after_loop = live_hdr_coins
                                stagnant_searches = 0
                            elif live_hdr_coins is not None and coin_baseline_loop is not None:
                                if live_hdr_coins > coin_baseline_loop:
                                    coin_baseline_loop = live_hdr_coins
                                    coins_after_loop = live_hdr_coins
                                    stagnant_searches = 0
                                    stagnant_panel_checks = 0
                                    self.log(f"[{display_name}] Rewards coin increased to {live_hdr_coins} pts.")
                                    if (q_idx + 1) % 3 == 0:
                                        self._live_ai_checkin(
                                            stage="search_loop",
                                            status="confirmed",
                                            profile_name=display_name,
                                            insight=f"Live coins rising cleanly (+coins -> {live_hdr_coins} pts on Search {q_idx + 1}/{len(queries)}).",
                                            coins=live_hdr_coins,
                                            search_progress=f"Search {q_idx + 1}/{len(queries)}",
                                            verifier="Local UIA Sensor",
                                            confidence=96,
                                        )
                                else:
                                    stagnant_searches += 1
                            else:
                                stagnant_searches += 1

                            searches_run_here = (q_idx - resume_start_idx) + 1
                            if (
                                stagnant_searches >= 2
                                and (q_idx - last_flyout_check_q) >= 2
                            ):
                                last_flyout_check_q = q_idx
                                self._live_ai_checkin(
                                    stage="mid_run_audit",
                                    status="verifying",
                                    profile_name=display_name,
                                    insight=f"Coins paused for {stagnant_searches} searches — AI Check-In verifying sign-in, 30/30 meter & cooldown...",
                                    coins=live_hdr_coins or coins_after_loop,
                                    verifier="Hybrid UIA + Gemini Vision AI",
                                    confidence=88,
                                )
                                if uia.detect_bing_signed_out(opened_hwnd):
                                    self.log(f"[{display_name}] Bing switched to Sign-In while searching — coins cannot credit while signed out.")
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "login_required",
                                        "Bing top bar switched to Sign in mid-run, stopping coins from crediting.",
                                        uia.get_address_bar_url(opened_hwnd),
                                    )
                                    action = self.ask_doubt(
                                        profile_id=prof["id"],
                                        profile_name=display_name,
                                        question=(
                                            f"Sir, coins stopped increasing on {display_name} because Bing signed out. "
                                            "Sign in inside Edge and click Continue, or skip to next ID."
                                        ),
                                        spoken_question=(
                                            f"सर, {display_name} पर कॉइन इसलिए नहीं बढ़ रहे क्योंकि Bing लॉगआउट हो गया है। साइन इन करके Continue दबाएं या प्रोफ़ाइल स्किप करें।"
                                            if self.voice.language == "hi-IN"
                                            else None
                                        ),
                                        reason="login_required",
                                        options=[
                                            {"action": "continue", "label": "I Signed In, Continue"},
                                            {"action": "skip_profile", "label": "Skip Profile"},
                                            {"action": "abort", "label": "Abort Mission"},
                                        ],
                                    )
                                    if action == "abort" or self.stop_event.is_set():
                                        break
                                    if action == "skip_profile":
                                        self._update_profile_state(idx, status="skipped", lastNote="Signed out mid-run")
                                        break
                                    stagnant_searches = 0
                                    self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                                    continue

                                self.log(
                                    f"[{display_name}] Coins unchanged after {stagnant_searches} searches — checking 'Search with Bing' meter to see why (complete or cooldown)..."
                                )
                                fly_res = self._inspect_bing_rewards_panel(
                                    opened_hwnd,
                                    uia,
                                    prof["id"],
                                    display_name,
                                    server_url,
                                    label=f"Coin Stagnant Check (Search {q_idx + 1})",
                                    fallback_to_pointsbreakdown=True,
                                    query_hint=query,
                                    auto_claim_flyout=auto_claim,
                                )
                                f_earned = fly_res.get("pcEarned")
                                f_max = fly_res.get("pcMax") or pc_max_target
                                f_pts = fly_res.get("availablePoints") or live_hdr_coins or coins_after_loop
                                if fly_res.get("claimedDelta"):
                                    claimed_points_total += int(fly_res["claimedDelta"])
                                    self._update_profile_state(idx, claimedPoints=claimed_points_total)
                                if f_pts is not None:
                                    coins_after_loop = f_pts
                                if f_earned is not None and f_max is not None and f_max > 0 and f_earned >= f_max:
                                    early_note = f"Already complete ({f_earned}/{f_max}) detected after {searches_run_here} searches · moved to next ID"
                                    self.log(f"[{display_name}] {early_note}")
                                    if auto_claim and not self.stop_event.is_set():
                                        ke_res = self._complete_keep_earning_and_final_claim(
                                            opened_hwnd,
                                            uia,
                                            prof["id"],
                                            display_name,
                                            server_url,
                                        )
                                        if ke_res.get("unclaimedClaimed"):
                                            claimed_points_total += int(ke_res["unclaimedClaimed"])
                                        if ke_res.get("availablePoints") is not None:
                                            f_pts = ke_res["availablePoints"]
                                    self._update_profile_state(
                                        idx,
                                        status="completed",
                                        completedSearches=len(queries),
                                        coinsBefore=coins_before,
                                        coinsAfter=f_pts,
                                        claimedPoints=claimed_points_total,
                                        searchMeter=f"{f_earned}/{f_max}",
                                        coinsVerified=True,
                                        searchBoxCount=search_box_count,
                                        urlFallbackCount=url_fallback_count,
                                        aiModeCount=ai_mode_count,
                                        lastNote=early_note,
                                    )
                                    self._save_checkpoint(completed_all=False)
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "already_completed_skipped",
                                        early_note,
                                        uia.get_address_bar_url(opened_hwnd),
                                    )
                                    self.voice.speak(
                                        f"सर, प्रोफ़ाइल {display_name} का Search with Bing पूरा हो चुका है ({f_earned}/{f_max})। अगले प्रोफ़ाइल पर जा रहा हूँ।",
                                        f"Profile {display_name} Search with Bing complete ({f_earned}/{f_max}), switching to next ID.",
                                    )
                                    early_completed_via_meter = True
                                    break
                                else:
                                    # Check whether Search with Bing meter itself progressed or froze (cooldown/cap)
                                    pts_advanced = (f_pts is not None and coin_baseline_loop is not None and f_pts > coin_baseline_loop)
                                    meter_advanced = (
                                        f_earned is not None
                                        and (last_observed_pc_earned is None or f_earned > last_observed_pc_earned)
                                    )
                                    if pts_advanced or meter_advanced:
                                        if f_pts is not None:
                                            coin_baseline_loop = f_pts
                                        if f_earned is not None:
                                            last_observed_pc_earned = f_earned
                                        stagnant_searches = 0
                                        stagnant_panel_checks = 0
                                        self.log(
                                            f"[{display_name}] Rewards still active (meter={f_earned}/{f_max or '?'}, coins={f_pts}) — continuing searches."
                                        )
                                    else:
                                        stagnant_panel_checks += 1
                                        stagnant_searches = 0
                                        meter_txt = f"{f_earned}/{f_max}" if f_earned is not None else "unknown"
                                        self.log(
                                            f"[{display_name}] Why coins didn't rise: meter stuck at {meter_txt} (check {stagnant_panel_checks}/2 — possible Bing cooldown)."
                                        )
                                        if stagnant_panel_checks >= 2:
                                            cd_note = f"Rewards cooldown / stagnant at {meter_txt} after {searches_run_here} searches — stopped wasting searches"
                                            self.log(f"[{display_name}] {cd_note}")
                                            if auto_claim and not self.stop_event.is_set():
                                                ke_cd = self._complete_keep_earning_and_final_claim(
                                                    opened_hwnd,
                                                    uia,
                                                    prof["id"],
                                                    display_name,
                                                    server_url,
                                                )
                                                if ke_cd.get("unclaimedClaimed"):
                                                    claimed_points_total += int(ke_cd["unclaimedClaimed"])
                                                if ke_cd.get("availablePoints") is not None:
                                                    f_pts = ke_cd["availablePoints"]
                                            self._update_profile_state(
                                                idx,
                                                status="completed",
                                                coinsBefore=coins_before,
                                                coinsAfter=f_pts,
                                                claimedPoints=claimed_points_total,
                                                searchMeter=fly_res.get("searchMeter", "") or meter_txt,
                                                coinsVerified=False,
                                                searchBoxCount=search_box_count,
                                                urlFallbackCount=url_fallback_count,
                                                aiModeCount=ai_mode_count,
                                                lastNote=cd_note,
                                            )
                                            self._save_checkpoint(completed_all=False)
                                            self._record_audit(
                                                prof["id"],
                                                display_name,
                                                "rewards_cooldown_detected",
                                                cd_note,
                                                uia.get_address_bar_url(opened_hwnd),
                                            )
                                            self.voice.speak(
                                                f"सर, प्रोफ़ाइल {display_name} पर अभी Bing Rewards कूलडाउन है ({meter_txt}), कॉइन नहीं बढ़ रहे। अगले प्रोफ़ाइल पर जा रहा हूँ।",
                                                f"Profile {display_name} hit Rewards cooldown at {meter_txt}, switching to next ID.",
                                            )
                                            early_completed_via_meter = True
                                            break
                                    self._ensure_on_bing_page(opened_hwnd, uia, query_hint=query)

                        gap_sec = self._human_irregular_delay(min_delay, max_delay)
                        self.log(f"[{display_name}] Search saved & page loaded. Next search in {gap_sec}s")
                        if self._sleep(gap_sec):
                            break

                    if not self.stop_event.is_set() and not early_completed_via_meter and self.state["profiles"][idx]["status"] == "running":
                        coins_after = coins_after_loop
                        search_meter = ""
                        coins_verified = None

                        if check_rewards:
                            self.log(f"[{display_name}] Final pre-close check: verifying Bing Rewards coins & 'Search with Bing' meter...")
                            end_snap = self._inspect_bing_rewards_panel(
                                opened_hwnd,
                                uia,
                                prof["id"],
                                display_name,
                                server_url,
                                label="Final Search with Bing & Rewards Proof",
                                fallback_to_pointsbreakdown=True,
                                query_hint=queries[-1] if queries else "",
                                keep_flyout_open=auto_claim,
                            )
                            coins_after = end_snap.get("availablePoints") or coins_after
                            end_pc_earned = end_snap.get("pcEarned")
                            end_pc_max = end_snap.get("pcMax") or pc_max_target
                            search_meter = end_snap.get("searchMeter", "")

                            if end_pc_earned is not None or coins_after is not None:
                                self._record_audit(
                                    prof["id"],
                                    display_name,
                                    "vision_eye_read",
                                    f"Pre-close coin check: coins={coins_after}, meter={search_meter or 'checked'}.",
                                    uia.get_address_bar_url(opened_hwnd),
                                )

                            # If coins/meter are not yet complete (e.g. 9/30 or 21/30), complete remaining searches BEFORE closing!
                            makeup_rounds = 0
                            while (
                                end_pc_earned is not None
                                and end_pc_max is not None
                                and end_pc_max > 0
                                and end_pc_earned < end_pc_max
                                and makeup_rounds < 2
                                and not self.stop_event.is_set()
                            ):
                                makeup_rounds += 1
                                missing_pts = max(3, end_pc_max - end_pc_earned)
                                needed_cnt = max(2, min(8, (missing_pts + 2) // 3))
                                self.log(
                                    f"[{display_name}] Coins incomplete ({end_pc_earned}/{end_pc_max}) before close — running {needed_cnt} make-up searches (7.5s cooldown)..."
                                )
                                if makeup_rounds == 1:
                                    self.voice.speak(
                                        f"सर, प्रोफ़ाइल {display_name} के कॉइन अभी {end_pc_earned}/{end_pc_max} पर हैं। बंद करने से पहले पूरे कर रहा हूँ।",
                                        f"Profile {display_name} coins at {end_pc_earned}/{end_pc_max}, completing remaining searches before closing.",
                                    )
                                self._navigate_address_bar(opened_hwnd, uia, "https://www.bing.com/?FORM=QBLH")
                                prev_makeup_earned = end_pc_earned
                                for m_i in range(needed_cnt):
                                    if self.stop_event.is_set():
                                        break
                                    if self._wait_if_paused():
                                        break
                                    self._scroll_page_to_top(opened_hwnd, uia)
                                    if self.last_search_submit_ts > 0:
                                        since_last_mu = time.time() - self.last_search_submit_ts
                                        if since_last_mu < 7.2:
                                            if self._sleep(7.2 - since_last_mu):
                                                break
                                    makeup_q = self._ensure_unique_query(
                                        f"latest science discovery facts {random.randint(100, 999)}",
                                        seen_queries,
                                    )
                                    history_list.append(makeup_q)
                                    self._save_history(history_list)
                                    opened_hwnd = self._ensure_profile_edge_window(
                                        opened_hwnd, uia, profile_dir, display_name, msedge_exe
                                    )
                                    if ensure_edge_foreground(opened_hwnd):
                                        bx = uia.find_bing_search_box_center(opened_hwnd)
                                        if bx:
                                            click_at(bx[0], bx[1])
                                            if self._sleep(0.28):
                                                break
                                            if ensure_edge_foreground(opened_hwnd):
                                                press_combo(VK_CONTROL, ord("A"))
                                                press_key(VK_BACK)
                                                if type_text_human(
                                                    makeup_q,
                                                    min_ms=32,
                                                    max_ms=85,
                                                    stop_event=self.stop_event,
                                                    pause_event=self.pause_event,
                                                    target_hwnd=opened_hwnd,
                                                ) and ensure_edge_foreground(opened_hwnd):
                                                    press_key(VK_RETURN)
                                                    self.last_search_submit_ts = time.time()
                                                    mu_url = "https://www.bing.com/search?q=" + urllib.parse.quote_plus(makeup_q) + "&FORM=QBLH"
                                                    load_mu = self._wait_for_load_and_check_internet(
                                                        opened_hwnd, uia, target_url=mu_url, min_wait=2.2, timeout=22.0
                                                    )
                                                    if load_mu in ("skip", "aborted") or self.skip_current_profile:
                                                        break
                                                    search_box_count += 1
                                    if self._sleep(random.uniform(7.5, 9.4)):
                                        break

                                if not self.stop_event.is_set():
                                    re_snap = self._inspect_bing_rewards_panel(
                                        opened_hwnd,
                                        uia,
                                        prof["id"],
                                        display_name,
                                        server_url,
                                        label=f"Pre-Close Verification Proof #{makeup_rounds}",
                                        fallback_to_pointsbreakdown=True,
                                        query_hint=queries[-1] if queries else "",
                                        keep_flyout_open=auto_claim,
                                    )
                                    coins_after = re_snap.get("availablePoints") or coins_after
                                    if re_snap.get("pcEarned") is not None:
                                        end_pc_earned = re_snap.get("pcEarned")
                                        end_pc_max = re_snap.get("pcMax") or end_pc_max
                                        search_meter = re_snap.get("searchMeter") or search_meter
                                    if end_pc_earned is not None and end_pc_earned <= prev_makeup_earned:
                                        self._record_audit(
                                            prof["id"],
                                            display_name,
                                            "rewards_cooldown_detected",
                                            f"Search meter stayed at {end_pc_earned}/{end_pc_max} after {needed_cnt} make-up searches (Microsoft Rewards cooldown or daily cap).",
                                            uia.get_address_bar_url(opened_hwnd),
                                        )
                                        break

                            if end_pc_earned is not None and end_pc_max is not None and end_pc_max > 0:
                                coins_verified = (end_pc_earned >= end_pc_max)
                                if not coins_verified:
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "coins_incomplete",
                                        f"Profile closed at {end_pc_earned}/{end_pc_max} Search with Bing coins (not 100% full yet).",
                                        uia.get_address_bar_url(opened_hwnd),
                                    )
                            elif coins_before is not None and coins_after is not None:
                                coins_verified = coins_after > coins_before
                                if not coins_verified:
                                    self._record_audit(
                                        prof["id"],
                                        display_name,
                                        "coins_incomplete",
                                        f"Points stayed at {coins_before} -> {coins_after} after {len(queries)} searches (Search with Bing meter unreadable).",
                                        uia.get_address_bar_url(opened_hwnd),
                                    )
                            else:
                                coins_verified = False
                                self._record_audit(
                                    prof["id"],
                                    display_name,
                                    "coins_incomplete",
                                    "Could not read Bing Rewards coins or Search with Bing meter before closing profile.",
                                    uia.get_address_bar_url(opened_hwnd),
                                )

                        # Final end-of-profile step (sabse aakhiri me): after 30/30 Search with Bing is verified, complete Keep Earning bonus cards & unclaimed flyout Claim!
                        if check_rewards and auto_claim and not self.stop_event.is_set():
                            ke_res = self._complete_keep_earning_and_final_claim(
                                opened_hwnd,
                                uia,
                                prof["id"],
                                display_name,
                                server_url,
                            )
                            if ke_res.get("unclaimedClaimed"):
                                claimed_points_total += int(ke_res["unclaimedClaimed"])
                            if ke_res.get("availablePoints") is not None:
                                coins_after = ke_res["availablePoints"]

                        cb_lbl = coins_before if coins_before is not None else "?"
                        ca_lbl = coins_after if coins_after is not None else "?"
                        coin_badge = "VERIFIED" if coins_verified else ("UNCONFIRMED" if check_rewards else "SKIPPED")
                        summary_note = (
                            f"{len(queries)}/{len(queries)} searches · meter {search_meter or 'checked'} · coins {cb_lbl}->{ca_lbl} [{coin_badge}]"
                            if check_rewards
                            else f"{len(queries)}/{len(queries)} searches done (box={search_box_count}, urlFallback={url_fallback_count})"
                        )
                        self._update_profile_state(
                            idx,
                            status="completed",
                            coinsBefore=coins_before,
                            coinsAfter=coins_after,
                            claimedPoints=claimed_points_total,
                            searchMeter=search_meter,
                            coinsVerified=coins_verified,
                            searchBoxCount=search_box_count,
                            urlFallbackCount=url_fallback_count,
                            aiModeCount=ai_mode_count,
                            lastNote=summary_note,
                        )
                        self._save_checkpoint(completed_all=False)
                        self._record_audit(prof["id"], display_name, "profile_complete", summary_note)
                        self._live_ai_checkin(
                            stage="profile_complete",
                            status="confirmed" if coins_verified else "healing",
                            profile_name=display_name,
                            coins=coins_after,
                            search_progress=search_meter or f"{len(queries)}/{len(queries)}",
                            active_card="",
                            insight=summary_note,
                            verifier="Hybrid UIA + Gemini Vision",
                            confidence=96 if coins_verified else 82,
                        )
                        self.log(f"[{display_name}] Profile finished: {summary_note}")
                    elif self.stop_event.is_set():
                        done_here = self.state["profiles"][idx].get("completedSearches", 0)
                        incomplete_note = f"Stopped early at {done_here}/{len(queries)} searches"
                        self._update_profile_state(idx, lastNote=incomplete_note)
                        self._save_checkpoint(completed_all=False)
                        self._record_audit(prof["id"], display_name, "profile_incomplete", incomplete_note)

                except Exception as exc:
                    if self.stop_event.is_set():
                        break
                    err_msg = str(exc)
                    self.log(f"[{display_name}] Encountered issue: {err_msg}")
                    action = self.ask_doubt(
                        profile_id=prof["id"],
                        profile_name=display_name,
                        question=(
                            f"Sir, I ran into an unexpected issue on profile {display_name}: {err_msg[:140]}. "
                            "Should I skip to the next profile or abort?"
                        ),
                        reason="unexpected_page",
                        options=[
                            {"action": "skip_profile", "label": "Skip to Next Profile"},
                            {"action": "abort", "label": "Abort Mission"},
                        ],
                    )
                    self._update_profile_state(idx, status="error" if action == "abort" else "skipped")
                    self._save_checkpoint(completed_all=False)
                    if action == "abort":
                        break
                finally:
                    with self.lock:
                        if self.active_hwnd == opened_hwnd:
                            self.active_hwnd = 0
                    if opened_hwnd:
                        close_edge_hwnd(opened_hwnd)
                    if not self.stop_event.is_set():
                        self._sleep(1.6)
        finally:
            uia.close()

        if not self.stop_requested:
            self._save_checkpoint(completed_all=True)
            with self.lock:
                done_count = sum(1 for pr in self.state["profiles"] if pr.get("status") == "completed")
                self.state["missionState"] = "completed"
                self.state["activeProfileIndex"] = None
                self.state["activeQuery"] = None
                self.state["lastUpdate"] = now_iso()
            self.voice.speak(
                f"सर, सभी {done_count} प्रोफ़ाइल का काम पूरा हो गया है।",
                f"Sir, sabhi {done_count} profiles ka kaam poora ho gaya hai.",
            )
            self.log(f"MISSION COMPLETE: {done_count} enabled profile(s) finished.")
        else:
            self._save_checkpoint(completed_all=False)
            with self.lock:
                self.state["missionState"] = "aborted"


controller = JarvisMissionController()


class JarvisBridgeHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self._send_cors_headers()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path == "/status":
            snap = controller.get_snapshot()
            snap["discoveredProfiles"] = discover_edge_profiles(30)
            self._send_json(200, snap)
        elif self.path == "/profiles/discover":
            self._send_json(200, {"profiles": discover_edge_profiles(30)})
        elif self.path == "/inspector/capture":
            hwnd = controller.active_hwnd
            if not hwnd and sys.platform == "win32":
                hwnds = sorted(get_edge_hwnds())
                hwnd = hwnds[-1] if hwnds else 0
            if not hwnd:
                self._send_json(404, {"ok": False, "error": "No open Microsoft Edge window found on Windows."})
                return
            focus_and_maximize(hwnd)
            time.sleep(0.22)
            img_b64 = capture_window_png_base64(hwnd, max_width=960)
            if not img_b64:
                self._send_json(500, {"ok": False, "error": "Could not capture the Edge window screen."})
                return
            page_url = ""
            uia_cap = EdgeUIAController()
            try:
                page_url = uia_cap.get_address_bar_url(hwnd)
            finally:
                uia_cap.close()
            snap = controller.get_snapshot()
            idx = snap.get("activeProfileIndex")
            prof_list = snap.get("profiles", [])
            prof_id = 0
            prof_name = get_window_title(hwnd) or "Active Edge Window"
            if isinstance(idx, int) and 0 <= idx < len(prof_list):
                prof_id = prof_list[idx].get("id", 0)
                prof_name = prof_list[idx].get("displayName", prof_name)
            self._send_json(200, {
                "ok": True,
                "profileId": prof_id,
                "profileName": prof_name,
                "pageUrl": page_url,
                "capturedAt": now_iso(),
                "dataUrl": f"data:image/png;base64,{img_b64}",
            })
        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            data = {}

        if self.path == "/mission/start":
            ok, msg = controller.start_mission(data)
            self._send_json(200 if ok else 409, {"ok": ok, "message": msg})
        elif self.path == "/mission/pause":
            ok, msg = controller.pause_mission()
            self._send_json(200 if ok else 409, {"ok": ok, "message": msg})
        elif self.path == "/mission/resume":
            ok, msg = controller.resume_mission()
            self._send_json(200 if ok else 409, {"ok": ok, "message": msg})
        elif self.path == "/mission/abort":
            controller.abort_mission()
            self._send_json(200, {"ok": True})
        elif self.path == "/doubt/resolve":
            action = data.get("action", "continue")
            controller.resolve_doubt(action)
            self._send_json(200, {"ok": True, "action": action})
        elif self.path == "/settings/voice":
            controller.set_voice_preferences(
                data.get("voiceEnabled", True),
                data.get("voiceLanguage", "hi-IN"),
                data.get("voiceSource", "hud"),
            )
            self._send_json(200, {"ok": True})
        elif self.path == "/vision/result":
            controller.submit_vision_result(
                str(data.get("id", "")),
                bool(data.get("ok", False)),
                data.get("result"),
                str(data.get("error", "")),
            )
            self._send_json(200, {"ok": True})
        else:
            self._send_json(404, {"error": "Not found"})

    def log_message(self, format, *args):
        return


def console_input_loop():
    print("\\n=== J.A.R.V.I.S. Local Windows Edge Agent Ready ===")
    print(f"Bridge listening on http://{BRIDGE_HOST}:{BRIDGE_PORT}")
    discovered = discover_edge_profiles(30)
    print(f"Discovered {len(discovered)} Edge profile(s):")
    for idx, p in enumerate(discovered, start=1):
        print(f"  {idx}. {p['displayName']} ({p['profileDir']}) {p['emailHint']}")
    print("\\nKeep this window open and click 'Connect Bridge' in your J.A.R.V.I.S. Web HUD.")
    print("If J.A.R.V.I.S. pauses with a doubt, answer in the Web HUD or type 'c' (continue), 's' (skip), 'a' (abort) here.\\n")

    while True:
        try:
            cmd = input().strip().lower()
            if not cmd:
                cmd = "c"
            if cmd in ("c", "continue", "y", "yes"):
                controller.resolve_doubt("continue")
            elif cmd in ("close", "k"):
                controller.resolve_doubt("close_edge_and_continue")
            elif cmd in ("s", "skip"):
                controller.resolve_doubt("skip_profile")
            elif cmd in ("a", "abort", "quit", "exit"):
                controller.abort_mission()
        except EOFError:
            break
        except Exception:
            pass


if __name__ == "__main__":
    controller.voice.speak(
        "नमस्ते सर, J.A.R.V.I.S. लोकल ब्रिज तैयार है। आपके आदेश का इंतज़ार है।",
        "Namaste Sir, Jarvis local bridge taiyaar hai. Aapke aadesh ka intezaar hai.",
    )
    server = ThreadingHTTPServer((BRIDGE_HOST, BRIDGE_PORT), JarvisBridgeHandler)
    threading.Thread(target=console_input_loop, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        controller.abort_mission()
        server.server_close()
`;
}

export function generateStartBat(): string {
  return `@echo off
cd /d "%~dp0"
title J.A.R.V.I.S. Local Windows Edge Agent
echo ======================================================
echo   J.A.R.V.I.S. Local Windows Edge Agent Launcher
echo ======================================================
echo.

where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python is not installed or not in PATH.
    echo Please install Python 3.10+ from https://www.python.org/downloads/
    pause
    exit /b 1
)

if not exist ".jarvis_venv\\Scripts\\python.exe" (
    echo [1/3] Creating local Python virtual environment...
    python -m venv ".jarvis_venv"
)

echo [2/3] Checking required packages ^(comtypes, pyttsx3^)...
".jarvis_venv\\Scripts\\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if %errorlevel% neq 0 (
    echo [ERROR] Package installation failed. Check internet connection and try again.
    pause
    exit /b 1
)

echo [3/3] Starting J.A.R.V.I.S. Bridge on http://127.0.0.1:8765 ...
echo Keep this window open while using the J.A.R.V.I.S. Web HUD!
echo.
".jarvis_venv\\Scripts\\python.exe" jarvis_edge_agent.py
pause
`;
}

export function generateRequirementsTxt(): string {
  return `pyttsx3>=2.90
comtypes>=1.4.0
`;
}

export function generateReadmeTxt(): string {
  return `J.A.R.V.I.S. EDGE ASSISTANT - WINDOWS SETUP GUIDE
==================================================

1. Extract all files from this ZIP into a folder on your Windows laptop (e.g., Desktop\\JarvisAgent).
2. Make sure Python 3.10+ is installed (check "Add Python to PATH" during install).
3. Double-click "start_jarvis.bat".
   - It installs comtypes & pyttsx3 automatically on first run.
   - It discovers all Microsoft Edge profiles from your laptop automatically.
   - It starts the local bridge at http://127.0.0.1:8765 and speaks "Namaste Sir, Jarvis local bridge taiyaar hai."
4. Open the J.A.R.V.I.S. Web HUD in Google Chrome and click "Connect Bridge" -> go to "Profiles" tab to pick any 6 Edge IDs -> click "Start 6 Profiles".

NOTES:
- J.A.R.V.I.S. switches directly between your real signed-in Microsoft Edge profiles (no re-login or --no-sandbox warning banner).
- It checks Microsoft Rewards, reloads Bing so coins sync cleanly, waits for each search result page to finish loading before moving on, and announces completion out loud.
`;
}

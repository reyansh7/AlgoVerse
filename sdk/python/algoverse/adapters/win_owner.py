"""Who owns a file on Windows, without third-party modules."""
from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from functools import lru_cache

_OWNER = 0x1  # OWNER_SECURITY_INFORMATION
_FILE_OBJECT = 1
_TOKEN_QUERY = 0x8
_TOKEN_USER = 1


def _dlls():
    if sys.platform != "win32":
        raise OSError("file ownership by SID exists only on Windows")
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    advapi.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p)]
    advapi.GetNamedSecurityInfoW.argtypes = [
        ctypes.c_wchar_p, ctypes.c_int, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    advapi.GetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi.GetTokenInformation.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    return advapi, kernel


def _text(advapi, kernel, sid: int) -> str:
    out = ctypes.c_wchar_p()
    if not advapi.ConvertSidToStringSidW(sid, ctypes.byref(out)):
        return ""
    try:
        return out.value or ""
    finally:
        kernel.LocalFree(out)


def owner_sid(path: str) -> str:
    """The owner of ``path`` as ``S-1-...``, or "" when it cannot be read."""
    advapi, kernel = _dlls()
    sid, descriptor = ctypes.c_void_p(), ctypes.c_void_p()
    if advapi.GetNamedSecurityInfoW(path, _FILE_OBJECT, _OWNER, ctypes.byref(sid), None, None, None,
                                    ctypes.byref(descriptor)):
        return ""
    try:
        return _text(advapi, kernel, sid.value) if sid.value else ""
    finally:
        kernel.LocalFree(descriptor)


@lru_cache(maxsize=1)
def current_user_sid() -> str:
    advapi, kernel = _dlls()
    token = wintypes.HANDLE()
    if not advapi.OpenProcessToken(kernel.GetCurrentProcess(), _TOKEN_QUERY, ctypes.byref(token)):
        return ""
    try:
        size = wintypes.DWORD()
        advapi.GetTokenInformation(token, _TOKEN_USER, None, 0, ctypes.byref(size))
        buffer = ctypes.create_string_buffer(size.value)
        if not advapi.GetTokenInformation(token, _TOKEN_USER, buffer, size, ctypes.byref(size)):
            return ""
        # TOKEN_USER starts with a pointer to the SID.
        return _text(advapi, kernel, ctypes.cast(buffer, ctypes.POINTER(ctypes.c_void_p))[0])
    finally:
        kernel.CloseHandle(token)

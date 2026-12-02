"""Debugger protocol text must not be mixed into the program's stdout."""
from algoverse.adapters.gdbmi import program_text


def test_glued_gdb_console_record_is_not_program_output():
    line = '1 3 5 7 9 ~"[Thread 19864.0x80cc (id 2) exited with code 0]\\n"'
    assert program_text(line) == "1 3 5 7 9 "


def test_target_stream_is_kept_and_console_stream_is_dropped():
    assert program_text('~"hello"') == ""
    assert program_text('@"1 3 5\\n"') == "1 3 5\n"


def test_plain_program_line_keeps_its_newline():
    assert program_text("1 3 5 7 9") == "1 3 5 7 9\n"


def test_thread_exit_line_is_dropped():
    assert program_text("[Thread 19864.0x80cc (id 2) exited with code 0]") == ""

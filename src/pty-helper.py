#!/usr/bin/env python3
"""Fallback PTY bridge untuk NodePanel ketika native node-pty tidak tersedia."""
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd, cols, rows):
    cols = max(20, min(400, int(cols or 80)))
    rows = max(5, min(150, int(rows or 24)))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def has_fd(fd):
    try:
        os.fstat(fd)
        return True
    except OSError:
        return False


def main():
    if len(sys.argv) < 4:
        sys.stderr.write("Usage: pty-helper.py <cols> <rows> <shell> [args...]\n")
        sys.exit(2)

    cols = int(sys.argv[1])
    rows = int(sys.argv[2])
    shell = sys.argv[3]
    args = sys.argv[4:]

    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, cols, rows)

    pid = os.fork()
    if pid == 0:
        os.close(master_fd)
        if has_fd(3):
            try:
                os.close(3)
            except OSError:
                pass
        os.setsid()
        try:
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
        except OSError:
            pass
        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)
        os.execvp(shell, [shell, *args])
        os._exit(127)

    os.close(slave_fd)

    def forward_hangup(_signum, _frame):
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            pass

    signal.signal(signal.SIGTERM, forward_hangup)
    signal.signal(signal.SIGHUP, forward_hangup)

    ctrl_fd = 3 if has_fd(3) else None
    ctrl_buf = b""
    stdin_open = True
    watch = [master_fd, 0]
    if ctrl_fd is not None:
        watch.append(ctrl_fd)

    exit_status = 0
    try:
        while True:
            try:
                rlist, _, _ = select.select(watch, [], [], 0.25)
            except InterruptedError:
                continue

            if master_fd in rlist:
                try:
                    chunk = os.read(master_fd, 16384)
                except OSError:
                    chunk = b""
                if not chunk:
                    break
                os.write(1, chunk)

            if stdin_open and 0 in rlist:
                try:
                    chunk = os.read(0, 16384)
                except OSError:
                    chunk = b""
                if not chunk:
                    stdin_open = False
                    if 0 in watch:
                        watch.remove(0)
                else:
                    try:
                        os.write(master_fd, chunk)
                    except OSError:
                        break

            if ctrl_fd is not None and ctrl_fd in rlist:
                try:
                    chunk = os.read(ctrl_fd, 4096)
                except OSError:
                    chunk = b""
                if not chunk:
                    if ctrl_fd in watch:
                        watch.remove(ctrl_fd)
                    ctrl_fd = None
                else:
                    ctrl_buf += chunk
                    while b"\n" in ctrl_buf:
                        line, ctrl_buf = ctrl_buf.split(b"\n", 1)
                        try:
                            msg = json.loads(line.decode("utf-8"))
                            if "cols" in msg and "rows" in msg:
                                set_winsize(master_fd, msg["cols"], msg["rows"])
                        except Exception:
                            pass

            done_pid, status = os.waitpid(pid, os.WNOHANG)
            if done_pid == pid:
                if os.WIFEXITED(status):
                    exit_status = os.WEXITSTATUS(status)
                elif os.WIFSIGNALED(status):
                    exit_status = 128 + os.WTERMSIG(status)
                # Drain sisa output master_fd
                while True:
                    try:
                        r, _, _ = select.select([master_fd], [], [], 0.02)
                        if not r:
                            break
                        rem = os.read(master_fd, 16384)
                        if not rem:
                            break
                        os.write(1, rem)
                    except OSError:
                        break
                pid = None
                break
    finally:
        try:
            os.close(master_fd)
        except OSError:
            pass
        if pid is not None:
            try:
                _, status = os.waitpid(pid, 0)
                if os.WIFEXITED(status):
                    exit_status = os.WEXITSTATUS(status)
                elif os.WIFSIGNALED(status):
                    exit_status = 128 + os.WTERMSIG(status)
            except OSError:
                pass

    sys.exit(exit_status)


if __name__ == "__main__":
    main()

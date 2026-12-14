#!/usr/bin/env python3
"""
Corda 2.0 Zero-Dependency POSIX PTY Bridge Helper.
Provides a true interactive pseudo-terminal (isatty=True, ANSI colors, SIGWINCH resize,
Ctrl-C / raw stdin) across both Node 22 (`cordad`) and Electron 41 without native ABI issues.

Control protocol on stdin:
  - JSON line prefixed with `\x00CORDA_CTRL:` for resize/signal:
      \x00CORDA_CTRL:{"type":"resize","cols":120,"rows":36}\n
  - Any other bytes are written verbatim to the PTY master fd.
"""

import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd, rows, cols):
    try:
        winsize = struct.pack("HHHH", max(4, int(rows)), max(20, int(cols)), 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
    except Exception:
        pass


def main():
    shell_cmd = sys.argv[1:] if len(sys.argv) > 1 else ["/bin/bash", "-i"]
    cols = int(os.environ.get("CORDA_PTY_COLS", "100"))
    rows = int(os.environ.get("CORDA_PTY_ROWS", "28"))

    pid, master_fd = pty.fork()
    if pid == 0:
        os.environ.setdefault("TERM", "xterm-256color")
        os.environ.setdefault("COLORTERM", "truecolor")
        try:
            os.execvp(shell_cmd[0], shell_cmd)
        except Exception as e:
            sys.stderr.write(f"Failed to exec {shell_cmd}: {e}\n")
            os._exit(127)

    set_winsize(master_fd, rows, cols)

    def handle_term(_signum, _frame):
        try:
            os.kill(pid, signal.SIGHUP)
        except Exception:
            pass
        sys.exit(0)

    signal.signal(signal.SIGTERM, handle_term)
    signal.signal(signal.SIGINT, handle_term)

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()
    os.set_blocking(master_fd, False)
    os.set_blocking(stdin_fd, False)

    ctrl_prefix = b"\x00CORDA_CTRL:"
    stdin_buf = b""

    while True:
        rlist = [master_fd]
        if stdin_fd is not None:
            rlist.append(stdin_fd)
        try:
            readable, _, _ = select.select(rlist, [], [], 0.25)
        except InterruptedError:
            continue
        except Exception:
            break

        if master_fd in readable:
            try:
                data = os.read(master_fd, 8192)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError:
                break

        if stdin_fd is not None and stdin_fd in readable:
            try:
                chunk = os.read(stdin_fd, 4096)
                if not chunk:
                    stdin_fd = None
                else:
                    stdin_buf += chunk
                    while ctrl_prefix in stdin_buf:
                        idx = stdin_buf.index(ctrl_prefix)
                        if idx > 0:
                            os.write(master_fd, stdin_buf[:idx])
                            stdin_buf = stdin_buf[idx:]
                        nl = stdin_buf.find(b"\n")
                        if nl < 0:
                            break
                        raw_ctrl = stdin_buf[len(ctrl_prefix):nl]
                        stdin_buf = stdin_buf[nl + 1:]
                        try:
                            msg = json.loads(raw_ctrl.decode("utf-8", errors="ignore"))
                            if msg.get("type") == "resize":
                                set_winsize(master_fd, msg.get("rows", 28), msg.get("cols", 100))
                                try:
                                    os.kill(pid, signal.SIGWINCH)
                                except Exception:
                                    pass
                        except Exception:
                            pass
                    if stdin_buf and not ctrl_prefix.startswith(stdin_buf):
                        os.write(master_fd, stdin_buf)
                        stdin_buf = b""
            except OSError:
                stdin_fd = None

        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            # Drain any remaining master output
            while True:
                try:
                    rem = os.read(master_fd, 8192)
                    if not rem:
                        break
                    os.write(stdout_fd, rem)
                except OSError:
                    break
            code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
            sys.exit(code)


if __name__ == "__main__":
    main()

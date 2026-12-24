#!/bin/sh
# JudgeForge Python runner.
# STDIN: a tar archive containing solution.py and input.txt.
# Extracts into /work (tmpfs) and execs python so the user program is PID 1's replacement.
set -e
tar -xf - -C /work
exec python3 /work/solution.py < /work/input.txt

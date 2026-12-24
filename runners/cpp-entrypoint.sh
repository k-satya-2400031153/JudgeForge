#!/bin/sh
# JudgeForge C++ runner.
#   compile mode: STDIN = tar{solution.cpp}; emits tar{solution} on STDOUT, compiler output on STDERR.
#   run mode:     STDIN = tar{solution,input.txt}; execs the binary with input.txt as stdin.
# The root filesystem is read-only, so compiler temp files go to the /work tmpfs.
set -e
MODE="$1"
tar -xf - -C /work
if [ "$MODE" = "compile" ]; then
  mkdir -p /work/out /work/tmp
  export TMPDIR=/work/tmp
  g++ -std=c++17 -O2 -pipe -o /work/out/solution /work/solution.cpp 1>&2
  tar -cf - -C /work/out .
else
  exec /work/solution < /work/input.txt
fi

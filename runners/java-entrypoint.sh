#!/bin/sh
# JudgeForge Java 21 runner.
#   compile mode: STDIN = tar{Main.java}; emits tar{*.class} on STDOUT, javac output on STDERR.
#   run mode:     STDIN = tar{*.class,input.txt}; execs the JVM with input.txt as stdin.
# JVM flags keep HotSpot within --memory=128m and --pids-limit=32:
# serial GC, 2 JIT compiler threads, C1 only, small heap / metaspace / code cache,
# and no perf-data mmap file (the root filesystem is read-only).
set -e
MODE="$1"
tar -xf - -C /work
if [ "$MODE" = "compile" ]; then
  mkdir -p /work/out
  javac -J-XX:+UseSerialGC -J-XX:CICompilerCount=2 -J-XX:TieredStopAtLevel=1 -J-Xms16m -J-Xmx64m -J-XX:-UsePerfData \
    -d /work/out /work/Main.java 1>&2
  tar -cf - -C /work/out .
else
  exec java -XX:+UseSerialGC -XX:CICompilerCount=2 -XX:TieredStopAtLevel=1 -XX:-UsePerfData \
    -Xms16m -Xmx64m -XX:MaxMetaspaceSize=32m -XX:ReservedCodeCacheSize=16m -Xss512k \
    -cp /work Main < /work/input.txt
fi
